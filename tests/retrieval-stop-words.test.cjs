// Stop words of the keyword query (retrieval spec "Stop words do not count as keyword matches";
// search-cutoff design Q3): English, German, French, Italian and Spanish, on the query side only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { queryTerms, MAX_QUERY_TERMS } = loadSource('core/retrieval/text.ts');
const { isStopWord } = loadSource('core/retrieval/stop-words.ts');

const counted = (query) => queryTerms(query, { stopWords: true });

test('a stop word of each language is removed', () => {
  for (const word of ['the', 'der', 'les', 'gli', 'los']) {
    assert.equal(isStopWord(word), true, word);
    assert.deepEqual(counted(`${word} lakehouse`), { terms: ['lakehouse'], dropped: 0, stopWords: 1 }, word);
  }
});

test('für and über are removed after folding, Lakehouse is kept', () => {
  assert.deepEqual(counted('für über Lakehouse'), { terms: ['lakehouse'], dropped: 0, stopWords: 2 });
});

test('a query of stop words only keeps all of them', () => {
  assert.deepEqual(counted('the who'), { terms: ['the', 'who'], dropped: 0, stopWords: 0 });
});

test('the cap applies after the stop words are removed', () => {
  const stop = ['the', 'a', 'an', 'of', 'and', 'or', 'to', 'in', 'on', 'is'];
  const informative = Array.from({ length: 30 }, (_, i) => `zorg${i}`);
  const result = counted([...stop, ...informative].join(' '));
  assert.deepEqual(result, { terms: informative, dropped: 0, stopWords: 10 });
  assert.ok(MAX_QUERY_TERMS >= informative.length);
});

test('without the option the result is as before', () => {
  assert.deepEqual(queryTerms('what is the Lakehouse'), { terms: ['what', 'is', 'the', 'lakehouse'], dropped: 0 });
});
