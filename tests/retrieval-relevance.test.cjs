// The relevance cutoff (retrieval spec "A hit by meaning must reach the model's floor" and the rules
// around it; search-cutoff design Q1, Q2, Q4), on fixed numbers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { thresholdsFor, termWeight, passesWeight, cutRankings, LEVEL_STEP } = loadSource('core/retrieval/relevance.ts');

const PRESET = { floor: 0.8, weakBand: 0.02, drop: 0.07, relatedDrop: 0.05 };

const section = (name) => ({ path: `${name}.md`, headings: [], lines: [0, 0] });
const meaningOf = (list) => list.map(([name, similarity]) => ({ section: section(name), similarity }));
// A keyword entry as the index reports it: the summed weight of the terms it matches (matched is their count).
const keywordsOf = (list) => list.map(([name, weight, matched = 1]) => ({ section: section(name), matched, weight }));
const names = (ranking) => ranking.map((entry) => entry.path.replace('.md', ''));
const bands = (ranking) => ranking.map((entry) => [entry.path.replace('.md', ''), entry.band]);

function cut({ meaning = null, keyword = null, total = 2, preset = PRESET, floor = preset.floor, drop = preset.drop }) {
  return cutRankings({
    meaning: meaning && meaningOf(meaning),
    keyword: keyword && keywordsOf(keyword),
    total,
    floor,
    weakBand: preset.weakBand,
    drop,
    key: ({ path }) => path,
  });
}

test('meaning: just below, at and above the floor', () => {
  const result = cut({ meaning: [['above', 0.81], ['at', 0.8], ['below', 0.799]] });
  assert.deepEqual(bands(result.meaning), [['above', 'strong'], ['at', 'strong']]);
  assert.equal(result.counts.belowFloor, 1);
  assert.equal(result.counts.cut, 1);
});

test('the weak band passes only with a keyword survivor of the same section', () => {
  const confirmed = cut({ meaning: [['a', 0.79]], keyword: [['a', 1]] });
  assert.deepEqual(bands(confirmed.meaning), [['a', 'weak']]);
  assert.deepEqual(bands(confirmed.keyword), [['a', 'keyword']]);
  assert.equal(confirmed.counts.belowFloor, 0);
  assert.equal(confirmed.counts.cut, 0);

  const alone = cut({ meaning: [['a', 0.79]] });
  assert.deepEqual(alone.meaning, []);
  assert.equal(alone.counts.belowFloor, 1);

  // A keyword hit that carries too little of the query's weight confirms nothing.
  const weakMatch = cut({ meaning: [['a', 0.79]], keyword: [['a', 1]], total: 4 });
  assert.deepEqual(weakMatch.meaning, []);
  assert.equal(weakMatch.counts.keywordUnderMatched, 1);
});

test('below the band a keyword match brings nothing back by meaning', () => {
  const result = cut({ meaning: [['a', 0.77]], keyword: [['a', 2]] });
  assert.deepEqual(result.meaning, []);
  assert.deepEqual(names(result.keyword), ['a']);
  assert.equal(result.counts.belowFloor, 1);
  assert.equal(result.counts.cut, 0, 'kept by the keyword ranking');
});

test('the drop: exactly drop below the best passes, more does not', () => {
  const result = cut({ meaning: [['best', 0.9], ['edge', 0.83], ['past', 0.829]] });
  assert.deepEqual(names(result.meaning), ['best', 'edge']);
  assert.equal(result.counts.belowDrop, 1);
  assert.equal(result.counts.belowFloor, 0);
  assert.equal(result.topSimilarity, 0.9);
});

// --- the keyword half by weight (search-cutoff-term-weight design Q2, Q4) ---------------------------

test('termWeight: a rarer term weighs more, every contained term weighs above zero, an absent one nothing', () => {
  const weights = Array.from({ length: 100 }, (_, i) => termWeight(100, i + 1));
  assert.ok(weights.every((weight) => weight > 0));
  assert.ok(weights.every((weight, i) => i === 0 || weight < weights[i - 1]));
  assert.equal(termWeight(100, 0), 0);
  assert.ok(Math.abs(termWeight(100, 3) - Math.log(1 + 97.5 / 3.5)) < 1e-12);
});

test('passesWeight: close to half of the total passes, no weight never does', () => {
  assert.ok(passesWeight(2, 4));
  assert.ok(passesWeight(1.6, 4), 'exactly the mark');
  assert.ok(passesWeight(1.6 - 1e-12, 4), 'room for rounding');
  assert.ok(!passesWeight(1.599, 4));
  assert.ok(!passesWeight(0, 0));
  assert.ok(!passesWeight(0, 4));
  assert.ok(passesWeight(3, 3), 'one term: its weight is the total');
});

