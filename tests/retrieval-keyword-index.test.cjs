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
  const search = (query, { allow = () => true, candidates = 50 } = {}) =>
    index.search(queryTerms(query).terms, { allow, candidates });
  const paths = (query, options) => [...new Set(search(query, options).map((hit) => hit.section.path))];
  return { index, put, search, paths, entries, properties };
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
  assert.deepEqual(search('giraffe'), [{ section: { path: 'a.md', headings: [{ text: 'X', ordinal: 2 }], lines: [6, 6] }, matched: 1 }]);
});

test('a note with no section is found by its title', () => {
  const { search, index } = setup({ files: { 'Zebrafish.md': '---\ntags: [x]\n---\n' } });
  assert.deepEqual(search('zebrafish'), [{ section: { path: 'Zebrafish.md', headings: [], lines: [0, 0] }, matched: 1 }]);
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
  assert.deepEqual(index.search([], { allow: () => true, candidates: 10 }), []);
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
