// Find a note (retrieval spec, the find-note requirements; find-note-and-outline design Q1 to Q3, Q6),
// over fakes for the scope, the names and a scripted matcher whose scores the test sets, and a
// recording log. The service holds no store, keyword index, embedder or note reader.
const test = require('node:test');
const assert = require('node:assert/strict');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { loadSource } = require('./helpers/load-source.cjs');

const { isSearchError } = loadSource('core/retrieval/errors.ts');
const { FindNoteService, orderMatches } = loadSource('core/retrieval/find-note.ts');

/**
 * `names` is a list of `{ path, aliases?, title? }`; `scores` maps a text to a score (a missing text
 * does not match). `outOfScope` paths are excluded, `pending` ones undecided.
 */
function setup({ names, scores = {}, outOfScope = [], start = true, over = {} }) {
  const noteNames = names.map(({ path, aliases = [], title }) => ({
    path,
    title: title ?? path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, ''),
    aliases,
  }));
  const seen = [];
  const state = { excluded: new Set(outOfScope), decided: [] };
  const scope = {
    decide(path) {
      state.decided.push(path);
      return state.excluded.has(path) ? { inScope: false, reason: 'excluded' } : { inScope: true };
    },
  };
  const matcher = {
    prepared: [],
    prepare(query) {
      matcher.prepared.push(query);
      return (text) => {
        seen.push(text);
        return text in scores ? scores[text] : null;
      };
    },
  };
  const { log, entries } = recordingLog();
  let ms = 0;
  const deps = { scope, names: { list: () => noteNames }, matcher, now: () => (ms += 1), log, ...over };
  const service = new FindNoteService(deps);
  if (start) service.start();
  return { service, find: (query, options) => service.findNote(query, options), entries, seen, state, matcher, deps };
}

const fails = (expected, reason) => (error) => {
  assert.equal(isSearchError(error) && error.code, expected, String(error));
  if (reason !== undefined) assert.equal(error.reason, reason);
  return true;
};
const pathsOf = (answer) => answer.results.map((hit) => hit.path);

test('a note is found by its title', async () => {
  const run = setup({ names: [{ path: 'Notes/Lakehouse.md' }, { path: 'Notes/Plain.md' }], scores: { Lakehouse: -1 } });
  const answer = await run.find('lakehouse');
  assert.deepEqual(answer, { results: [{ path: 'Notes/Lakehouse.md', title: 'Lakehouse', matchedOn: 'title' }] });
});

test('a note is found by an alias, which comes back as written', async () => {
  const run = setup({ names: [{ path: 'Projects/Plan.md', aliases: ['Q3 roadmap'] }], scores: { 'Q3 roadmap': -2 } });
  const answer = await run.find('q3 road');
  assert.deepEqual(answer.results, [{ path: 'Projects/Plan.md', title: 'Plan', matchedOn: 'alias', alias: 'Q3 roadmap' }]);
});

test('a note is found by its path, without .md, so a folder name finds the notes in it', async () => {
  const run = setup({ names: [{ path: 'Projects/Plan.md' }], scores: { 'Projects/Plan': -3 } });
  const answer = await run.find('projects');
  assert.deepEqual(answer.results, [{ path: 'Projects/Plan.md', title: 'Plan', matchedOn: 'path' }]);
  assert.ok(run.seen.includes('Projects/Plan') && !run.seen.includes('Projects/Plan.md'));
});

test('one hit per note, with its best name', async () => {
  const run = setup({ names: [{ path: 'A/Plan.md', aliases: ['Plan b'] }], scores: { Plan: -5, 'Plan b': -1, 'A/Plan': -3 } });
  assert.deepEqual((await run.find('plan')).results, [{ path: 'A/Plan.md', title: 'Plan', matchedOn: 'alias', alias: 'Plan b' }]);
});

test('a title wins over an alias of the same score, and an alias over the path', async () => {
  const run = setup({
    names: [{ path: 'F/Plan.md', aliases: ['Plan'] }, { path: 'G/X.md', aliases: ['plan'] }],
    scores: { Plan: -1, 'F/Plan': -1, plan: -1, 'G/X': -1 },
  });
  const answer = await run.find('plan');
  assert.deepEqual(answer.results.map((hit) => [hit.path, hit.matchedOn]), [['F/Plan.md', 'title'], ['G/X.md', 'alias']]);
  assert.ok(!('alias' in answer.results[0]));
});

