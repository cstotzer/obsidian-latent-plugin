// IndexSync (vault-index spec; index-sync design D3, D6 to D9, D12, D13): the per-note debounce, the
// automatic starts, the reconcile timer, "Index on this device" and pause, over a real VaultIndex
// with fake-indexeddb, a fake event source, fake timers and a counting embedder.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { syncSetup, fakeDevice, settle, SYNC_DELAY_MS, RECONCILE_INTERVAL_MS } = require('./helpers/sync-setup.cjs');
const { disk, notes, sectioned } = require('./helpers/index-setup.cjs');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

/** A started, up-to-date index. */
async function started(options) {
  const run = syncSetup(options);
  await run.begin();
  return run;
}

// --- the delay (spec: "Changes are synced two seconds after the last change of a note") ------------

test('a note waits 2 s', () => {
  assert.equal(SYNC_DELAY_MS, 2000);
});

test('a burst of typing is one sync, 2 s after the last change, and nothing is read before', async () => {
  const run = await started({ files: { 'a.md': 'a' } });
  for (let i = 0; i < 10; i++) {
    run.edit('a.md', `Satz ${'x'.repeat(i + 2)}`);
    await run.advance(1000);
  }
  assert.deepEqual(run.reader.reads, []);
  await run.advance(999);
  assert.deepEqual(run.reader.reads, []);
  await run.advance(1);
  assert.deepEqual(run.reader.reads, ['a.md']);
  assert.equal(run.all('Index sync').length, 1);
});

test('two notes are each synced at their own 2 s', async () => {
  const run = await started({ files: { 'a.md': 'a', 'b.md': 'b' } });
  run.edit('a.md', 'Alpha neu');
  await run.advance(1500);
  run.edit('b.md', 'Beta neu');
  await run.advance(500);
  assert.deepEqual(run.reader.reads, ['a.md']);
  await run.advance(1500);
  assert.deepEqual(run.reader.reads, ['a.md', 'b.md']);
});

test('a storm of 1,000 paths keeps one timer pending and is one batch', async () => {
  const run = await started({ files: notes(1) });
  const before = run.timers.pendingCount;
  for (let i = 0; i < 1000; i++) run.events.deleted(`x/${i}.md`);
  assert.equal(run.timers.pendingCount, before + 1);
  await run.advance();
  assert.equal(run.all('Index sync due').length, 1);
  assert.equal(run.timers.pendingCount, before);
});

test('events before start are never seen', async () => {
  const run = syncSetup({ files: notes(1) });
  run.edit('N/00.md', 'Früh geändert');
  assert.equal(run.timers.pendingCount, 0);
  assert.equal(run.events.listenerCount(), 0);
});

test('an event during a run is synced after it', async () => {
  const run = syncSetup({ files: { 'a.md': sectioned(20) } });
  run.embedder.hold = true;
  await run.sync.start();
  void run.index.build();
  await settle();
  run.create('b.md', 'neu');
  await run.advance();
  assert.equal(run.store.hasNote('b.md'), false);
  run.embedder.hold = false;
  run.embedder.release();
  await settle();
  assert.deepEqual(run.store.paths().sort(), ['a.md', 'b.md']);
});

// --- following the vault (spec: "The index follows vault changes") ---------------------------------

test('an edited paragraph embeds that section only and reads no other note', async () => {
  const run = await started({ files: { 'a.md': sectioned(5), 'b.md': 'b' } });
  run.edit('a.md', sectioned(5).replace('Text 2.', 'Ganz anderer Text 2.'));
  await run.advance();
  assert.equal(run.embedder.texts().length, 1);
  assert.deepEqual(run.reader.reads, ['a.md']);
  assert.equal(run.store.sectionsOf('a.md').length, 5);
  assert.equal(run.line('Index sync').details[0].reused, 4);
});

test('a new note is in the index a few seconds later', async () => {
  const run = await started({ files: notes(1) });
  run.create('neu.md', 'Ein Absatz.');
  await run.advance();
  assert.equal(run.store.hasNote('neu.md'), true);
  assert.equal(run.index.status().notIndexed, 0);
});

