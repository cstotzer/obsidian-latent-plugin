// The keyword index (retrieval spec "Keyword matching ...", "Keyword matches in titles, aliases,
// headings and tags weigh more", "Search logs ..."; hybrid-search design D3, D12).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { noteContent } = require('./helpers/note-cache.cjs');
const { retrievalFiles } = require('./helpers/retrieval-fixtures.cjs');

const { KeywordIndex } = loadSource('core/retrieval/keyword-index.ts');
const { splitSections } = loadSource('core/vault-index/sections.ts');
const { queryTerms } = loadSource('core/retrieval/text.ts');

const DE = 'Latent DE/Datenqualität.md';
const stamp = { mtime: 1000, size: 1 };

function setup({ files = retrievalFiles(), indexed = ['summary'] } = {}) {
  const { log, entries } = recordingLog();
  const properties = { indexed: new Set(indexed) };
  let ms = 0;
  const index = new KeywordIndex({ log, now: () => (ms += 5), indexedProperties: () => properties.indexed });
  const put = (path, text) => {
    const note = { ...noteContent(path, text), stamp };
    index.put(note, splitSections(note));
  };
  for (const [path, text] of Object.entries(files)) put(path, text);
  const rank = (query, { allow = () => true, candidates = 50 } = {}) =>
    index.search(queryTerms(query).terms, { allow, candidates });
  const search = (query, options) => rank(query, options).entries;
  const paths = (query, options) => [...new Set(search(query, options).map((hit) => hit.section.path))];
  return { index, put, rank, search, paths, entries, properties };
}

test('accents and case are ignored', () => {
  const { paths } = setup();
  assert.deepEqual(paths('qualitatsprufung'), [DE]);
  assert.deepEqual(paths('PRÜFREGELN')[0], DE);
});

test('the last word of three or more letters matches as a prefix', () => {
  const { paths } = setup();
  assert.ok(paths('datenplat').includes('Notes/Architecture.md'));
  // Only the last word: a prefix earlier in the query does not match.
  assert.ok(!paths('datenplat zzzzzz').includes('Notes/Architecture.md'));
  assert.deepEqual(paths('la'), []);
});

test('one edit is tolerated from five letters, not below', () => {
  const { paths } = setup({ files: { 'a.md': 'data and Lakehouse' } });
  assert.deepEqual(paths('Lakehous architecture'), ['a.md']);
  assert.deepEqual(paths('Lakehouze architecture'), ['a.md']);
  assert.deepEqual(paths('dta tables'), []);
  assert.deepEqual(paths('adta tables'), []);
  assert.deepEqual(paths('Lakhuoze'), []);
});

test('two neighbouring letters swapped are one typo (spec scenario "A typo")', () => {
  const { paths } = setup({ files: { 'a.md': 'Lakehouse' } });
  assert.deepEqual(paths('Lakehuose architecture'), ['a.md']);
});

test('an exact word ranks above a swapped one', () => {
  const { search } = setup({ files: { 'a.md': 'from', 'b.md': 'zebar', 'c.md': 'zebra' } });
  assert.deepEqual(search('zebra').map((hit) => hit.section.path).slice(0, 1), ['c.md']);
});

test('a title match ranks above a text match', () => {
  const { search } = setup();
  assert.equal(search('lakehouse')[0].section.path, 'Notes/Lakehouse.md');
});

test('aliases and nested tags are searchable', () => {
  const { paths } = setup();
  assert.deepEqual(paths('datenprufung')[0], DE);
  assert.deepEqual(paths('tickets'), ['Notes/Tickets.md']);
  assert.deepEqual(paths('work'), ['Notes/Tickets.md']);
});

test('only indexed properties are searchable', () => {
  const { paths } = setup();
  assert.deepEqual(paths('items'), ['Notes/Tickets.md']);
  assert.deepEqual(paths('Anneliese'), []);
});

