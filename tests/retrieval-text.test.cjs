// Text handling of the keyword search (retrieval spec "Keyword matching ignores case and accents and
// tolerates small typos"; hybrid-search design D2).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { foldTerm, tokenize, queryTerms, MAX_QUERY_TERMS } = loadSource('core/retrieval/text.ts');
const words = (text) => tokenize(text).map(foldTerm);

test('case, accents and ß are folded', () => {
  assert.equal(foldTerm('Qualitätsprüfung'), 'qualitatsprufung');
  assert.equal(foldTerm('é'), 'e');
  assert.equal(foldTerm('Straße'), 'strasse');
  assert.equal(foldTerm('ẞ'), 'ss');
  assert.equal(foldTerm('LAKEHOUSE'), 'lakehouse');
});

test('a decomposed letter stays one word', () => {
  assert.deepEqual(words('Prüfung'), ['prufung']);
});

test('punctuation and symbols separate words in any script', () => {
  assert.deepEqual(words('DQ-4711'), ['dq', '4711']);
  assert.deepEqual(words('snake_case'), ['snake', 'case']);
  assert.deepEqual(words('a+b x|y'), ['a', 'b', 'x', 'y']);
  assert.deepEqual(words('Привет, мир! 数据。质量 2026'), ['привет', 'мир', '数据', '质量', '2026']);
  assert.deepEqual(words('  --  '), []);
});

test('query terms are folded and unique', () => {
  assert.deepEqual(queryTerms('Daten daten DATEN prüfen'), { terms: ['daten', 'prufen'], dropped: 0 });
});

test('at most 32 query terms; the rest are counted', () => {
  assert.equal(MAX_QUERY_TERMS, 32);
  const query = Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ');
  const result = queryTerms(query);
  assert.equal(result.terms.length, 32);
  assert.equal(result.dropped, 8);
});
