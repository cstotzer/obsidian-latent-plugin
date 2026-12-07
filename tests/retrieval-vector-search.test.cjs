// The meaning ranking over the stored vectors (retrieval spec "Filters apply before ranking", "A long
// section is one hit"; hybrid-search design D7).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { rankVectors } = loadSource('core/retrieval/vector-search.ts');
const { MemorySectionStore } = loadSource('core/vault-index/store.ts');

function storeOf(notes) {
  const store = new MemorySectionStore('model', 2);
  for (const [path, sections] of Object.entries(notes)) {
    store.putNote(
      path,
      sections.map(([heading, part, lines]) => ({ path, headings: [{ text: heading, ordinal: 1 }], part, lines, hash: 'h' })),
      Float32Array.from(sections.flatMap((section) => section[3])),
      null,
    );
  }
  return store;
}

const store = storeOf({
  'a.md': [['A', 1, [0, 1], [0.1, 0]], ['A', 2, [2, 3], [0.9, 0]], ['A', 3, [4, 5], [0.2, 0]]],
  'b.md': [['B', null, [0, 0], [0.5, 0]]],
  'c.md': [['C', null, [0, 0], [0.7, 0]]],
});
const query = Float32Array.from([1, 0]);
const paths = (ranking) => ranking.map((section) => section.path);

test('sections are ordered by their best part, one entry each, with the lines of the whole section', () => {
  const ranking = rankVectors(store, query, () => true, 10);
  assert.deepEqual(paths(ranking), ['a.md', 'c.md', 'b.md']);
  assert.deepEqual(ranking[0], { path: 'a.md', headings: [{ text: 'A', ordinal: 1 }], lines: [0, 5] });
});

test('notes that are not allowed are skipped before the cut', () => {
  assert.deepEqual(paths(rankVectors(store, query, (path) => path !== 'a.md', 1)), ['c.md']);
});