test('keywords: a rare and a common word need the rare one', () => {
  const result = cut({ keyword: [['both', 5.4, 2], ['rare', 3.7], ['common', 1.7]], total: 5.4 });
  assert.deepEqual(bands(result.keyword), [['both', 'keyword'], ['rare', 'keyword']]);
  assert.equal(result.counts.keywordUnderMatched, 1);
  assert.equal(result.counts.cut, 1);
  assert.equal(result.meaning, null);
  assert.equal(result.topSimilarity, null);
});

test('keywords: two words of equal or nearly equal rarity need either', () => {
  assert.deepEqual(names(cut({ keyword: [['a', 2], ['b', 2]], total: 4 }).keyword), ['a', 'b']);
  const [spark, streaming] = [termWeight(100, 5), termWeight(100, 6)];
  const near = cut({ keyword: [['spark', spark], ['streaming', streaming]], total: spark + streaming });
  assert.deepEqual(names(near.keyword), ['spark', 'streaming']);
});

test('keywords: one of three words of equal rarity does not pass', () => {
  const result = cut({ keyword: [['two', 2, 2], ['one', 1]], total: 3 });
  assert.deepEqual(names(result.keyword), ['two']);
  assert.equal(result.counts.keywordUnderMatched, 1);
});

test('keywords: a section that carries no weight never passes', () => {
  assert.deepEqual(cut({ keyword: [['a', 0, 0]], total: 0 }).keyword, []);
  assert.deepEqual(cut({ keyword: [['a', 0, 0]], total: 2 }).keyword, []);
});

test('the weak band is not confirmed by a section that carries only the common word', () => {
  const [rare, common] = [termWeight(100, 3), termWeight(100, 40)];
  const result = cut({
    meaning: [['rare', 0.79], ['common', 0.79]],
    keyword: [['rare', rare], ['common', common]],
    total: rare + common,
  });
  assert.deepEqual(bands(result.meaning), [['rare', 'weak']]);
  assert.equal(result.counts.belowFloor, 1);
});

test('thresholdsFor: Normal is the preset, Strict and Loose shift by the step', () => {
  assert.deepEqual(thresholdsFor(PRESET, 'normal'), PRESET);
  const strict = thresholdsFor(PRESET, 'strict');
  const loose = thresholdsFor(PRESET, 'loose');
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is ${b}`);
  close(strict.floor, PRESET.floor + LEVEL_STEP);
  close(strict.drop, PRESET.drop - LEVEL_STEP);
  close(strict.relatedDrop, PRESET.relatedDrop - LEVEL_STEP);
  close(loose.floor, PRESET.floor - LEVEL_STEP);
  close(loose.drop, PRESET.drop + LEVEL_STEP);
  close(loose.relatedDrop, PRESET.relatedDrop + LEVEL_STEP);
  assert.equal(strict.weakBand, PRESET.weakBand);
  assert.equal(loose.weakBand, PRESET.weakBand);
});

test('thresholdsFor never lets a drop fall below 0.01', () => {
  const strict = thresholdsFor({ floor: 0.8, weakBand: 0.02, drop: 0.02, relatedDrop: 0.015 }, 'strict');
  assert.equal(strict.drop, 0.01);
  assert.equal(strict.relatedDrop, 0.01);
});

test('Strict passes no more than Normal, and Normal no more than Loose', () => {
  const meaning = [['a', 0.9], ['b', 0.84], ['c', 0.835], ['d', 0.815], ['e', 0.81], ['f', 0.795], ['g', 0.785], ['h', 0.76]];
  const keyword = [['d', 2], ['f', 2], ['g', 1], ['x', 2], ['y', 1]];
  const at = (level) => {
    const preset = thresholdsFor(PRESET, level);
    const result = cut({ meaning, keyword, total: 3, preset });
    return new Set([...names(result.meaning), ...names(result.keyword)]);
  };
  const [strict, normal, loose] = ['strict', 'normal', 'loose'].map(at);
  for (const name of strict) assert.ok(normal.has(name), `${name} of Strict is in Normal`);
  for (const name of normal) assert.ok(loose.has(name), `${name} of Normal is in Loose`);
  assert.ok(strict.size < loose.size);
});

test('related: only the drop, so the best of far neighbours stays', () => {
  const result = cut({ meaning: [['best', 0.5], ['close', 0.47], ['far', 0.4]], floor: null, drop: PRESET.relatedDrop });
  assert.deepEqual(names(result.meaning), ['best', 'close']);
  assert.equal(result.counts.belowFloor, 0);
  assert.equal(result.counts.belowDrop, 1);
});

test('cut counts a section once when both rankings dropped it, and not when one kept it', () => {
  const result = cut({
    meaning: [['best', 0.9], ['both', 0.7], ['kept', 0.7]],
    keyword: [['both', 1], ['kept', 3]],
    total: 3,
  });
  assert.deepEqual(names(result.meaning), ['best']);
  assert.deepEqual(names(result.keyword), ['kept']);
  assert.equal(result.counts.cut, 1);
});
