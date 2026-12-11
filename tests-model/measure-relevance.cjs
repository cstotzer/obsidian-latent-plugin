// Calibrates the relevance cutoff on the pinned model (search-cutoff design Q8, ADR 0013); opt-in, not in CI:
//
//   npm run measure:relevance -- <vault> [<vault>...]
//
// Reads each vault with the chunker and header of the index (Obsidian's view of a note is derived by the
// tests' `noteContent`), embeds with the real model in Node as `test:model` does, builds a real keyword index,
// and runs the queries of `relevance-queries.json` as a search does: both rankings, the cut, fusion. The first
// folder given is the `dev` vault of the queries; the fixture `fixtures/relevance-de` is the `fixture` vault.
// It prints numbers and a pass or fail per query id, never note text or a note's path.
//
// A query with `rare` words is a question in everyday phrasing (search-cutoff-term-weight design Q7). It is
// reported on its own, not in the counts of the answerable queries, with the keyword survivors that contain
// none of its rare words; any of them at `normal` fails the run, unless the query says `"rareCheck": "report"`:
// then its survivors are only reported.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadSource } = require('../tests/helpers/load-source.cjs');
const { noteContent } = require('../tests/helpers/note-cache.cjs');
const { MODELS, ensureModelFiles } = require('./helpers.cjs');

const { DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');
const { setTokenCap } = loadSource('adapters/embedding/worker/setup.ts');
const { splitSections } = loadSource('core/vault-index/sections.ts');
const { splitParts, composeText } = loadSource('core/vault-index/parts.ts');
const { composeHeader } = loadSource('core/vault-index/embedded-text.ts');
const { MemorySectionStore } = loadSource('core/vault-index/store.ts');
const { KeywordIndex } = loadSource('core/retrieval/keyword-index.ts');
const { queryTerms } = loadSource('core/retrieval/text.ts');
const { scoreVectors, meanVector } = loadSource('core/retrieval/vector-search.ts');
const { fuse, candidateCount, sectionKey } = loadSource('core/retrieval/fusion.ts');
const { cutRankings, thresholdsFor, LEVEL_STEP } = loadSource('core/retrieval/relevance.ts');

const FIXTURE = path.join(__dirname, 'fixtures', 'relevance-de');
const QUERIES = require('./relevance-queries.json');
const LEVELS = ['off', 'loose', 'normal', 'strict'];
const LIMIT = 10;
const PARAPHRASE = 'para-01';

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const pct = (sorted, p) => sorted[Math.floor(p * (sorted.length - 1))];
const spread = (values) => {
  if (values.length === 0) return '-';
  const sorted = [...values].sort((a, b) => a - b);
  return `${sorted[0].toFixed(3)} / ${pct(sorted, 0.5).toFixed(3)} / ${sorted.at(-1).toFixed(3)}`;
};
const counts = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return `${sorted[0]} / ${pct(sorted, 0.5)} / ${sorted.at(-1)}`;
};

function walk(folder, root = folder, out = []) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) walk(full, root, out);
    else if (entry.name.endsWith('.md')) out.push(path.relative(root, full).split(path.sep).join('/'));
  }
  return out.sort();
}

function say(line) {
  process.stdout.write(`${line}\n`);
}

async function loadVault(folder, embed) {
  const store = new MemorySectionStore(DEFAULT_MODEL.id, DEFAULT_MODEL.dimensions);
  const keywords = new KeywordIndex({ log: { debug() {}, info() {}, warn() {}, error() {} }, now: () => 0, indexedProperties: () => new Set() });
  let notes = 0;
  for (const file of walk(folder)) {
    const note = { ...noteContent(file, fs.readFileSync(path.join(folder, file), 'utf8').replace(/\r\n/g, '\n')), stamp: { mtime: 0, size: 0 } };
    const sections = splitSections(note);
    keywords.put(note, sections);
    notes++;
    const parts = sections.flatMap((section) => {
      const header = composeHeader(note, section.headings, new Set());
      return splitParts(section, header).map((part) => ({
        record: { path: file, headings: section.headings, part: part.part, lines: part.lines, hash: 'h' },
        text: composeText(header, part.body),
      }));
    });
    if (parts.length === 0) continue;
    const vectors = await embed(parts.map((part) => part.text));
    store.putNote(file, parts.map((part) => part.record), Float32Array.from(vectors.flatMap((vector) => [...vector])), null);
  }
  return { store, keywords, notes };
}

/** The search's own steps at one level and preset, without reading the notes. */
function search({ store, keywords }, text, vector, level, preset) {
  const off = level === 'off';
  const { terms } = queryTerms(text, { stopWords: !off });
  const candidates = candidateCount(LIMIT);
  const { entries: keyword, total } = keywords.search(terms, { allow: () => true, candidates });
  const meaning = scoreVectors(store, vector, () => true, candidates);
  if (off) {
    const fused = fuse([keyword.map((e) => e.section), meaning.map((e) => e.section)], 'section');
    return { hits: fused.slice(0, LIMIT), meaning, keyword: keyword.map((e) => e.section) };
  }
  const { floor, weakBand, drop } = thresholdsFor(preset, level);
  const cut = cutRankings({ meaning, keyword, total, floor, weakBand, drop, key: sectionKey });
  return { hits: fuse([cut.keyword, cut.meaning], 'section').slice(0, LIMIT), meaning, keyword: cut.keyword };
}

