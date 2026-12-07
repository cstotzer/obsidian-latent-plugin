// The "Index" group (vault-index: "The Index group holds the status and the build buttons";
// plugin-settings: button styles; section-index design D10), on a fake context.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingSetting } = require('./helpers/setting-stub.cjs');

const { vaultIndexGroup } = loadSource('ui/settings/vault-index-group.ts');
const { statusText } = loadSource('core/vault-index/status-message.ts');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const IDLE = { state: 'idle', counts: { notes: 0, sections: 0 }, notIndexed: null };
const run = (over) => ({
  outcome: 'cancelled',
  by: 'user',
  done: 42,
  total: 214,
  notes: 42,
  sections: 80,
  skipped: { pending: 0, noMetadata: 0, missing: 0 },
  failed: 0,
  cut: 0,
  ms: 1000,
  sectionsPerSecond: 80,
  ...over,
});

function fakeContext({ isDesktop = true, outcome = 'finished' } = {}) {
  const listeners = new Set();
  const calls = [];
  const notices = [];
  let status = IDLE;
  const context = {
    isDesktop,
    calls,
    notices,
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

test('the rows are Status, Build index and Cancel, the same on mobile, with no setting', () => {
  for (const isDesktop of [true, false]) {
    const context = fakeContext({ isDesktop });
    const items = vaultIndexGroup.definitions(context);
    assert.deepEqual(items.map((item) => item.name), ['Status', 'Build index', 'Cancel']);
    assert.deepEqual(visibleNames(items), ['Status', 'Build index']);
    context.set({ state: 'indexing' });
    assert.deepEqual(visibleNames(items), ['Status', 'Cancel']);
    assert.equal(items.some((item) => item.control), false);
  }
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
  const kept = { state: 'ready', counts: { notes: 42, sections: 80 }, notIndexed: 172, lastRun: run() };
  assert.match(statusText(kept), /^Cancelled after 42 of 214 notes\. In the index: 42 notes, 80 sections\./);
  const nothing = { ...IDLE, notIndexed: 214, lastRun: run({ done: 0, notes: 0, sections: 0 }) };
  assert.equal(statusText(nothing), 'Cancelled after 0 of 214 notes. 214 notes in scope are not indexed.');
  assert.equal(statusText({ ...IDLE, state: 'indexing' }), "Waiting for Obsidian's metadata.");
});
