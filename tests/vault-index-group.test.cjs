// The "Index" group (vault-index: "The Index group holds the status and the build buttons";
// plugin-settings: button styles; section-index design D10), on a fake context.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingSetting } = require('./helpers/setting-stub.cjs');

const { vaultIndexGroup } = loadSource('ui/settings/vault-index-group.ts');
const { statusText } = loadSource('core/vault-index/status-message.ts');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const IDLE = { state: 'idle', counts: { notes: 0, sections: 0 }, notIndexed: null, bytes: 0, modelMissing: false, unsaved: false, paused: false, deviceOff: false };
const BY_HAND = { kind: 'reconcile', reason: 'user', notice: true };
const ON_ITS_OWN = { kind: 'reconcile', reason: 'interval', notice: false };
const run = (over) => ({
  outcome: 'cancelled',
  reason: 'user',
  by: 'user',
  done: 42,
  total: 214,
  notes: 42,
  sections: 80,
  unchanged: 0,
  reused: 0,
  skipped: { pending: 0, noMetadata: 0, missing: 0 },
  failed: 0,
  cut: 0,
  ms: 1000,
  sectionsPerSecond: 80,
  ...over,
});

function fakeContext({ isDesktop = true, outcome = 'finished', confirmed = true, deviceOn = isDesktop } = {}) {
  const asked = [];
  const askedFrom = [];
  const listeners = new Set();
  const calls = [];
  const notices = [];
  let status = { ...IDLE, deviceOff: !deviceOn };
  let on = deviceOn;
  const context = {
    isDesktop,
    calls,
    notices,
    asked,
    askedFrom,
    confirm: async (request, doc) => { asked.push(request); askedFrom.push(doc); return confirmed; },
    notice: (message) => notices.push(message),
    set(next) {
      status = { ...status, ...next };
      for (const listener of [...listeners]) listener(status);
    },
    listenerCount: () => listeners.size,
    index: {
      status: () => status,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
      build: async () => { calls.push('build'); return outcome === 'refused' ? { outcome, reason: 'model-missing' } : { outcome }; },
      cancel: () => calls.push('cancel'),
      deviceIndexing: () => on,
      setDeviceIndexing: (value) => { calls.push(`device ${value}`); on = value; context.set({ deviceOff: !value, paused: false }); },
      pause: () => { calls.push('pause'); context.set({ paused: true }); },
      resume: () => { calls.push('resume'); context.set({ paused: false }); },
      deleteIndex: async () => calls.push('delete'),
      refreshNotIndexed: () => {
        calls.push('refresh');
        status = { ...status, notIndexed: 214 };
      },
    },
  };
  return context;
}

const isVisible = (item) => (typeof item.visible === 'function' ? item.visible() : item.visible !== false);
const visibleNames = (items) => items.filter(isVisible).map((item) => item.name);
const render = (items, name) => {
  const setting = recordingSetting();
  items.find((item) => item.name === name).render(setting);
  return setting;
};

const ALL_ROWS = ['Index on this device', 'Status', 'Build index', 'Pause', 'Resume', 'Cancel', 'Delete index on this device'];

test('the rows are the toggle, Status, Build index, Pause or Resume, Cancel and Delete, with no stored setting', () => {
  for (const isDesktop of [true, false]) {
    const context = fakeContext({ isDesktop });
    const items = vaultIndexGroup.definitions(context);
    assert.deepEqual(items.map((item) => item.name), ALL_ROWS);
    assert.equal(items.some((item) => item.control), false);
  }
});

test('a phone shows the toggle off and no Pause', () => {
  const context = fakeContext({ isDesktop: false });
  const items = vaultIndexGroup.definitions(context);
  assert.deepEqual(visibleNames(items), ['Index on this device', 'Status', 'Build index', 'Delete index on this device']);
  const [toggle] = render(items, 'Index on this device').toggles;
  assert.equal(toggle.value, false);
});

test('the desktop shows Pause; a build by hand hides Build index and shows Cancel', () => {
  const context = fakeContext();
  const items = vaultIndexGroup.definitions(context);
  assert.deepEqual(visibleNames(items), ['Index on this device', 'Status', 'Build index', 'Pause', 'Delete index on this device']);
  context.set({ state: 'loading' });
  assert.ok(visibleNames(items).includes('Build index'));
  context.set({ state: 'indexing', running: BY_HAND });
  assert.deepEqual(visibleNames(items), ['Index on this device', 'Status', 'Pause', 'Cancel', 'Delete index on this device']);
});

test('during a run that started on its own Build index and Cancel are both shown', () => {
  const context = fakeContext();
  const items = vaultIndexGroup.definitions(context);
  context.set({ state: 'indexing', running: ON_ITS_OWN, progress: { done: 1, total: 3 } });
  assert.deepEqual(visibleNames(items), ['Index on this device', 'Status', 'Build index', 'Pause', 'Cancel', 'Delete index on this device']);
});

