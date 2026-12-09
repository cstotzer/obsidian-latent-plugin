// The fuzzy-match adapter (find-note design Q1): `prepareFuzzySearch` once per prepare, its score
// passed through, null for no match. The fake pins the shape the adapter reads from obsidian 1.16.0:
// `(text) => { score: number, matches } | null`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

function setup(results) {
  const prepared = [];
  const obsidian = {
    prepareFuzzySearch(query) {
      prepared.push(query);
      return (text) => results[text] ?? null;
    },
  };
  const { ObsidianFuzzyMatch } = loadSource('adapters/obsidian/fuzzy-match.ts', { obsidian });
  return { match: new ObsidianFuzzyMatch(), prepared };
}

test('the query is prepared once, however many texts are matched', () => {
  const { match, prepared } = setup({ Plan: { score: -1, matches: [[0, 2]] } });
  const matcher = match.prepare('pl');
  matcher('Plan');
  matcher('Other');
  matcher('Plan');
  assert.deepEqual(prepared, ['pl']);
});

test('the score is passed through, also a zero and a negative one', () => {
  const { match } = setup({ A: { score: 0, matches: [] }, B: { score: -3.5, matches: [[0, 1]] } });
  const matcher = match.prepare('x');
  assert.equal(matcher('A'), 0);
  assert.equal(matcher('B'), -3.5);
});

test('null comes back for a text that does not match', () => {
  const { match } = setup({});
  assert.equal(match.prepare('x')('Nothing'), null);
});

test('with the stand-in, an exact text beats a prefix and a prefix beats the rest', () => {
  const { prepareFuzzySearch } = require('./helpers/obsidian-stub.cjs');
  const { ObsidianFuzzyMatch } = loadSource('adapters/obsidian/fuzzy-match.ts', { obsidian: { prepareFuzzySearch } });
  const matcher = new ObsidianFuzzyMatch().prepare('plan');
  assert.ok(matcher('Plan') > matcher('Planning'));
  assert.ok(matcher('Planning') > matcher('Project plan'));
  assert.equal(matcher('Lakehouse'), null);
});