test('of several matching aliases the best one, and the first on a tie', async () => {
  const best = setup({ names: [{ path: 'A.md', aliases: ['one', 'two', 'three'] }], scores: { one: -4, two: -2, three: -3 } });
  assert.equal((await best.find('x')).results[0].alias, 'two');
  const tie = setup({ names: [{ path: 'A.md', aliases: ['one', 'two'] }], scores: { one: -2, two: -2 } });
  assert.equal((await tie.find('x')).results[0].alias, 'one');
});

test('notes are ordered by score, then kind, then path', async () => {
  const run = setup({
    names: [{ path: 'b/Zed.md' }, { path: 'a/Zed.md' }, { path: 'c/Other.md', aliases: ['alias hit'] }, { path: 'd/Best.md' }, { path: 'e/Path.md' }],
    scores: { Zed: -2, 'alias hit': -2, Best: -1, 'e/Path': -2 },
  });
  assert.deepEqual(pathsOf(await run.find('x')), ['d/Best.md', 'a/Zed.md', 'b/Zed.md', 'c/Other.md', 'e/Path.md']);
});

test('orderMatches does not change its input', () => {
  const input = [
    { score: -2, match: { path: 'b.md', matchedOn: 'title' } },
    { score: -1, match: { path: 'a.md', matchedOn: 'path' } },
  ];
  const copy = [...input];
  assert.deepEqual(orderMatches(input).map((item) => item.match.path), ['a.md', 'b.md']);
  assert.deepEqual(input, copy);
});

test('the limit cuts the answer, 10 by default', async () => {
  const names = Array.from({ length: 15 }, (_, i) => ({ path: `N/${String(i).padStart(2, '0')}.md` }));
  const scores = Object.fromEntries(names.map(({ path }) => [path.slice(2, 4), -1]));
  const run = setup({ names, scores });
  assert.equal((await run.find('x')).results.length, 10);
  assert.equal((await run.find('x', { limit: 3 })).results.length, 3);
  assert.deepEqual(pathsOf(await run.find('x', { limit: 2 })), ['N/00.md', 'N/01.md']);
});

test('aliases are used with an empty returnable list: the service never asks isReturnable', async () => {
  const run = setup({
    names: [{ path: 'Projects/Plan.md', aliases: ['Q3 roadmap'] }],
    scores: { 'Q3 roadmap': -1 },
    over: { scope: { decide: () => ({ inScope: true }), isReturnable: () => assert.fail('isReturnable asked') } },
  });
  assert.equal((await run.find('q3')).results[0].alias, 'Q3 roadmap');
});

test('excluded and undecided notes are never matched and in no count', async () => {
  const run = setup({
    names: [{ path: 'Private/Secret.md', aliases: ['Passwords'] }, { path: 'Notes/Open.md' }, { path: 'Pending/Wait.md', aliases: ['Later'] }],
    scores: { Secret: -1, Passwords: -1, 'Private/Secret': -1, Open: -1, Wait: -1, Later: -1 },
    outOfScope: ['Private/Secret.md', 'Pending/Wait.md'],
  });
  const answer = await run.find('x');
  assert.deepEqual(pathsOf(answer), ['Notes/Open.md']);
  for (const hidden of ['Secret', 'Passwords', 'Private/Secret', 'Wait', 'Later', 'Pending/Wait']) assert.ok(!run.seen.includes(hidden), hidden);
  assert.equal(run.entries.find((entry) => entry.message === 'Find note').details[0].candidates, 1);
});

test('a note excluded between the match and the return is dropped and counted as such', async () => {
  const run = setup({ names: [{ path: 'A.md' }, { path: 'B.md' }], scores: { A: -1, B: -2 } });
  let calls = 0;
  run.deps.scope.decide = (path) => {
    calls++;
    // Passes the first pass for both notes, then A is excluded.
    return path === 'A.md' && calls > 2 ? { inScope: false, reason: 'excluded' } : { inScope: true };
  };
  const answer = await run.find('x');
  assert.deepEqual(pathsOf(answer), ['B.md']);
  assert.deepEqual(run.entries.find((entry) => entry.message === 'Find note').details[0].dropped, 1);
});

test('a note without aliases (no metadata yet) is still found by its title', async () => {
  const run = setup({ names: [{ path: 'New.md', aliases: [] }], scores: { New: -1 } });
  assert.equal((await run.find('new')).results[0].matchedOn, 'title');
});

test('nothing found is an empty answer, not an error', async () => {
  const run = setup({ names: [{ path: 'A.md' }] });
  assert.deepEqual(await run.find('zzz'), { results: [] });
});

test('the query is trimmed and prepared once for the whole pass', async () => {
  const run = setup({ names: [{ path: 'A.md' }, { path: 'B.md' }] });
  await run.find('  lake  ');
  assert.deepEqual(run.matcher.prepared, ['lake']);
});

