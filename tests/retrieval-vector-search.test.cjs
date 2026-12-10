// The meaning ranking over the stored vectors (retrieval spec "Filters apply before ranking", "A long
// section is one hit"; hybrid-search design D7).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { rankVectors, scoreVectors } = loadSource('core/retrieval/vector-search.ts');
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

// --- related-and-read design D2, D3 -----------------------------------------------------------------

const { meanVector } = loadSource('core/retrieval/vector-search.ts');
const rows = (...vectors) => vectors.map((values) => Float32Array.from(values));
const rounded = (vector) => Array.from(vector, (value) => Number(value.toFixed(4)));

test('the mean of unit vectors, each row counting once, renormalized', () => {
  assert.deepEqual(rounded(meanVector(rows([1, 0], [0, 1]), 2)), [0.7071, 0.7071]);
  assert.deepEqual(rounded(meanVector(rows([1, 0], [1, 0], [0, 1]), 2)), [0.8944, 0.4472]);
  assert.deepEqual(rounded(meanVector(rows([0.6, 0.8]), 2)), [0.6, 0.8]);
});

test('no rows or a mean of zero gives no vector', () => {
  assert.equal(meanVector([], 2), null);
  assert.equal(meanVector(rows([1, 0], [-1, 0]), 2), null);
});

test('a skipped section takes no candidate place; the next one fills it', () => {
  const seen = [];
  const ranking = rankVectors(store, query, (path) => path !== 'b.md', 1, (section) => {
    seen.push(section.path);
    return section.path === 'a.md';
  });
  assert.deepEqual(paths(ranking), ['c.md']);
  assert.ok(!seen.includes('b.md'), 'skip is asked only after allow');
});

// --- search-cutoff design Q1: the scores reach the cut --------------------------------------------

test('scoreVectors: the same order and cap as the ranking, each section with its best similarity', () => {
  const scored = scoreVectors(store, query, () => true, 10);
  assert.deepEqual(scored.map((entry) => entry.section), rankVectors(store, query, () => true, 10));
  // The best part of a.md, and the stored 32-bit values.
  assert.deepEqual(scored.map((entry) => entry.similarity), [0.9, 0.7, 0.5].map(Math.fround));
  assert.deepEqual(scoreVectors(store, query, () => true, 2).map((entry) => entry.section.path), ['a.md', 'c.md']);
  assert.deepEqual(scoreVectors(store, query, () => true, 10, (section) => section.path === 'a.md').map((entry) => entry.section.path), ['c.md', 'b.md']);
});