test('a note skipped for stale metadata is read again at its changed event', async () => {
  const run = await started({ files: { 'a.md': '# H\n\nText.' } });
  run.reader.stale.add('a.md');
  run.edit('a.md', '# H\n\nGeänderter Text.');
  await run.advance();
  assert.equal(run.line('A note could not be indexed').details[0].kind, 'stale-metadata');
  run.reader.stale.delete('a.md');
  run.events.changed('a.md');
  await run.advance();
  assert.equal(run.embedder.texts().at(-1).includes('Geänderter Text.'), true);
});

test('the debounce firing is one debug line with counts', async () => {
  const run = await started({ files: notes(2) });
  run.edit('N/00.md', 'Ein anderer Satz.');
  run.events.changed('N/01.md'); // unchanged
  await run.advance();
  assert.deepEqual(run.line('Index sync due', 'debug').details, [{ notes: 2, reads: 1 }]);
});

// --- removals and moves (spec: "Removals and moves do not wait for a run") -------------------------

test('a note deleted with the model missing is removed', async () => {
  const run = await started({ files: notes(2) });
  run.model.change(false);
  run.remove('N/00.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['N/01.md']);
});

// --- renames (spec: "A rename keeps unchanged vectors") --------------------------------------------

test('a folder move: 12 notes follow, nothing read or embedded', async () => {
  const run = await started({ files: notes(12, 'Projekte') });
  const loads = run.embedder.loads;
  for (const path of Object.keys(run.files).sort()) run.rename(path, `Archiv/${path}`);
  await run.advance();
  assert.equal(run.store.paths().length, 12);
  assert.ok(run.store.paths().every((path) => path.startsWith('Archiv/Projekte/')));
  assert.deepEqual([run.reader.reads, run.embedder.texts(), run.embedder.loads], [[], [], loads]);
  assert.equal(run.line('Index changes applied').details[0].moved, 12);
});

test('a folder rename plus per-file renames is no double work', async () => {
  const run = await started({ files: notes(3, 'P') });
  for (const path of Object.keys(run.files).sort()) {
    run.rename(path, `A/${path}`);
    run.events.renamed(path, `A/${path}`);
  }
  await run.advance();
  assert.deepEqual(run.store.paths().sort(), ['A/P/00.md', 'A/P/01.md', 'A/P/02.md']);
  assert.deepEqual(run.reader.reads, []);
});

test('a renamed file is embedded again under its new title only', async () => {
  const run = await started({ files: { 'Lakehouse.md': sectioned(3) } });
  run.rename('Lakehouse.md', 'Data Lakehouse.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['Data Lakehouse.md']);
  assert.equal(run.embedder.texts().length, 3);
});

test('a chain of renames moves the note from its first path; renaming back does nothing', async () => {
  const run = await started({ files: { 'x/a.md': 'a' } });
  run.rename('x/a.md', 'y/a.md');
  await run.advance(500);
  run.rename('y/a.md', 'z/a.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['z/a.md']);
  assert.deepEqual(run.reader.reads, []);
  run.rename('z/a.md', 'w/a.md');
  run.rename('w/a.md', 'z/a.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['z/a.md']);
  assert.deepEqual(run.reader.reads, []);
});

test('a rename onto a path another rename just left behind removes what is gone', async () => {
  const run = await started({ files: { 'a.md': 'a', 'c.md': 'c' } });
  run.rename('a.md', 'b.md');
  run.remove('b.md');
  run.rename('c.md', 'b.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['b.md']);
});

test('renamed out of scope and into scope', async () => {
  const run = await started({ files: { 'a.md': 'a', 'Privat/b.md': 'b' }, excludeRules: 'folder: Privat' });
  run.rename('a.md', 'Privat/a.md');
  run.rename('Privat/b.md', 'b.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['b.md']);
  assert.deepEqual(run.reader.reads, ['b.md']);
});

// --- undecided notes (design D12) -------------------------------------------------------------------

test('a note undecided at load is decided when the metadata resolves; it is read for keywords only', async () => {
  const device = disk();
  const files = { 'a.md': 'a', 'b.md': 'b' };
  const first = await started({ files: { ...files }, device });
  first.index.dispose();
  const run = syncSetup({ files, device, excludeRules: 'tag: #hr', unread: ['a.md', 'b.md'] });
  run.reader.ready = false;
  const start = run.sync.start();
  await settle();
  run.timers.advance(30_000);
  await start;
  await settle();
  run.reader.reads.length = 0;
  assert.deepEqual(run.store.paths().sort(), ['a.md', 'b.md']);
  delete run.note('a.md').unread;
  Object.assign(run.note('b.md'), { unread: false, tags: ['#hr'] });
  run.reader.resolve();
  await run.advance();
  assert.deepEqual(run.store.paths(), ['a.md']);
  assert.deepEqual([run.reader.reads, run.embedder.batches], [['a.md'], []]);
});

test('dispose clears every timer and listener', async () => {
  const run = await started({ files: notes(2) });
  run.edit('N/00.md', 'Anders und länger.');
  run.sync.dispose();
  assert.equal(run.timers.pendingCount, 0);
  assert.equal(run.events.listenerCount(), 0);
  assert.equal(run.reader.listenerCount(), 0);
});

// --- automatic starts (spec: "The index starts on its own when it can") ----------------------------

const reasons = (run) => run.all('Index build started').map((entry) => entry.details[0].reason);
const embeds = (run) => run.all('Index build started').map((entry) => [entry.details[0].reason, entry.details[0].embed]);

test('a reconcile waits 30 minutes', () => {
  assert.equal(RECONCILE_INTERVAL_MS, 1_800_000);
});

test('start with an unchanged index: one reconcile reads each note once for keywords, no model load', async () => {
  const device = disk();
  const files = notes(5);
  const first = await started({ files: { ...files }, device });
  first.index.dispose();
  const run = syncSetup({ files, device });
  await run.sync.start();
  await settle();
  assert.deepEqual(reasons(run), ['load']);
  assert.deepEqual([run.reader.reads.sort(), run.embedder.loads, run.embedder.batches], [Object.keys(files), 0, []]);
  assert.equal(run.line('Index build started').level, 'info');
  assert.equal(run.line('Index build finished').level, 'debug');
});

test('model missing at start: the index is loaded, a keyword reconcile runs, no notice, the timer is armed', async () => {
  const device = disk();
  const files = notes(3);
  const first = await started({ files: { ...files }, device });
  first.index.dispose();
  const run = syncSetup({ files, device, ready: false });
  await run.sync.start();
  await settle();
  assert.equal(run.store.counts().notes, 3);
  assert.deepEqual(embeds(run), [['load', false]]);
  assert.deepEqual([run.keywords.paths().length, run.embedder.loads], [3, 0]);
  assert.equal(run.statuses.some((status) => status.running?.notice), false);
  assert.equal(run.timers.pendingCount, 1);
});

test('the model downloaded later starts one reconcile', async () => {
  const run = syncSetup({ files: notes(3), ready: false });
  await run.sync.start();
  await settle();
  run.entries.length = 0;
  run.model.change(true);
  await settle();
  assert.deepEqual(embeds(run), [['model-ready', true]]);
  assert.equal(run.store.counts().notes, 3);
});

test('a scope change starts one reconcile 2 s after the last change; the removed rule brings notes back', async () => {
  const run = await started({ files: { 'Projekte/a.md': 'a', 'b.md': 'b' } });
  await run.exclude('folder: Projekte');
  assert.deepEqual(run.store.paths(), ['b.md']);
  await run.advance(1000);
  await run.exclude('');
  await run.advance(1999);
  assert.deepEqual(reasons(run), []);
  await run.advance(1);
  assert.deepEqual(reasons(run), ['scope-change']);
  assert.deepEqual(run.store.paths().sort(), ['Projekte/a.md', 'b.md']);
});

test('a scope change during a build cancels it and starts a reconcile', async () => {
  const run = await started({ files: { 'a.md': sectioned(20), 'P/b.md': 'b' } });
  run.edit('a.md', sectioned(20).replaceAll('Text', 'Neuer Text'));
  run.embedder.hold = true;
  const build = run.index.build();
  await settle();
  await run.exclude('folder: P');
  run.embedder.hold = false;
  run.embedder.release();
  assert.deepEqual(await build, { outcome: 'cancelled' });
  await run.advance();
  assert.deepEqual(reasons(run), ['user', 'scope-change']);
  assert.deepEqual(run.store.paths(), ['a.md']);
});

// --- the reconcile (spec: "A reconcile catches what events missed") --------------------------------

test('a change made while closed: start reads every note once and embeds only that one', async () => {
  const device = disk();
  const files = notes(3);
  const first = await started({ files: { ...files }, device });
  first.index.dispose();
  files['N/01.md'] = 'Von der Synchronisierung geändert.';
  const run = syncSetup({ files, device });
  await run.sync.start();
  await settle();
  assert.deepEqual([...run.reader.reads].sort(), Object.keys(files));
  assert.equal(run.embedder.texts().length, 1);
  assert.match(run.embedder.texts()[0], /Von der Synchronisierung/);
});

test('a missed event is caught at the next tick, and ticks repeat', async () => {
  const run = await started({ files: notes(2), intervalMs: 60_000 });
  assert.equal(run.timers.pendingCount, 1);
  run.put('N/00.md', 'Ohne Ereignis geändert.');
  await run.advance(59_999);
  assert.deepEqual(reasons(run), []);
  await run.advance(1);
  assert.deepEqual(reasons(run), ['interval']);
  assert.deepEqual(run.reader.reads, ['N/00.md']);
  await run.advance(60_000);
  assert.deepEqual(reasons(run), ['interval', 'interval']);
});

test('the timer is logged when set and cleared, and cleared on dispose', async () => {
  const run = syncSetup({ files: notes(1) });
  await run.sync.start();
  await settle();
  assert.deepEqual(run.line('Index reconcile scheduled', 'debug').details, [{ minutes: 30 }]);
  run.sync.dispose();
  assert.deepEqual(run.line('Index reconcile timer cleared', 'debug').details, [{ minutes: 30 }]);
  assert.equal(run.timers.pendingCount, 0);
  assert.equal(run.events.listenerCount(), 0);
});

test('the 30-minute reconcile also runs without the model, embedding nothing', async () => {
  const run = await started({ files: notes(1) });
  run.model.change(false);
  assert.equal(run.timers.pendingCount, 1);
  await run.advance(RECONCILE_INTERVAL_MS);
  assert.deepEqual(embeds(run), [['interval', false]]);
  assert.equal(run.timers.pendingCount, 1);
});

test('the 30-minute reconcile runs with the device off, stops while paused and at unload', async () => {
  const run = await started({ files: notes(1) });
  run.sync.setDeviceIndexing(false);
  await settle();
  run.entries.length = 0;
  await run.advance(RECONCILE_INTERVAL_MS);
  assert.deepEqual(embeds(run), [['interval', false]]);
  run.sync.setDeviceIndexing(true);
  await settle();
  run.sync.pause();
  assert.equal(run.timers.pendingCount, 0);
  run.sync.resume();
  assert.equal(run.timers.pendingCount, 1);
  run.sync.dispose();
  assert.equal(run.timers.pendingCount, 0);
});

// --- failed runs (spec: "A failed automatic run is not retried at once") ---------------------------

test('a model that cannot load: the status fails, no notice, no new run until the next edit or tick', async () => {
  const run = await started({ files: notes(2), intervalMs: 60_000 });
  run.embedder.loadError = new Error('no memory');
  run.edit('N/00.md', 'Ein anderer Satz.');
  await run.advance();
  assert.equal(run.index.status().state, 'error');
  assert.equal(run.line('Index build failed', 'error').details[0].reason, 'events');
  const loads = run.embedder.loads;
  await run.advance(10_000);
  assert.equal(run.embedder.loads, loads);
  await run.advance(60_000);
  assert.equal(run.embedder.loads, loads + 1);
  assert.equal(run.statuses.some((status) => status.running?.notice), false);
});

test('a failing first build into an empty index: one notice flag, none later', async () => {
  const run = syncSetup({ files: notes(2), intervalMs: 60_000 });
  run.embedder.loadError = new Error('no memory');
  await run.sync.start();
  await settle();
  assert.equal(run.statuses.some((status) => status.running?.notice), true);
  run.statuses.length = 0;
  run.edit('N/00.md', 'Ein anderer Satz.');
  await run.advance();
  await run.advance(60_000);
  assert.ok(run.statuses.some((status) => status.state === 'indexing'));
  assert.equal(run.statuses.some((status) => status.running?.notice), false);
});

test('a reconcile on its own logs its start with its reason at info and no note path', async () => {
  const run = syncSetup({ files: notes(2) });
  await run.sync.start();
  await settle();
  assert.deepEqual(reasons(run), ['load']);
  assert.doesNotMatch(JSON.stringify(run.entries.filter((entry) => entry.level === 'info')), /N\/0/);
});

// --- removals in every state ------------------------------------------------------------------------

test('a note deleted while paused is removed, also after a restart', async () => {
  const device = disk();
  const run = await started({ files: notes(2), device });
  run.sync.pause();
  run.remove('N/00.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['N/01.md']);
  run.index.dispose();
  const again = syncSetup({ files: run.files, device });
  await again.index.load();
  assert.deepEqual(again.store.paths(), ['N/01.md']);
});

test('a move into an excluded folder with indexing off removes it', async () => {
  const run = await started({ files: { 'Notes/a.md': 'a' }, excludeRules: 'folder: Privat' });
  run.sync.setDeviceIndexing(false);
  run.rename('Notes/a.md', 'Privat/a.md');
  await run.advance();
  assert.deepEqual([run.store.paths(), run.keywords.paths()], [[], []]);
  assert.deepEqual(run.reader.reads, []);
});

// --- "Index on this device" (spec: "Indexing on this device can be switched off") ------------------

test('on a phone the default is off: nothing is embedded, notes and edits reach the keyword index', async () => {
  const run = syncSetup({ files: notes(2), mobileApp: true });
  await run.sync.start();
  await settle();
  assert.equal(run.sync.deviceIndexing(), false);
  assert.equal(run.index.status().deviceOff, true);
  assert.deepEqual(embeds(run), [['load', false]]);
  run.reader.reads.length = 0;
  run.edit('N/00.md', 'Ein anderer Satz.');
  await run.advance();
  assert.deepEqual([run.reader.reads, run.embedder.loads, run.store.paths()], [['N/00.md'], 0, []]);
  assert.equal(run.timers.pendingCount, 1);
});

test('on the desktop the default is on, and a stored value wins over the default', async () => {
  assert.equal(syncSetup().sync.deviceIndexing(), true);
  assert.equal(syncSetup({ toggle: fakeDevice(false) }).sync.deviceIndexing(), false);
  assert.equal(syncSetup({ toggle: fakeDevice(true), mobileApp: true }).sync.deviceIndexing(), true);
  const untouched = await started({ files: notes(1) });
  assert.equal(untouched.toggle.stored, null, 'only the user sets it');
});

test('off on the desktop: edits reach keywords only, the index kept, a build by hand works, still off after a restart', async () => {
  const run = await started({ files: notes(2) });
  run.sync.setDeviceIndexing(false);
  await settle();
  assert.equal(run.toggle.stored, false);
  assert.equal(run.index.status().deviceOff, true);
  assert.deepEqual(embeds(run), [['device-off', false]]);
  assert.equal(run.line('Index build started').level, 'info');
  assert.deepEqual(run.reader.reads, [], 'the keyword index is current');
  run.edit('N/00.md', 'Ein anderer Satz.');
  await run.advance();
  assert.deepEqual([run.reader.reads, run.embedder.batches], [['N/00.md'], []]);
  assert.equal(run.store.counts().notes, 2);
  await run.index.build();
  assert.equal(run.embedder.texts().length, 1);
  const again = run.makeSync();
  assert.equal(again.deviceIndexing(), false);
});

test('switched on a reconcile starts', async () => {
  const run = syncSetup({ files: notes(2), mobileApp: true });
  await run.sync.start();
  await settle();
  run.entries.length = 0;
  run.sync.setDeviceIndexing(true);
  await settle();
  assert.deepEqual(embeds(run), [['device-on', true]]);
  assert.equal(run.index.status().deviceOff, false);
  assert.equal(run.store.counts().notes, 2);
  assert.equal(run.timers.pendingCount, 1);
});

test('off stops a run on its own after its batch, not a build by hand', async () => {
  const run = syncSetup({ files: { 'a.md': sectioned(20), 'b.md': sectioned(20) } });
  run.embedder.hold = true;
  await run.sync.start();
  await settle();
  run.sync.setDeviceIndexing(false);
  run.embedder.hold = false;
  run.embedder.release();
  await settle();
  assert.equal(run.index.status().lastRun.by, 'device-off');
  assert.equal(run.embedder.batches.length, 1);

  const hand = syncSetup({ files: notes(2), toggle: fakeDevice(false) });
  await hand.sync.start();
  hand.embedder.hold = true;
  const build = hand.index.build();
  await settle();
  hand.sync.setDeviceIndexing(false);
  hand.embedder.hold = false;
  hand.embedder.release();
  assert.deepEqual(await build, { outcome: 'finished' });
});

// --- pause (spec: "Indexing can be paused until restart") ------------------------------------------

test('pause during a run stops it after the batch and keeps the completed notes', async () => {
  const run = syncSetup({ files: { 'a.md': sectioned(10), 'b.md': sectioned(10) } });
  run.embedder.hold = true;
  await run.sync.start();
  await settle();
  run.sync.pause();
  run.embedder.hold = false;
  run.embedder.release();
  await settle();
  assert.deepEqual(run.store.paths(), ['a.md']);
  assert.equal(run.index.status().lastRun.by, 'pause');
  assert.equal(run.index.status().paused, true);
  assert.equal(run.sync.isPaused(), true);
});

test('edits while paused are not read, and Resume reconciles them', async () => {
  const run = await started({ files: notes(2) });
  run.sync.pause();
  assert.equal(run.timers.pendingCount, 0);
  run.edit('N/00.md', 'Ein anderer Satz.');
  await run.advance();
  assert.deepEqual(run.reader.reads, []);
  run.sync.resume();
  await settle();
  assert.deepEqual(reasons(run), ['resume']);
  assert.deepEqual(run.reader.reads, ['N/00.md']);
  assert.equal(run.index.status().paused, false);
});

test('a restart is not paused, and a build by hand leaves the pause on', async () => {
  const run = await started({ files: notes(2) });
  run.sync.pause();
  await run.index.build();
  assert.equal(run.sync.isPaused(), true);
  assert.equal(run.index.status().paused, true);
  assert.equal(run.makeSync().isPaused(), false);
});

test('switching the device off ends a pause; pause does nothing while the device is off', async () => {
  const run = await started({ files: notes(1) });
  run.sync.pause();
  run.sync.setDeviceIndexing(false);
  assert.deepEqual([run.sync.isPaused(), run.index.status().paused, run.index.status().deviceOff], [false, false, true]);
  run.sync.pause();
  assert.equal(run.sync.isPaused(), false);
});

// --- logging and privacy ---------------------------------------------------------------------------

test('pause, resume and each switch are one info line each', async () => {
  const run = await started({ files: notes(1) });
  run.sync.pause();
  run.sync.resume();
  run.sync.setDeviceIndexing(false);
  run.sync.setDeviceIndexing(true);
  await settle();
  assert.deepEqual(
    run.entries.filter((e) => e.level === 'info' && /^Index(ing paused|ing resumed| on this device)$/.test(e.message)).map((e) => [e.message, ...e.details]),
    [['Indexing paused'], ['Indexing resumed'], ['Index on this device', { on: false }], ['Index on this device', { on: true }]],
  );
});

test('at debug no line holds an excluded path, note text or a property name', async () => {
  const run = await started({ files: { 'Notes/a.md': 'Geheimtext eins', 'b.md': 'b' }, excludeRules: 'folder: Privat' });
  run.entries.length = 0;
  run.create('Privat/neu.md', '---\ngehalt: 5\n---\nGeheimtext zwei');
  await run.advance();
  run.edit('Privat/neu.md', 'Geheimtext drei und mehr');
  await run.advance();
  run.rename('Privat/neu.md', 'Privat/anders.md');
  await run.advance();
  run.remove('Privat/anders.md');
  await run.advance();
  run.rename('Notes/a.md', 'Privat/a.md');
  await run.advance();
  run.edit('b.md', 'Ein anderer Satz.');
  await run.advance();
  assert.ok(run.entries.some((e) => e.message === 'Index sync'));
  assert.doesNotMatch(JSON.stringify(run.entries), /Privat|Geheimtext|gehalt|Notes\/a/);
});

// --- keyword-only runs (hybrid-search design D4, D5, D12) -------------------------------------------

test('a switch to on while a keyword reconcile runs queues a reconcile that embeds', async () => {
  const run = syncSetup({ files: notes(3), mobileApp: true });
  await run.sync.start();
  run.sync.setDeviceIndexing(true);
  await settle();
  assert.deepEqual(embeds(run), [['load', false], ['device-on', true]]);
  assert.equal(run.store.counts().notes, 3);
});

test('nothing is read while paused, and the status says a new note is not in the keyword index', async () => {
  const run = await started({ files: notes(1) });
  run.sync.pause();
  run.create('neu.md', 'neu');
  await run.advance();
  await run.advance(RECONCILE_INTERVAL_MS);
  assert.deepEqual(run.reader.reads, []);
  assert.equal(run.index.status().keywordNotIndexed, 1);
});

test('the end of a reconcile: debug when only keywords changed, info when the saved index did', async () => {
  const device = disk();
  const files = notes(3);
  const first = await started({ files: { ...files }, device });
  first.index.dispose();
  const run = syncSetup({ files, device });
  await run.sync.start();
  await settle();
  assert.equal(run.keywords.puts.length, 3);
  assert.equal(run.line('Index build finished').level, 'debug');
  run.drop('N/00.md');
  run.entries.length = 0;
  await run.advance(RECONCILE_INTERVAL_MS);
  assert.equal(run.line('Index build finished').level, 'info');
  run.put('N/01.md', 'Ein ganz anderer Satz.');
  run.entries.length = 0;
  await run.advance(RECONCILE_INTERVAL_MS);
  assert.equal(run.line('Index build finished').level, 'info');
  assert.doesNotMatch(JSON.stringify(run.entries.filter((e) => e.level !== 'debug')), /N\//);
});

// --- hurry (spec: "A note a caller settles skips the two-second wait"; index-settle design Q2) ---------

test('a due note is hurried: it is synced at once, not 2 s later', async () => {
  const run = await started({ files: { 'a.md': 'a', 'b.md': 'b' } });
  run.edit('a.md', 'Alpha neu');
  run.edit('b.md', 'Beta neu');
  run.sync.hurry(['a.md']);
  await run.advance(0);
  assert.deepEqual(run.reader.reads, ['a.md']);
  assert.equal(run.store.hasNote('a.md'), true);
  await run.advance(SYNC_DELAY_MS - 1);
  assert.deepEqual(run.reader.reads, ['a.md'], 'the note nobody settles still waits its 2 s');
  await run.advance(1);
  assert.deepEqual(run.reader.reads, ['a.md', 'b.md']);
});

test('a behind note with no event yet is queued and synced at once', async () => {
  const run = await started({ files: { 'a.md': 'a' } });
  run.put('a.md', 'Alpha neu'); // changed on disk, the event has not arrived
  run.sync.hurry(['a.md']);
  await run.advance(0);
  assert.deepEqual(run.reader.reads, ['a.md']);
  assert.equal(run.embedder.texts().at(-1).includes('Alpha neu'), true);
});

test('the vault event after a hurry does not push the note back to 2 s', async () => {
  const run = await started({ files: { 'a.md': 'a' } });
  run.put('a.md', 'Alpha neu');
  run.sync.hurry(['a.md']);
  run.events.changed('a.md'); // the caller's own write arrives right after settle
  await run.advance(0);
  assert.deepEqual(run.reader.reads, ['a.md']);
});

test('once taken, a note is waited for again after its next event', async () => {
  const run = await started({ files: { 'a.md': 'a' } });
  run.put('a.md', 'Alpha neu');
  run.sync.hurry(['a.md']);
  await run.advance(0);
  run.edit('a.md', 'Alpha noch neuer');
  await run.advance(SYNC_DELAY_MS - 1);
  assert.deepEqual(run.reader.reads, ['a.md']);
  await run.advance(1);
  assert.deepEqual(run.reader.reads, ['a.md', 'a.md']);
});

test('a hurried rename is applied as a rename', async () => {
  const run = await started({ files: { 'Lakehouse.md': sectioned(3) } });
  const texts = run.embedder.texts().length;
  run.rename('Lakehouse.md', 'Data Lakehouse.md');
  run.sync.hurry(['Data Lakehouse.md']);
  await run.advance(0);
  assert.deepEqual(run.store.paths(), ['Data Lakehouse.md']);
  assert.equal(run.embedder.texts().length - texts, 3);
});

test('nothing is hurried while paused, before the load or after dispose', async () => {
  const before = syncSetup({ files: { 'a.md': 'a' } });
  before.sync.hurry(['a.md']);
  assert.equal(before.timers.pendingCount, 0);

  const run = await started({ files: { 'a.md': 'a' } });
  run.sync.pause();
  run.put('a.md', 'Alpha neu');
  run.sync.hurry(['a.md']);
  await run.advance(0);
  assert.deepEqual(run.reader.reads, []);
  assert.equal(run.all('Index sync hurried').length, 0);

  const gone = await started({ files: { 'a.md': 'a' } });
  gone.sync.dispose();
  gone.put('a.md', 'Alpha neu');
  gone.sync.hurry(['a.md']);
  assert.equal(gone.timers.pendingCount, 0);
});

test('hurry logs one debug line with the count, none for nothing, and no path', async () => {
  const run = await started({ files: { 'a.md': 'a', 'b.md': 'b' } });
  run.sync.hurry([]);
  assert.equal(run.all('Index sync hurried').length, 0);
  run.put('a.md', 'Alpha neu');
  run.edit('b.md', 'Beta neu');
  run.sync.hurry(['a.md', 'b.md']);
  const lines = run.all('Index sync hurried');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'debug');
  assert.deepEqual(lines[0].details, [{ notes: 2 }]);
  assert.doesNotMatch(JSON.stringify(run.entries), /a\.md|b\.md/);
});

test('embeds() says whether a run would embed now', async () => {
  const run = await started({ files: { 'a.md': 'a' } });
  assert.equal(run.sync.embeds(), true);
  run.sync.pause();
  assert.equal(run.sync.embeds(), false);
  run.sync.resume();
  run.sync.setDeviceIndexing(false);
  assert.equal(run.sync.embeds(), false);
});
