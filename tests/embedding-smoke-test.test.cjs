// The self-test's fixture, scoring and go criteria (embedding-model "The self-test checks retrieval
// quality", "The self-test states the go criteria"), and the notice texts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const fixture = loadSource('core/embedding/self-test-fixture.ts');
const smoke = loadSource('core/embedding/smoke-test.ts');
const message = loadSource('core/embedding/self-test-message.ts');

const unit = (...values) => {
  const length = Math.hypot(...values);
  return new Float32Array(values.map((v) => v / length));
};

// --- fixture ------------------------------------------------------------------------------

test('the fixture: 20 sections (15 English, 5 German) and 10 queries (5 English, 5 German)', () => {
  assert.equal(fixture.FIXTURE_SECTIONS.length, 20);
  assert.equal(fixture.FIXTURE_SECTIONS.filter((s) => s.language === 'en').length, 15);
  assert.equal(fixture.FIXTURE_SECTIONS.filter((s) => s.language === 'de').length, 5);
  assert.equal(fixture.FIXTURE_QUERIES.length, 10);
  assert.equal(fixture.FIXTURE_QUERIES.filter((q) => q.language === 'de').length, 5);
  assert.equal(fixture.FIXTURE_QUERIES.filter((q) => q.language === 'en').length, 5);
});

test('every query has an expected section that exists, in its own language, and ids are unique', () => {
  const ids = fixture.FIXTURE_SECTIONS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(fixture.FIXTURE_QUERIES.map((q) => q.id)).size, 10);
  for (const query of fixture.FIXTURE_QUERIES) {
    const section = fixture.FIXTURE_SECTIONS.find((s) => s.id === query.expected);
    assert.ok(section, `${query.id} targets ${query.expected}`);
    assert.equal(section.language, query.language, `${query.id}: the target is in the query's language`);
  }
  assert.equal(new Set(fixture.FIXTURE_QUERIES.map((q) => q.expected)).size, 10, 'each section answers at most one query');
});

test('the German sections are the ones whose ids end in -de, and no section is empty or over 200 words', () => {
  for (const section of fixture.FIXTURE_SECTIONS) {
    assert.equal(section.id.endsWith('-de'), section.language === 'de', section.id);
    const words = section.text.split(/\s+/).filter(Boolean).length;
    assert.ok(words >= 40 && words <= 200, `${section.id}: ${words} words`);
  }
});

test('the queries are those of design D9', () => {
  assert.deepEqual(
    fixture.FIXTURE_QUERIES.map((q) => [q.id, q.query]),
    [
      ['en-1', "How do I capture row-level changes from a database's transaction log?"],
      ['en-2', 'Why should running the same pipeline twice give the same result?'],
      ['en-3', 'bronze, silver and gold layers in a lakehouse'],
      ['en-4', 'store a large message payload outside the queue and pass only a reference'],
      ['en-5', 'a distributed database can only guarantee two of consistency, availability and partition tolerance'],
      ['de-1', 'Wie verteile ich eine große Tabelle auf mehrere Server?'],
      ['de-2', 'Hubs, Links und Satelliten im Data Warehouse'],
      ['de-3', 'Redundanz in Tabellen mit Normalformen vermeiden'],
      ['de-4', 'Ereignisse laufend verarbeiten statt in nächtlichen Batches'],
      ['de-5', 'Vereinbarung zwischen Datenproduzent und Konsument über Schema und Qualität'],
    ],
  );
});

test('the benchmark texts: 32 texts of at least 260 words, so each reaches the 256-token cut', () => {
  const texts = fixture.benchmarkTexts();
  assert.equal(texts.length, 32);
  for (const text of texts) assert.ok(text.split(/\s+/).filter(Boolean).length >= 260);
  assert.equal(new Set(texts).size, 32, "all 32 texts differ");
});

test('the fixture names its source and licence', () => {
  assert.match(fixture.FIXTURE_SOURCE, /CC0/);
});

// --- ranking ------------------------------------------------------------------------------

test('rankOf: 1 for the best score, counting sections that score at least as high', () => {
  const query = unit(1, 0);
  const sections = [unit(0, 1), unit(1, 0.1), unit(1, 1), unit(-1, 0)];
  assert.equal(smoke.rankOf(query, sections, 1), 1);
  assert.equal(smoke.rankOf(query, sections, 2), 2);
  assert.equal(smoke.rankOf(query, sections, 0), 3);
  assert.equal(smoke.rankOf(query, sections, 3), 4);
});