/** How many keyword survivors contain none of the query's rare words: matched by its common words only. */
function withoutRare({ keywords }, rare, survivors) {
  const { entries } = keywords.search(queryTerms(rare.join(' ')).terms, { allow: () => true, candidates: Infinity });
  const holding = new Set(entries.map((entry) => sectionKey(entry.section)));
  return survivors.filter((section) => !holding.has(sectionKey(section))).length;
}

const firstIs = (hits, expect) => hits[0]?.section.path === expect;

/** How many of a vault's queries keep their first hit, and how many off-topic ones return something. */
function score(runs, level, preset) {
  let first = 0;
  let lost = 0;
  let answerable = 0;
  let offWithHit = 0;
  let nearWithHit = 0;
  for (const run of runs) {
    if (run.query.rare) continue;
    const hits = search(run.vault, run.query.q, run.vector, level, preset).hits;
    if (run.query.group === 'answerable') {
      answerable++;
      if (firstIs(hits, run.query.expect)) first++;
      else if (run.firstAtOff) lost++;
    } else if (hits.length > 0) {
      if (run.query.group === 'off') offWithHit++;
      else nearWithHit++;
    }
  }
  return { first, lost, answerable, offWithHit, nearWithHit };
}

async function main() {
  const folders = process.argv.slice(2);
  if (folders.length === 0) throw new Error('Usage: npm run measure:relevance -- <vault> [<vault>...]');
  const problem = await ensureModelFiles();
  if (problem) throw new Error(`The model files are not in .models/ (${problem}).`);
  const { env, pipeline } = await import(pathToFileURL(require.resolve('@huggingface/transformers')).href);
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = `${MODELS}${path.sep}`;
  env.useFSCache = false;
  const extractor = await pipeline('feature-extraction', DEFAULT_MODEL.id, { dtype: 'q8' });
  setTokenCap(extractor.tokenizer, DEFAULT_MODEL.maxTokens);
  const embed = async (texts) => {
    const out = [];
    for (let at = 0; at < texts.length; at += 8) {
      const tensor = await extractor(texts.slice(at, at + 8), { pooling: 'cls', normalize: true });
      const [rows, size] = tensor.dims;
      for (let row = 0; row < rows; row++) out.push(tensor.data.slice(row * size, (row + 1) * size));
    }
    return out;
  };

  const vaults = { dev: await loadVault(folders[0], embed), fixture: await loadVault(FIXTURE, embed) };
  for (const [index, folder] of folders.slice(1).entries()) vaults[`extra-${index + 1}`] = await loadVault(folder, embed);
  const preset = DEFAULT_MODEL.relevance;
  const runs = [];
  for (const query of QUERIES) {
    const [vector] = await embed([`${DEFAULT_MODEL.queryPrefix}${query.q}`]);
    // An answerable query belongs to its vault; a near miss or an off-topic one is asked of every vault.
    for (const name of query.vault ? [query.vault] : Object.keys(vaults)) {
      const run = { query, vector, name, vault: vaults[name] };
      const off = search(run.vault, query.q, vector, 'off', preset);
      run.best = off.meaning[0]?.similarity ?? 0;
      run.firstAtOff = query.expect ? firstIs(off.hits, query.expect) : false;
      runs.push(run);
    }
  }

  say(`model ${DEFAULT_MODEL.label}; preset ${JSON.stringify(preset)}; LEVEL_STEP ${LEVEL_STEP}; ${QUERIES.length} queries`);
  for (const [name, vault] of Object.entries(vaults)) {
    const { notes, sections } = vault.keywords.stats();
    say(`\n== vault ${name}: ${notes} notes, ${sections} sections`);
    for (const group of ['answerable', 'near', 'off']) {
      const of = runs.filter((run) => run.name === name && run.query.group === group && !run.query.rare);
      if (of.length === 0) continue;
      say(`${group} (${of.length}): best cosine min/median/max ${spread(of.map((run) => run.best))}`);
      for (const level of LEVELS) {
        const hits = of.map((run) => search(run.vault, run.query.q, run.vector, level, preset).hits);
        const kept = counts(hits.map((list) => list.length));
        const extra =
          group === 'answerable'
            ? `expected note first ${of.filter((run, i) => firstIs(hits[i], run.query.expect)).length}/${of.length}, expected note among the hits ${of.filter((run, i) => hits[i].some((hit) => hit.section.path === run.query.expect)).length}/${of.length}`
            : `with any hit ${hits.filter((list) => list.length > 0).length}/${of.length}`;
        say(`  ${level.padEnd(6)} hits min/median/max ${kept}; ${extra}`);
      }
      if (group !== 'answerable') {
        const kept = of.filter((run) => search(run.vault, run.query.q, run.vector, 'normal', preset).hits.length > 0).map((run) => run.query.id);
        say(`  with a hit at normal: ${kept.join(' ') || 'none'}`);
      }
    }
    const cosines = [];
    const vectors = [];
    vault.store.forEach((section, vector) => vectors.push({ path: section.path, vector }));
    // A fixed pseudo-random sequence, so two runs measure the same pairs.
    let seed = 1;
    const next = () => (seed = (seed * 48271) % 2147483647) % vectors.length;
    for (let k = 0; k < 20000; k++) {
      const a = next();
      const b = next();
      if (a !== b) cosines.push(dot(vectors[a].vector, vectors[b].vector));
    }
    cosines.sort((a, b) => a - b);
    say(`random section pairs p50/p90/p99 ${[0.5, 0.9, 0.99].map((p) => pct(cosines, p).toFixed(3)).join(' / ')}`);
    const byNote = new Map();
    for (const { path: file, vector } of vectors) byNote.set(file, [...(byNote.get(file) ?? []), vector]);
    const means = [...byNote.values()].map((rows) => meanVector(rows, DEFAULT_MODEL.dimensions)).filter(Boolean);
    const neighbours = means.map((mean) => means.filter((other) => other !== mean).map((other) => dot(mean, other)).sort((a, b) => b - a));
    for (const [label, at] of [['best', 0], ['tenth', 9]]) {
      const values = neighbours.map((list) => list[at]).filter((value) => value !== undefined).sort((a, b) => a - b);
      say(`note-to-note ${label} neighbour p10/p50/p90 ${[0.1, 0.5, 0.9].map((p) => pct(values, p).toFixed(3)).join(' / ')}`);
    }
  }

  const answerable = runs.filter((run) => run.query.group === 'answerable' && !run.query.rare);
  say('\n== per answerable query at off / normal (first = expected note first, hit = among the hits)');
  for (const run of answerable) {
    const verdict = (level) => {
      const { hits } = search(run.vault, run.query.q, run.vector, level, preset);
      if (firstIs(hits, run.query.expect)) return 'first';
      return hits.some((hit) => hit.section.path === run.query.expect) ? 'hit' : 'FAIL';
    };
    say(`  ${run.query.id.padEnd(10)} best ${run.best.toFixed(3)}  ${verdict('off').padEnd(5)} / ${verdict('normal')}`);
  }

  say('\n== question-style queries (first = expected note first; without = keyword survivors with no rare word)');
  let failed = 0;
  for (const run of runs.filter((entry) => entry.query.rare)) {
    const cells = LEVELS.map((level) => {
      const { hits, keyword } = search(run.vault, run.query.q, run.vector, level, preset);
      const without = withoutRare(run.vault, run.query.rare, keyword);
      if (level === 'normal' && without > 0 && run.query.rareCheck !== 'report') failed++;
      const verdict = firstIs(hits, run.query.expect) ? 'first' : hits.some((hit) => hit.section.path === run.query.expect) ? 'hit' : 'FAIL';
      return `${level} ${verdict.padEnd(5)} without ${without}/${keyword.length}`;
    });
    const note = run.query.rareCheck === 'report' ? '  (rare check reported only)' : '';
    say(`  ${run.query.id.padEnd(10)} ${cells.join(' | ')}${note}`);
  }
  say(`rare check at normal: ${failed === 0 ? 'pass' : `FAIL (${failed} queries)`}`);
  if (failed > 0) process.exitCode = 1;

  say(`\n== floor and drop sweep at the level normal (all vaults; weakBand ${preset.weakBand})`);
  say('  floor  drop  | expected first / answerable | lost first hit (first at off) | off with hit | near with hit');
  for (const drop of [0.05, 0.07, 0.09]) {
    for (let floor = 0.76; floor <= 0.8401; floor += 0.005) {
      const s = score(runs, 'normal', { ...preset, floor: Math.round(floor * 1000) / 1000, drop });
      say(`  ${floor.toFixed(3)}  ${drop.toFixed(2)}  | ${s.first}/${s.answerable} | ${s.lost} | ${s.offWithHit} | ${s.nearWithHit}`);
    }
  }

  say('\n== levels around the preset');
  for (const level of LEVELS) {
    const s = score(runs, level, preset);
    say(`  ${level.padEnd(6)} expected first ${s.first}/${s.answerable}; lost ${s.lost}; off with hit ${s.offWithHit}; near with hit ${s.nearWithHit}`);
  }
  const para = runs.find((run) => run.query.id === PARAPHRASE);
  if (para) {
    const { hits } = search(para.vault, para.query.q, para.vector, 'normal', preset);
    say(`\nparaphrase scenario at normal: ${hits.some((hit) => hit.section.path === para.query.expect) ? 'pass' : 'FAIL'}`);
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
