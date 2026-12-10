// Fusion of the rankings (retrieval spec "Search combines meaning and keywords", "A long section is
// one hit", "Search can return notes instead of sections", "Scores rank within one response";
// hybrid-search design D7).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { fuse, bestPerSection, bestPerNote, candidateCount, RRF_K } = loadSource('core/retrieval/fusion.ts');

const section = (path, heading, lines = [0, 0], ordinal = 1) => ({ path, headings: heading ? [{ text: heading, ordinal }] : [], lines });
const names = (hits) => hits.map((hit) => `${hit.section.path}#${hit.section.headings[0]?.text ?? ''}`);

test('k is 60 and the candidates are five times the limit, 50 at least', () => {
  assert.equal(RRF_K, 60);
  assert.equal(candidateCount(3), 50);
  assert.equal(candidateCount(20), 100);
});

test('the parts of a section become one entry with the best score and all its lines', () => {
  const parts = [
    { section: section('a.md', 'X', [2, 4]), score: 0.2 },
    { section: section('a.md', 'X', [5, 9]), score: 0.9 },
    { section: section('a.md', 'X', [10, 12]), score: 0.5 },
    { section: section('a.md', 'X', [20, 21], 2), score: 0.1 },
  ];
  assert.deepEqual(bestPerSection(parts), [
    { section: section('a.md', 'X', [2, 12]), score: 0.9 },
    { section: section('a.md', 'X', [20, 21], 2), score: 0.1 },
  ]);
});

test('bestPerNote keeps the first section of each note', () => {
  const ranking = [section('a.md', 'X'), section('a.md', 'Y'), section('b.md', 'Z')];
  assert.deepEqual(bestPerNote(ranking), [ranking[0], ranking[2]]);
});

test('first in both scores 1; in both ranks above in one; scores fall within (0, 1]', () => {
  const x = section('a.md', 'X');
  const y = section('b.md', 'Y');
  const z = section('c.md', 'Z');
  const hits = fuse([[x, y], [x, z]], 'section');
  assert.equal(hits[0].score, 1);
  assert.deepEqual(names(hits), ['a.md#X', 'b.md#Y', 'c.md#Z']);
  for (let i = 0; i < hits.length; i++) {
    assert.ok(hits[i].score > 0 && hits[i].score <= 1);
    if (i > 0) assert.ok(hits[i].score <= hits[i - 1].score);
  }
  assert.ok(Math.abs(hits[1].score - (1 / 62) / (2 / 61)) < 1e-12);
});

test('one ranking uses the same formula', () => {
  const hits = fuse([[section('a.md', 'X'), section('b.md', 'Y')]], 'section');
  assert.equal(hits[0].score, 1);
  assert.ok(Math.abs(hits[1].score - 61 / 62) < 1e-12);
});

test('ties break by path, then heading path', () => {
  const hits = fuse([[section('b.md', 'A')], [section('a.md', 'B')]], 'section');
  assert.deepEqual(names(hits), ['a.md#B', 'b.md#A']);
  const same = fuse([[section('a.md', 'B')], [section('a.md', 'A')]], 'section');
  assert.deepEqual(names(same), ['a.md#A', 'a.md#B']);
});

test('at level note the rankings meet by path, and the better ranked section stands for the note', () => {
  const hits = fuse([[section('b.md', 'B'), section('a.md', 'Spät')], [section('a.md', 'Früh')]], 'note');
  assert.deepEqual(names(hits), ['a.md#Früh', 'b.md#B']);
});

// --- search-cutoff design Q1, Q4: the band of a survivor -------------------------------------------

const banded = (path, heading, band) => ({ ...section(path, heading), band });

test('fuse carries the band, the better one when a section is in both rankings, and the scores do not change', () => {
  const rankings = [
    [banded('a.md', 'X', 'keyword'), banded('b.md', 'Y', 'keyword'), banded('c.md', 'Z', 'keyword')],
    [banded('a.md', 'X', 'weak'), banded('b.md', 'Y', 'strong')],
  ];
  const hits = fuse(rankings, 'section');
  assert.deepEqual(hits.map((hit) => [hit.section.path, hit.band]), [['a.md', 'weak'], ['b.md', 'strong'], ['c.md', 'keyword']]);
  const plain = fuse(rankings.map((ranking) => ranking.map(({ band, ...rest }) => rest)), 'section');
  assert.deepEqual(hits.map((hit) => hit.score), plain.map((hit) => hit.score));
  assert.ok(plain.every((hit) => !('band' in hit)));
  assert.ok(hits.every((hit) => !('band' in hit.section)));
});

test('at level note the better band of any section of the note wins', () => {
  const hits = fuse([[banded('a.md', 'X', 'keyword')], [banded('a.md', 'Y', 'strong')]], 'note');
  assert.deepEqual(hits.map((hit) => hit.band), ['strong']);
});

test('bestPerNote keeps the score fields of the entry it keeps', () => {
  const ranking = [
    { section: section('a.md', 'X'), similarity: 0.9 },
    { section: section('a.md', 'Y'), similarity: 0.8 },
    { section: section('b.md', 'Z'), similarity: 0.7 },
  ];
  assert.deepEqual(bestPerNote(ranking), [ranking[0], ranking[2]]);
});