test('before start the call is not-ready starting; an invalid request is refused first', async () => {
  const run = setup({ names: [{ path: 'A.md' }], start: false });
  await assert.rejects(run.find('a'), fails('not-ready', 'starting'));
  await assert.rejects(run.find(''), fails('invalid-argument'));
  run.service.start();
  assert.deepEqual(await run.find('a'), { results: [] });
});

test('invalid requests are refused: query, limit and options', async () => {
  const run = setup({ names: [{ path: 'A.md' }] });
  for (const query of ['', '  ', undefined, 7]) await assert.rejects(run.find(query), fails('invalid-argument'));
  await assert.rejects(run.find('x'.repeat(1001)), fails('invalid-argument'));
  for (const limit of [0, 51, 1.5]) await assert.rejects(run.find('x', { limit }), fails('invalid-argument'));
  await assert.rejects(run.find('x', 'five'), fails('invalid-argument'));
});

test('a stopped call fails aborted: before, during and after the pass', async () => {
  const run = setup({ names: [{ path: 'A.md' }], scores: { A: -1 } });
  const before = new AbortController();
  before.abort();
  await assert.rejects(run.find('a', { signal: before.signal }), fails('aborted'));
  assert.deepEqual(run.matcher.prepared, []);

  const many = Array.from({ length: 600 }, (_, i) => ({ path: `N/${i}.md` }));
  const during = new AbortController();
  const second = setup({ names: many });
  let decided = 0;
  second.deps.scope.decide = () => {
    if (++decided === 300) during.abort();
    return { inScope: true };
  };
  await assert.rejects(second.find('a', { signal: during.signal }), fails('aborted'));
  assert.ok(decided < 600, 'the pass stops between notes');

  // Stopped while the last note is decided: no note is cut, the end of the pass sees it.
  const after = new AbortController();
  const third = setup({ names: [{ path: 'A.md' }], scores: { A: -1 } });
  third.deps.scope.decide = () => {
    after.abort();
    return { inScope: true };
  };
  await assert.rejects(third.find('a', { signal: after.signal }), fails('aborted'));
});

test('an unexpected failure is internal and logged at warn with its kind only', async () => {
  const run = setup({ names: [{ path: 'A.md' }], over: { names: { list: () => { throw new TypeError('SECRET-PATH Notes/Hidden.md'); } } } });
  await assert.rejects(run.find('SECRET-QUERY'), fails('internal'));
  const [entry] = run.entries;
  assert.deepEqual([entry.level, entry.message, entry.details[0]], ['warn', 'Find note failed', { code: 'internal', kind: 'TypeError' }]);
});

test('a log line per call: counts and a time, never the query, a path, a title or an alias', async () => {
  const run = setup({
    names: [{ path: 'Projects/Plan.md', aliases: ['Q3 roadmap'] }, { path: 'Notes/Lakehouse.md' }, { path: 'Private/Secret.md', aliases: ['Passwords'] }],
    scores: { Lakehouse: -1, 'Q3 roadmap': -2, 'Projects/Plan': -3 },
    outOfScope: ['Private/Secret.md'],
  });
  await run.find('SECRET-QUERY', { limit: 5 });
  assert.equal(run.entries.length, 1);
  const [entry] = run.entries;
  assert.deepEqual([entry.level, entry.message], ['debug', 'Find note']);
  assert.deepEqual(entry.details[0], { limit: 5, candidates: 2, hits: 2, matched: { title: 1, alias: 1, path: 0 }, dropped: 0, ms: 1 });
  assert.doesNotMatch(JSON.stringify(run.entries), /SECRET|Plan|Lakehouse|Q3|roadmap|Passwords|Notes|Projects/);
});

test('refusals are logged at debug with the code and the reason, no input', async () => {
  const run = setup({ names: [], start: false });
  await assert.rejects(run.find('SECRET-QUERY'), fails('not-ready'));
  await assert.rejects(run.find('', { limit: 99 }), fails('invalid-argument'));
  assert.deepEqual(run.entries.map((entry) => [entry.level, entry.message, entry.details[0]]), [
    ['debug', 'Find note refused', { code: 'not-ready', reason: 'starting' }],
    ['debug', 'Find note refused', { code: 'invalid-argument' }],
  ]);
  assert.doesNotMatch(JSON.stringify(run.entries), /SECRET/);
});

test('the service holds only a scope, names, a matcher, a clock and a log: no index, no model', () => {
  const { deps } = setup({ names: [] });
  assert.deepEqual(Object.keys(deps).sort(), ['log', 'matcher', 'names', 'now', 'scope']);
});
