// The two events (public-api design D7, D9): status at most once a second with the latest at the
// end, changed notes only as far as the scope allows, and a listener that throws harms nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { apiSetup, PRIVATE } = require('./helpers/api-setup.cjs');
const { assertPlain } = require('./helpers/plain-data.cjs');

const pending = { inScope: false, reason: 'pending' };
const excluded = { inScope: false, reason: 'excluded' };

function listen(options) {
  const run = apiSetup(options);
  const statuses = [];
  const changes = [];
  const offStatus = run.v1.onStatusChange((status) => statuses.push(status));
  const offIndex = run.v1.onIndexChange((change) => changes.push(change));
  return { ...run, statuses, changes, offStatus, offIndex };
}

test('10 seconds of status changes: at most 11 calls, the last one the latest', () => {
  const run = listen({ state: 'ready' });
  for (let i = 1; i <= 100; i++) {
    run.emitStatus({ state: 'indexing', progress: { done: i, total: 100 } });
    if (i === 100) run.emitStatus({ state: 'ready', progress: undefined });
    run.timers.advance(100);
  }
  run.timers.advance(5_000);
  assert.ok(run.statuses.length <= 11, `${run.statuses.length} calls`);
  assert.deepEqual(run.statuses[0].progress, { done: 1, total: 100 }, 'the first change at once');
  assert.equal(run.statuses.at(-1).state, 'ready');
  assert.equal(run.timers.pendingCount, 0);
  run.statuses.forEach(assertPlain);
});

test('only changes of the mapped status are delivered', () => {
  const run = listen({ state: 'idle' });
  run.emitStatus({ state: 'ready' }); // both map to ready
  assert.deepEqual(run.statuses, []);
  run.emitStatus({ state: 'indexing' });
  run.emitStatus({ state: 'indexing' });
  run.timers.advance(2_000);
  assert.equal(run.statuses.length, 1);
});

test('a change undone within the second is not delivered twice', () => {
  const run = listen({ state: 'ready' });
  run.emitStatus({ state: 'indexing' });
  run.emitStatus({ state: 'ready' });
  run.emitStatus({ state: 'indexing' });
  run.timers.advance(2_000);
  assert.deepEqual(run.statuses.map((status) => status.state), ['indexing']);
});

test('a call that changes whether meaning search works is heard', async () => {
  const run = listen({
    search: async () => {
      run.core.keywordOnly = 'model-failed';
      return { results: [], partial: false, mode: 'keyword' };
    },
  });
  await run.v1.search('x');
  assert.deepEqual(run.statuses.map((status) => status.semantic), [false]);
});

test('each listener gets its own copy', () => {
  const run = listen({ state: 'ready' });
  const second = [];
  run.v1.onStatusChange((status) => { status.counts.notes = 99; });
  run.v1.onStatusChange((status) => second.push(status));
  run.emitStatus({ state: 'indexing' });
  assert.equal(second[0].counts.notes, 0);
});

test('an unsubscribed listener is not called', () => {
  const run = listen({ state: 'ready' });
  run.offStatus();
  run.offIndex();
  run.emitStatus({ state: 'indexing' });
  run.emitChanges(['a.md']);
  assert.deepEqual([run.statuses, run.changes], [[], []]);
});

test('changed notes arrive as plain data', () => {
  const run = listen();
  run.emitChanges(['a.md', 'b.md']);
  assert.deepStrictEqual(run.changes, [{ paths: ['a.md', 'b.md'] }]);
  assertPlain(run.changes[0]);
});

test('an excluded path is never named, also for a removal, and no call is made when none is left', () => {
  const run = listen();
  run.core.decisions.set('Secret/a.md', excluded);
  run.core.gone.set('Secret/a.md', excluded);
  run.emitChanges(['Secret/a.md']);
  assert.deepEqual(run.changes, []);
  run.emitChanges(['Secret/a.md', 'b.md']);
  assert.deepStrictEqual(run.changes, [{ paths: ['b.md'] }]);
});

test('a path not decided yet is named only if it is in scope as a note that is gone', () => {
  const run = listen();
  // With the rule tag: privat saved: a deleted note and both paths of a rename.
  run.core.decisions.set('Notes/a.md', pending);
  run.core.gone.set('Notes/a.md', { inScope: true });
  // A note that exists and is not read yet stays hidden.
  run.core.decisions.set('Notes/new.md', pending);
  run.core.gone.set('Notes/new.md', pending);
  run.emitChanges(['Notes/a.md', 'Notes/b.md', 'Notes/new.md']);
  assert.deepStrictEqual(run.changes, [{ paths: ['Notes/a.md', 'Notes/b.md'] }]);
});

test('a note removed because it gained the excluding tag stays hidden, without asking as gone', () => {
  const run = listen();
  run.core.decisions.set('Notes/c.md', excluded);
  run.core.gone.set('Notes/c.md', { inScope: true });
  run.emitChanges(['Notes/c.md']);
  assert.deepEqual(run.changes, []);
});

test('a listener that throws does not stop the next one; its kind is warned about, not its message', () => {
  const run = apiSetup({ state: 'ready' });
  const heard = [];
  const boom = () => { throw new RangeError('Geheimwort in Privat/Geheimnis.md'); };
  run.v1.onStatusChange(boom);
  run.v1.onStatusChange(() => heard.push('status'));
  run.v1.onIndexChange(boom);
  run.v1.onIndexChange(() => heard.push('index'));
  run.emitStatus({ state: 'indexing' });
  run.emitChanges(['Privat/Geheimnis.md']);
  assert.deepEqual(heard, ['status', 'index']);
  assert.deepEqual(run.entries.map((e) => [e.level, e.message, e.details[0]]), [
    ['warn', 'API listener failed', { event: 'status', kind: 'RangeError' }],
    ['warn', 'API listener failed', { event: 'index', kind: 'RangeError' }],
  ]);
  const text = JSON.stringify(run.entries);
  for (const word of PRIVATE) assert.ok(!text.includes(word), word);
});

test('after dispose: no call, no timer, no core subscription, and new listeners are not added', () => {
  const run = listen({ state: 'ready' });
  run.emitStatus({ state: 'indexing' });
  run.emitStatus({ state: 'ready' }); // waits for the timer
  assert.equal(run.timers.pendingCount, 1);
  run.dispose();
  assert.equal(run.timers.pendingCount, 0);
  assert.deepEqual([run.statusListeners.size, run.changeListeners.size], [0, 0]);
  run.v1.onStatusChange((status) => run.statuses.push(status))();
  run.v1.onIndexChange(() => run.changes.push(1))();
  run.timers.advance(5_000);
  assert.equal(run.statuses.length, 1);
  assert.deepEqual(run.changes, []);
});