test('a property taken from "Indexed properties" stops matching before the note is read again', () => {
  const { paths, index, properties } = setup();
  properties.indexed = new Set();
  assert.deepEqual(paths('items'), []);
  assert.equal(index.stampOf('Notes/Tickets.md'), null);
});

test('a hit carries the heading path with ordinals and the lines', () => {
  const { search } = setup({ files: { 'a.md': '# X\n\nzebra\n\n# X\n\ngiraffe' } });
  assert.deepEqual(search('giraffe').map(({ section, matched }) => ({ section, matched })), [
    { section: { path: 'a.md', headings: [{ text: 'X', ordinal: 2 }], lines: [6, 6] }, matched: 1 },
  ]);
});

test('a note with no section is found by its title', () => {
  const { search, index } = setup({ files: { 'Zebrafish.md': '---\ntags: [x]\n---\n' } });
  assert.deepEqual(search('zebrafish').map(({ section, matched }) => ({ section, matched })), [
    { section: { path: 'Zebrafish.md', headings: [], lines: [0, 0] }, matched: 1 },
  ]);
  assert.deepEqual(index.stats(), { notes: 1, sections: 1 });
});

test('put replaces, remove removes', () => {
  const { put, paths, index } = setup({ files: { 'a.md': 'zebra' } });
  assert.deepEqual(index.stampOf('a.md'), stamp);
  put('a.md', 'giraffe');
  assert.deepEqual(paths('zebra'), []);
  assert.deepEqual(paths('giraffe'), ['a.md']);
  index.remove('a.md');
  assert.deepEqual(paths('giraffe'), []);
  assert.equal(index.stampOf('a.md'), null);
  assert.deepEqual(index.paths(), []);
});

test('a move with the same file name keeps the hits under the new path', () => {
  const { index, paths } = setup({ files: { 'P/a.md': 'zebra' } });
  index.move('P/a.md', 'Archiv/P/a.md', true);
  assert.deepEqual(paths('zebra'), ['Archiv/P/a.md']);
  assert.deepEqual(index.stampOf('Archiv/P/a.md'), stamp);
  assert.deepEqual(index.paths(), ['Archiv/P/a.md']);
});

test('a move to a new file name drops the note until it is read again', () => {
  const { index, paths } = setup({ files: { 'a.md': 'zebra' } });
  index.move('a.md', 'b.md', false);
  assert.deepEqual(paths('zebra'), []);
  assert.equal(index.stampOf('b.md'), null);
  assert.deepEqual(index.paths(), []);
});

test('a move onto a held path replaces it', () => {
  const { index, paths } = setup({ files: { 'x/a.md': 'zebra', 'y/a.md': 'giraffe' } });
  index.move('x/a.md', 'y/a.md', true);
  assert.deepEqual(paths('giraffe'), []);
  assert.deepEqual(paths('zebra'), ['y/a.md']);
});

test('the filter acts before the candidates are cut', () => {
  const files = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`n${i}.md`, 'zebra']));
  const { paths } = setup({ files });
  assert.deepEqual(paths('zebra', { allow: (path) => path === 'n7.md', candidates: 2 }), ['n7.md']);
  assert.equal(paths('zebra', { candidates: 3 }).length, 3);
});

test('no terms, no hits', () => {
  const { index } = setup();
  assert.deepEqual(index.search([], { allow: () => true, candidates: 10 }), { entries: [], total: 0, absent: 0 });
});

test('the first reconcile logs the build once, with counts and time only', () => {
  const { index, entries } = setup();
  index.start();
  index.reconciled();
  index.reconciled();
  assert.deepEqual(
    entries.map((e) => [e.level, e.message, e.details]),
    [['info', 'Keyword index built', [{ ...index.stats(), ms: 5 }]]],
  );
});

// --- related-and-read design D7 ---------------------------------------------------------------------