test('rankOf: a tie counts against the expected section', () => {
  const same = unit(1, 1);
  assert.equal(smoke.rankOf(unit(1, 0), [same, same, same], 1), 3, 'three identical vectors: the expected one is last');
  assert.equal(smoke.rankOf(unit(1, 0), [unit(1, 1), unit(1, 1)], 0), 2);
});

test('scoreSmokeTest: ranks by query id, hits are rank <= 3, norm deviation is reported', () => {
  const queries = [
    { id: 'q1', language: 'en', query: 'a', expected: 's1' },
    { id: 'q2', language: 'en', query: 'b', expected: 's2' },
  ];
  const sectionIds = ['s1', 's2', 's3', 's4', 's5'];
  const sections = [unit(1, 0), unit(0, 1), unit(0.9, 0.1), unit(0.8, 0.2), unit(0.7, 0.3)];
  const queryVectors = [unit(1, 0), unit(1, 0)];
  const result = smoke.scoreSmokeTest(queries, queryVectors, sectionIds, sections);
  // q1: s1 scores 1, best. q2: s2 scores 0, and four sections score more: rank 5.
  assert.deepEqual(result.ranks, [{ id: 'q1', rank: 1 }, { id: 'q2', rank: 5 }]);
  assert.equal(result.hits, 1);
  assert.equal(result.total, 2);
  assert.ok(result.maxNormDeviation < 1e-6);
  const unnormalized = smoke.scoreSmokeTest(queries, [new Float32Array([2, 0]), queryVectors[1]], sectionIds, sections);
  assert.ok(Math.abs(unnormalized.maxNormDeviation - 1) < 1e-6);
});

test('rank 3 is a hit and rank 4 is not', () => {
  const queries = [{ id: 'q', language: 'en', query: 'a', expected: 'e' }];
  const ids = ['x', 'y', 'e', 'z'];
  const make = (expectedScore) => {
    // three other sections score 0.9, 0.8, 0.7; the expected one scores `expectedScore`
    const at = (score) => new Float32Array([score, Math.sqrt(1 - score * score)]);
    return [at(0.9), at(0.8), at(expectedScore), at(0.7)];
  };
  assert.equal(smoke.scoreSmokeTest(queries, [unit(1, 0)], ids, make(0.75)).ranks[0].rank, 3);
  assert.equal(smoke.scoreSmokeTest(queries, [unit(1, 0)], ids, make(0.75)).hits, 1);
  assert.equal(smoke.scoreSmokeTest(queries, [unit(1, 0)], ids, make(0.6)).ranks[0].rank, 4);
  assert.equal(smoke.scoreSmokeTest(queries, [unit(1, 0)], ids, make(0.6)).hits, 0);
});

test('the threshold: 8 of 10 hits meets the smoke criterion, 7 does not', () => {
  assert.equal(smoke.evaluateGoCriteria({ loadMs: 1000, sectionsPerSecond: 50, hits: 8 }).allMet, true);
  const seven = smoke.evaluateGoCriteria({ loadMs: 1000, sectionsPerSecond: 50, hits: 7 });
  assert.equal(seven.allMet, false);
  assert.deepEqual(seven.criteria.filter((c) => !c.met).map((c) => [c.id, c.value, c.limit]), [['smoke', 7, 8]]);
});

// --- go criteria --------------------------------------------------------------------------

test('go criteria: all met', () => {
  const verdict = smoke.evaluateGoCriteria({ loadMs: 4200, sectionsPerSecond: 12.34, hits: 9 });
  assert.equal(verdict.allMet, true);
  assert.deepEqual(verdict.criteria.map((c) => [c.id, c.met]), [['load', true], ['speed', true], ['smoke', true]]);
});

test('go criteria: load must be under 20 s (20 s itself misses), each miss names value and limit', () => {
  assert.equal(smoke.evaluateGoCriteria({ loadMs: 19_999, sectionsPerSecond: 9, hits: 10 }).allMet, true);
  const missed = smoke.evaluateGoCriteria({ loadMs: 20_000, sectionsPerSecond: 9, hits: 10 });
  assert.equal(missed.allMet, false);
  const load = missed.criteria.find((c) => c.id === 'load');
  assert.deepEqual([load.met, load.value, load.limit], [false, 20_000, 20_000]);
  assert.equal(load.text, 'load time 20.0 s (limit 20 s)');
});

