// Core answers to contract values (public-api design D3, D4): field by field, new plain objects,
// absent keys left out, a link per hit and section.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { assertPlain } = require('./helpers/plain-data.cjs');

const { mapResponse, mapSection, mapFindNote } = loadSource('api/mapping.ts');

const links = { linkText: (path, headings) => `${path}|${(headings ?? []).join('>')}` };

const sectionHit = {
  locator: { path: 'a/b.md', headings: ['H', 'I'], headingOrdinals: [1, 2], lines: [3, 5] },
  title: 'b',
  snippet: 'text',
  score: 0.5,
  // What core might add one day never reaches a caller.
  vector: new Float32Array(2),
  part: 3,
};
const noteHit = { locator: { path: 'c.md' }, title: 'c', snippet: '', score: 1 };
const core = () => ({ results: [sectionHit, noteHit], partial: true, mode: 'hybrid', terms: ['x'] });

test('a response: every field, and nothing else', () => {
  assert.deepStrictEqual(mapResponse(core(), links), {
    results: [
      {
        locator: { path: 'a/b.md', headings: ['H', 'I'], headingOrdinals: [1, 2], lines: [3, 5] },
        title: 'b',
        link: 'a/b.md|H>I',
        snippet: 'text',
        score: 0.5,
      },
      { locator: { path: 'c.md' }, title: 'c', link: 'c.md|', snippet: '', score: 1 },
    ],
    partial: true,
    mode: 'hybrid',
  });
});

test('absent locator keys are left out, not undefined; the preamble keeps its empty headings', () => {
  const response = mapResponse({ results: [noteHit, { ...noteHit, locator: { path: 'p.md', headings: [], lines: [0, 1] } }], partial: false, mode: 'keyword' }, links);
  assert.deepEqual(Object.keys(response.results[0].locator), ['path']);
  assert.deepEqual(Object.keys(response.results[1].locator), ['path', 'headings', 'lines']);
});

test('a section: every field; truncated only when it was cut', () => {
  const section = { locator: { path: 'a.md', headings: ['H'], lines: [0, 2] }, text: '# H', stale: false, other: 1 };
  assert.deepStrictEqual(mapSection(section, links), {
    locator: { path: 'a.md', headings: ['H'], lines: [0, 2] },
    link: 'a.md|H',
    text: '# H',
    stale: false,
  });
  assert.equal(mapSection({ ...section, truncated: true }, links).truncated, true);
});

test('plain data that survives JSON', () => {
  assertPlain(mapResponse(core(), links));
  assertPlain(mapSection({ locator: { path: 'a.md' }, text: '', stale: true, truncated: true }, links));
});

test('changing a result changes neither core nor the next answer', () => {
  const answer = core();
  const first = mapResponse(answer, links);
  first.results[0].locator.headings.length = 0;
  first.results[0].locator.headingOrdinals.push(9);
  first.results[0].locator.lines[0] = 99;
  first.results.length = 0;
  const second = mapResponse(answer, links);
  assert.deepEqual(second.results[0].locator, { path: 'a/b.md', headings: ['H', 'I'], headingOrdinals: [1, 2], lines: [3, 5] });
  assert.equal(second.results.length, 2);
});

test('a find-note answer: every field, alias only on an alias hit, nothing core adds later', () => {
  const answer = mapFindNote({
    results: [
      { path: 'a/B.md', title: 'B', matchedOn: 'alias', alias: 'Bee', score: -1 },
      { path: 'c.md', title: 'c', matchedOn: 'title', alias: 'stray' },
      { path: 'd.md', title: 'd', matchedOn: 'path' },
    ],
    internal: 1,
  }, links);
  assert.deepStrictEqual(answer, {
    results: [
      { path: 'a/B.md', title: 'B', link: 'a/B.md|', matchedOn: 'alias', alias: 'Bee' },
      { path: 'c.md', title: 'c', link: 'c.md|', matchedOn: 'title' },
      { path: 'd.md', title: 'd', link: 'd.md|', matchedOn: 'path' },
    ],
  });
  assertPlain(answer);
});

test('a section with an outline: each entry field by field; without one, no outline key', () => {
  const entry = { level: 2, heading: 'H', line: 4, locator: { path: 'a.md', headings: ['H'], lines: [4, 5] }, extra: 1 };
  const section = { locator: { path: 'a.md' }, text: '', stale: false };
  assert.deepStrictEqual(mapSection({ ...section, outline: [entry] }, links).outline, [{ level: 2, heading: 'H', line: 4, locator: { path: 'a.md', headings: ['H'], lines: [4, 5] } }]);
  assert.deepEqual(mapSection({ ...section, outline: [] }, links).outline, []);
  assert.equal('outline' in mapSection(section, links), false);
});

// --- the relevance cutoff (search-cutoff-api design Q2, pick 9) --------------------------------------

test('a band becomes `match` and `cut` is copied, both only when core has them, and no other key', () => {
  const banded = { ...sectionHit, band: 'weak' };
  const answer = mapResponse({ results: [banded, noteHit], partial: false, mode: 'hybrid', cut: 3 }, links);
  assert.deepStrictEqual(Object.keys(answer), ['results', 'partial', 'mode', 'cut']);
  assert.equal(answer.cut, 3);
  assert.deepStrictEqual(Object.keys(answer.results[0]), ['locator', 'title', 'link', 'snippet', 'score', 'match']);
  assert.equal(answer.results[0].match, 'weak');
  assert.ok(!('match' in answer.results[1]));
  assert.ok(!('cut' in mapResponse(core(), links)));
  assert.equal(mapResponse({ results: [], partial: false, mode: 'hybrid', cut: 0 }, links).cut, 0);
  assertPlain(answer);
});