test('heldLines: the lines the index holds for a heading path', () => {
  const { index, put } = setup({ files: {} });
  const at = (...texts) => texts.map(([text, ordinal]) => ({ text, ordinal }));
  put('a.md', 'intro\n\n## Notes\n\none\n\n## Notes\n\ntwo\n\n## Bare');
  assert.deepEqual(index.heldLines('a.md', []), { held: true, lines: [0, 0] });
  assert.deepEqual(index.heldLines('a.md', at(['Notes', 2])), { held: true, lines: [8, 8] });
  assert.deepEqual(index.heldLines('a.md', at(['Bare', 1])), { held: true, lines: null });
  assert.deepEqual(index.heldLines('b.md', []), { held: false });
  index.move('a.md', 'x/a.md', true);
  assert.deepEqual(index.heldLines('a.md', []), { held: false });
  assert.deepEqual(index.heldLines('x/a.md', at(['Notes', 1])), { held: true, lines: [4, 4] });
  index.remove('x/a.md');
  assert.deepEqual(index.heldLines('x/a.md', []), { held: false });
});

test('heldLines: a note with no section holds no lines, its placeholder is not the preamble', () => {
  const { index, put } = setup({ files: {} });
  put('empty.md', '');
  assert.deepEqual(index.heldLines('empty.md', []), { held: true, lines: null });
});

// --- search-cutoff design Q3: how many of the query's terms a section matches ------------------------

const matchedOf = (files, query) => setup({ files }).search(query).map((hit) => [hit.section.path, hit.matched]);

test('matched counts exact, last-word prefix, one-edit and swapped spellings', () => {
  assert.deepEqual(matchedOf({ 'a.md': 'kafka partition' }, 'kafka partition rebalancing'), [['a.md', 2]]);
  assert.deepEqual(matchedOf({ 'a.md': 'kafka datenplattform' }, 'kafka datenplat'), [['a.md', 2]]);
  assert.deepEqual(matchedOf({ 'a.md': 'Lakehouse' }, 'Lakehouze architecture'), [['a.md', 1]]);
  assert.deepEqual(matchedOf({ 'a.md': 'Lakehouse' }, 'Lakehuose architecture'), [['a.md', 1]]);
});

test('a typo match counts only for a term of seven letters or more', () => {
  // The section is still found: it is only not counted.
  assert.deepEqual(matchedOf({ 'a.md': 'Woche' }, 'koche risotto'), [['a.md', 0]]);
  assert.deepEqual(matchedOf({ 'a.md': 'grade' }, 'grades bouldering'), [['a.md', 0]]);
  // Swapped letters, below the limit.
  assert.deepEqual(matchedOf({ 'a.md': 'zebra' }, 'zebar giraffe'), [['a.md', 0]]);
  // Six letters do not count, seven do.
  assert.deepEqual(matchedOf({ 'a.md': 'planet' }, 'planat giraffe'), [['a.md', 0]]);
  assert.deepEqual(matchedOf({ 'a.md': 'planets' }, 'planats giraffe'), [['a.md', 1]]);
  assert.deepEqual(matchedOf({ 'a.md': 'Lakehouse' }, 'Lakehuose architecture'), [['a.md', 1]]);
  // Exact and last-word prefix matches count at any length; the prefix is the last word's only.
  assert.deepEqual(matchedOf({ 'a.md': 'Woche' }, 'risotto woche'), [['a.md', 1]]);
  assert.deepEqual(matchedOf({ 'a.md': 'grades' }, 'bouldering grad'), [['a.md', 1]]);
  assert.deepEqual(matchedOf({ 'a.md': 'grades' }, 'grad bouldering'), []);
});

test('a term matched twice counts once', () => {
  // As typed in one section, and in the title and the text.
  assert.deepEqual(matchedOf({ 'zebra.md': 'zebra zebra' }, 'zebra giraffe'), [['zebra.md', 1]]);
  // Typed and swapped spellings of one term.
  assert.deepEqual(matchedOf({ 'a.md': 'zebra zebar' }, 'zebra'), [['a.md', 1]]);
});

// --- search-cutoff-term-weight design Q1 to Q3: what a term and a section weigh ----------------------