test('Pause swaps to Resume, the status line says so, and both have the default style', () => {
  const context = fakeContext();
  const items = vaultIndexGroup.definitions(context);
  const status = render(items, 'Status');
  vaultIndexGroup.onShow(context, () => {});
  const [pause] = render(items, 'Pause').buttons;
  const [resume] = render(items, 'Resume').buttons;
  assert.deepEqual([pause.text, pause.style, resume.text, resume.style], ['Pause', 'default', 'Resume', 'default']);
  pause.click();
  assert.ok(visibleNames(items).includes('Resume'));
  assert.ok(!visibleNames(items).includes('Pause'));
  assert.ok(status.desc.endsWith('Paused until Obsidian restarts.'));
  resume.click();
  assert.ok(visibleNames(items).includes('Pause'));
  assert.deepEqual(context.calls.filter((call) => call === 'pause' || call === 'resume'), ['pause', 'resume']);
});

test('the toggle switches indexing on this device, with its description; off hides Pause and Resume', () => {
  const context = fakeContext();
  const items = vaultIndexGroup.definitions(context);
  const item = items.find((candidate) => candidate.name === 'Index on this device');
  assert.equal(item.desc, 'Embeds new and changed notes on its own on this device. Off on phones by default. Keyword search follows the vault either way, and Build index works either way.');
  const [toggle] = render(items, 'Index on this device').toggles;
  assert.equal(toggle.value, true);
  toggle.flip();
  assert.deepEqual(context.calls, ['device false']);
  assert.ok(!visibleNames(items).includes('Pause'));
  assert.ok(!visibleNames(items).includes('Resume'));
});

test('the group has one call-to-action; Pause, Resume and Cancel have the default style', () => {
  const context = fakeContext();
  const items = vaultIndexGroup.definitions(context);
  const styles = Object.fromEntries(
    ['Build index', 'Pause', 'Resume', 'Cancel', 'Delete index on this device'].map((name) => [name, render(items, name).buttons[0].style]),
  );
  assert.deepEqual(styles, {
    'Build index': 'cta',
    Pause: 'default',
    Resume: 'default',
    Cancel: 'default',
    'Delete index on this device': 'destructive',
  });
});

test('Build index is the call-to-action, Cancel has the default style, and both act', async () => {
  const context = fakeContext();
  const items = vaultIndexGroup.definitions(context);
  const [build] = render(items, 'Build index').buttons;
  const [cancel] = render(items, 'Cancel').buttons;
  assert.deepEqual([build.text, build.style, cancel.text, cancel.style], ['Build index', 'cta', 'Cancel', 'default']);
  build.click();
  cancel.click();
  await settle();
  assert.deepEqual(context.calls, ['build', 'cancel']);
  assert.deepEqual(context.notices, []);
});

test('a refused build shows the notice that points to the Embedding model group', async () => {
  const context = fakeContext({ outcome: 'refused' });
  render(vaultIndexGroup.definitions(context), 'Build index').buttons[0].click();
  await settle();
  assert.deepEqual(context.notices, ['Download or import the embedding model in Latent\'s settings ("Embedding model") first.']);
});

test('the status line is counted on render, follows events while shown, and stops on hide', () => {
  const context = fakeContext();
  let shown = 0;
  let refreshed = 0;
  const setting = render(vaultIndexGroup.definitions(context, { shown: () => shown++ }), 'Status');
  assert.deepEqual(context.calls, ['refresh']);
  assert.equal(setting.desc, 'Not built yet. 214 notes in scope are not indexed.');
  assert.equal(shown, 1);
  const hide = vaultIndexGroup.onShow(context, () => refreshed++);
  context.set({ state: 'indexing', progress: { done: 42, total: 214 } });
  assert.equal(setting.desc, 'Building: 42 of 214 notes.');
  assert.equal(refreshed, 1);
  hide();
  assert.equal(context.listenerCount(), 0);
});

test('status texts: a cancelled first build, with and without stored notes, and the metadata wait', () => {
  const kept = { ...IDLE, state: 'ready', counts: { notes: 42, sections: 80 }, bytes: 80 * 1536, notIndexed: 172, lastRun: run() };
  assert.match(statusText(kept), /^Cancelled after 42 of 214 notes\. In the index: 42 notes, 80 sections, 123 KB in memory\./);
  const nothing = { ...IDLE, notIndexed: 214, lastRun: run({ done: 0, notes: 0, sections: 0 }) };
  assert.equal(statusText(nothing), 'Cancelled after 0 of 214 notes. 214 notes in scope are not indexed.');
  assert.equal(statusText({ ...IDLE, state: 'indexing' }), "Waiting for Obsidian's metadata.");
});

for (const confirmed of [true, false]) {
  test(`Delete has the warning style and asks first; ${confirmed ? 'confirmed it deletes' : 'not confirmed it changes nothing'}`, async () => {
    const context = fakeContext({ confirmed });
    const [button] = render(vaultIndexGroup.definitions(context), 'Delete index on this device').buttons;
    assert.deepEqual([button.text, button.style], ['Delete index on this device', 'destructive']);
    button.click();
    await settle();
    assert.deepEqual(context.asked, [{
      title: 'Delete the index on this device?',
      message: 'Removes the index from this device. Notes and the embedding model are not touched. Build again to make a new index.',
      confirmText: 'Delete',
    }]);
    assert.deepEqual(context.askedFrom, [{ name: 'settings window document' }], 'asked in the window of the button');
    assert.deepEqual(context.calls, confirmed ? ['delete'] : []);
  });
}
