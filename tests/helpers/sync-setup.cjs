// An IndexSync over a whole vault index (index-setup.cjs): fake vault events, a fake store of
// "Index on this device" and one fake clock for the timers. `edit`, `create`, `remove` and `rename` change the
// fake vault and send the event, as Obsidian does.
const { loadSource } = require('./load-source.cjs');
const { setup, settle } = require('./index-setup.cjs');
const { fakeVaultEvents } = require('./fake-vault-events.cjs');
const { noteContent } = require('./note-cache.cjs');

const { IndexSync, SYNC_DELAY_MS, RECONCILE_INTERVAL_MS } = loadSource('core/vault-index/index-sync.ts');

/** What the device keeps of "Index on this device". */
function fakeDevice(stored = null) {
  const device = { stored, get: () => device.stored, set: (on) => { device.stored = on; } };
  return device;
}

function syncSetup({ toggle = fakeDevice(), mobileApp = false, delayMs, intervalMs, ...options } = {}) {
  const run = setup(options);
  const events = fakeVaultEvents();
  // The same list as the vault index's lines, so the order of both can be asserted.
  const log = {};
  for (const level of ['error', 'warn', 'info', 'debug']) {
    log[level] = (message, ...details) => run.entries.push({ level, message, details });
  }
  const makeSync = () =>
    new IndexSync({
      vaultIndex: run.index,
      events,
      reader: run.reader,
      scope: run.scope,
      device: toggle,
      mobileApp,
      timers: run.timers,
      now: run.timers.now,
      log,
      delayMs,
      intervalMs,
    });
  const sync = makeSync();
  const advance = async (ms = SYNC_DELAY_MS) => {
    run.timers.advance(ms);
    await settle();
  };
  const note = (path) => run.vault.notes.find((candidate) => candidate.path === path);
  const put = (path, text) => {
    run.files[path] = text;
    const content = { path, ...noteContent(path, text) };
    if (note(path)) Object.assign(note(path), content);
    else run.vault.notes.push(content);
  };
  const drop = (path) => {
    delete run.files[path];
    run.vault.notes.splice(run.vault.notes.indexOf(note(path)), 1);
  };
  const ops = {
    edit(path, text) { put(path, text); events.changed(path); },
    create(path, text) { put(path, text); events.changed(path); },
    remove(path) { drop(path); events.deleted(path); },
    rename(from, to) {
      const text = run.files[from];
      const stamp = run.reader.stamps.get(from);
      drop(from);
      put(to, text);
      if (stamp) run.reader.stamps.set(to, stamp);
      events.renamed(from, to);
    },
  };
  /** Starts, waits for the load and the first reconcile, and forgets what they did. */
  const begin = async () => {
    await sync.start();
    await settle();
    await run.index.build();
    run.reader.reads.length = 0;
    run.embedder.batches.length = 0;
    run.entries.length = 0;
    run.statuses.length = 0;
  };
  return { ...run, ...ops, put, drop, events, toggle, sync, makeSync, advance, begin, note };
}

module.exports = { syncSetup, fakeDevice, settle, SYNC_DELAY_MS, RECONCILE_INTERVAL_MS };