const { termWeight } = loadSource('core/retrieval/relevance.ts');

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is ${expected}`);
const weightOf = (ranking, path) => ranking.entries.find((entry) => entry.section.path === path).weight;
/** One section per note: `airflow` in a, `used` in b, c and d, neither in e. */
const AIRFLOW = { 'a.md': 'airflow', 'b.md': 'used', 'c.md': 'used', 'd.md': 'used', 'e.md': 'other' };

test('a term in many sections weighs less than one in few, and a section weighs the sum of its terms', () => {
  const { rank } = setup({ files: { ...AIRFLOW, 'f.md': 'airflow used' } });
  const ranking = rank('airflow used');
  const [airflow, used] = [termWeight(6, 2), termWeight(6, 4)];
  assert.ok(airflow > used);
  close(ranking.total, airflow + used);
  close(weightOf(ranking, 'a.md'), airflow);
  close(weightOf(ranking, 'b.md'), used);
  close(weightOf(ranking, 'f.md'), airflow + used);
  assert.equal(ranking.absent, 0);
});

test('equal document frequencies give equal weights', () => {
  const ranking = setup({ files: { 'a.md': 'kafka', 'b.md': 'debezium', 'c.md': 'other' } }).rank('kafka debezium');
  close(weightOf(ranking, 'a.md'), weightOf(ranking, 'b.md'));
});

test('the weights follow put, remove and move', () => {
  const { rank, put, index } = setup({ files: AIRFLOW });
  close(rank('used').total, termWeight(5, 3));
  put('a.md', 'used');
  close(rank('used').total, termWeight(5, 4));
  index.remove('b.md');
  close(rank('used').total, termWeight(4, 3));
  index.move('c.md', 'x/c.md', true);
  close(rank('used').total, termWeight(4, 3));
  index.move('d.md', 'f.md', false);
  close(rank('used').total, termWeight(3, 2));
});

test('a note the call may not return counts in neither the document frequency nor the document count', () => {
  const ranking = setup({ files: AIRFLOW }).rank('airflow used', { allow: (path) => path !== 'b.md' && path !== 'e.md' });
  close(ranking.total, termWeight(3, 1) + termWeight(3, 2));
});

test('the weights count every result, not only the candidates', () => {
  const { rank } = setup({ files: AIRFLOW });
  const cut = rank('airflow used', { candidates: 1 });
  assert.equal(cut.entries.length, 1);
  close(cut.total, rank('airflow used').total);
});

test('a word no section holds weighs as a word one section holds, and is counted', () => {
  const ranking = setup({ files: AIRFLOW }).rank('airflow xyzzy');
  assert.equal(ranking.absent, 1);
  close(ranking.total, termWeight(5, 1) + termWeight(5, 1));
  close(weightOf(ranking, 'a.md'), termWeight(5, 1));
});

test('with no section the call may return, every word is absent and the total stays above 0', () => {
  const ranking = setup({ files: AIRFLOW }).rank('airflow used', { allow: () => false });
  assert.deepEqual(ranking.entries, []);
  assert.equal(ranking.absent, 2);
  assert.ok(ranking.total > 0);
  close(ranking.total, 2 * termWeight(1, 1));
});

test('a long word with a typo weighs by the sections it reaches', () => {
  const files = { 'a.md': 'Lakehouse', 'b.md': 'Lakehouse', 'c.md': 'other', 'd.md': 'other', 'e.md': 'other' };
  const ranking = setup({ files }).rank('Lakehuose');
  close(ranking.total, termWeight(5, 2));
  close(weightOf(ranking, 'a.md'), termWeight(5, 2));
  assert.equal(ranking.absent, 0);
});

test('a short word reached only by a typo counts for no section and weighs as an absent word', () => {
  const ranking = setup({ files: { 'a.md': 'Woche', 'b.md': 'risotto' } }).rank('koche risotto');
  assert.equal(ranking.absent, 1);
  close(ranking.total, termWeight(2, 1) + termWeight(2, 1));
  assert.equal(weightOf(ranking, 'a.md'), 0);
});