test('go criteria: speed must be at least 5 sections per second', () => {
  assert.equal(smoke.evaluateGoCriteria({ loadMs: 1, sectionsPerSecond: 5, hits: 10 }).allMet, true);
  const slow = smoke.evaluateGoCriteria({ loadMs: 1, sectionsPerSecond: 4.96, hits: 10 });
  const speed = slow.criteria.find((c) => c.id === 'speed');
  assert.deepEqual([speed.met, speed.value, speed.limit], [false, 4.96, 5]);
  assert.equal(speed.text, '5.0 sections/s at 256 tokens (needs 5)');
});

test('go criteria: several misses are all reported', () => {
  const verdict = smoke.evaluateGoCriteria({ loadMs: 30_000, sectionsPerSecond: 1, hits: 2 });
  assert.deepEqual(verdict.criteria.filter((c) => !c.met).map((c) => c.id), ['load', 'speed', 'smoke']);
});

// --- notices ------------------------------------------------------------------------------

test('notices: failure with step and reason, already running; the download notices are the presenter\'s now', () => {
  assert.equal(message.downloadStartedNotice, undefined);
  assert.equal(message.downloadFinishedNotice, undefined);
  assert.equal(message.failedNotice('load', 'the embedding worker stopped: out of memory'), 'Latent: the embedding test failed at the load step: the embedding worker stopped: out of memory');
  assert.equal(message.ALREADY_RUNNING, 'A test of the embedding model is already running.');
});

test('the result notice: numbers and "go criteria are met", or each missed criterion', () => {
  const met = smoke.evaluateGoCriteria({ loadMs: 4200, sectionsPerSecond: 12.3, hits: 9 });
  assert.equal(
    message.resultNotice({ platform: 'macos', threads: 4, threadReason: 'threads', loadMs: 4200, sectionsPerSecond: 12.3, sectionsPerSecond128: 25.04, smokeHits: 9, smokeTotal: 10, verdict: met }),
    'Latent embedding test on macos: 4 threads, load 4.2 s, 12.3 sections/s at 256 tokens (25.0 at 128), smoke test 9 of 10. The go criteria are met on this device.',
  );
  const missed = smoke.evaluateGoCriteria({ loadMs: 25_000, sectionsPerSecond: 3, hits: 9 });
  const text = message.resultNotice({ platform: 'ios', threads: 1, threadReason: 'no-shared-array-buffer', loadMs: 25_000, sectionsPerSecond: 3, sectionsPerSecond128: 6, smokeHits: 9, smokeTotal: 10, verdict: missed });
  assert.match(text, /Go criteria not met: load time 25\.0 s \(limit 20 s\); 3\.0 sections\/s at 256 tokens \(needs 5\)\.$/);
  assert.ok(!text.includes('smoke test 9 of 10 (needs'), 'a met criterion is not listed as missed');
});

test('the result notice for a model that was loaded already names the first load', () => {
  const met = smoke.evaluateGoCriteria({ loadMs: 3200, sectionsPerSecond: 12.3, hits: 9 });
  const text = message.resultNotice({ platform: 'macos', threads: 4, threadReason: 'threads', loadMs: 3200, alreadyLoaded: true, sectionsPerSecond: 12.3, sectionsPerSecond128: 25.04, smokeHits: 9, smokeTotal: 10, verdict: met });
  assert.match(text, /^Latent embedding test on macos: 4 threads, already loaded \(first load 3\.2 s\), 12\.3 sections\/s/);
  assert.ok(!text.includes(', load '));
});

test('the thread text: the count, or one thread with the reason in words', () => {
  assert.equal(message.threadsText(4, 'threads'), '4 threads');
  assert.equal(message.threadsText(2, 'threads'), '2 threads');
  assert.equal(message.threadsText(1, 'no-shared-array-buffer'), '1 thread (no shared memory on this device)');
  assert.equal(message.threadsText(1, 'no-wasm-threads'), '1 thread (WebAssembly threads are not supported here)');
  assert.equal(message.threadsText(1, 'one-core'), '1 thread (few CPU cores)');
  assert.equal(message.threadsText(1, 'runtime-fallback'), '1 thread (the runtime fell back after the threads failed to start)');
});

test('the result notice with one thread names the reason', () => {
  const met = smoke.evaluateGoCriteria({ loadMs: 4200, sectionsPerSecond: 6, hits: 9 });
  assert.equal(
    message.resultNotice({ platform: 'android', threads: 1, threadReason: 'one-core', loadMs: 4200, sectionsPerSecond: 6, sectionsPerSecond128: 11.5, smokeHits: 9, smokeTotal: 10, verdict: met }),
    'Latent embedding test on android: 1 thread (few CPU cores), load 4.2 s, 6.0 sections/s at 256 tokens (11.5 at 128), smoke test 9 of 10. The go criteria are met on this device.',
  );
});
