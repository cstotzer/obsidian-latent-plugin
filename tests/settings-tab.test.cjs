// Latent's settings tab (plugin-settings: group order, the read-only row, values read and saved
// through the store, platform rows) with the obsidian stub.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { storeWith, sections } = require('./helpers/settings-store.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const { LatentSettingTab } = loadSource('ui/settings/settings-tab.ts', { obsidian: obsidianStub });
const { diagnosticsGroup } = loadSource('ui/settings/diagnostics-group.ts', { obsidian: obsidianStub });
const { embeddingGroup } = loadSource('ui/settings/embedding-group.ts', { obsidian: obsidianStub });

function context(over = {}) {
  const notices = [];
  return {
    notices,
    isDesktop: true,
    notice: (message) => notices.push(message),
    diagnostics: { defaultLogPath: '/default.log', openLogFolder: async () => ({ kind: 'opened', folder: '/' }), copyLog: async () => ({ kind: 'copied', lines: 1 }) },
    ...over,
  };
}

function makeTab(data = {}, { groups = [diagnosticsGroup], ctx = context() } = {}) {
  const store = storeWith(data);
  const tab = new LatentSettingTab({}, {}, { groups, store, sections, context: ctx });
  return { tab, store, ctx };
}

const groupOf = (defs, id) => defs.find((item) => item.type === 'group' && item.id === id);

test('the tab returns the Diagnostics group under its heading, after the (hidden) issue row', () => {
  const { tab } = makeTab();
  const defs = tab.getSettingDefinitions();
  assert.equal(defs[0].id, 'settings-issue');
  assert.equal(defs[0].visible(), false, 'no store issue: the row is not shown');
  const group = groupOf(defs, 'diagnostics-logging');
  assert.equal(group.heading, 'Diagnostics');
  assert.deepEqual(group.items.filter((i) => i.visible !== false).map((i) => i.name), ['Log level', 'Log-file path', 'Open log folder']);
});

test('groups come in the fixed order, whatever order they were registered in', () => {
  const other = { info: { id: 'a-first', heading: 'First', order: 100 }, definitions: () => [] };
  const late = { info: { id: 'z-last', heading: 'Last', order: 2000 }, definitions: () => [] };
  const { tab } = makeTab({}, { groups: [late, diagnosticsGroup, other] });
  const ids = tab.getSettingDefinitions().filter((d) => d.type === 'group').map((d) => d.id);
  assert.deepEqual(ids, ['a-first', 'diagnostics-logging', 'z-last']);
});

test('on a phone the group shows Log level and Copy log only', () => {
  const { tab } = makeTab({}, { ctx: context({ isDesktop: false }) });
  const group = groupOf(tab.getSettingDefinitions(), 'diagnostics-logging');
  assert.deepEqual(group.items.filter((i) => i.visible !== false).map((i) => i.name), ['Log level', 'Copy log']);
});

test('the row for newer data says so, with both version numbers, and shows only then', () => {
  const { tab } = makeTab({ settingsVersion: 2, logLevel: 'debug' });
  const row = tab.getSettingDefinitions()[0];
  assert.equal(row.visible(), true);
  assert.match(row.name, /saved by a newer version of Latent \(version 2; this version reads up to 1\)\. Changes in this session will not be saved\./);
});

test('the row for unreadable data says so', async () => {
  const store = storeWith({});
  // A store that loaded unreadable data.
  const { SettingsStore } = loadSource('core/settings/store.ts');
  const broken = new SettingsStore({ load: async () => null, save: async () => {} }, sections, { error: new SyntaxError('Unexpected token') }, { log: { error() {}, warn() {}, info() {}, debug() {} } });
  const tab = new LatentSettingTab({}, {}, { groups: [diagnosticsGroup], store: broken, sections, context: context() });
  const row = tab.getSettingDefinitions()[0];
  assert.equal(row.visible(), true);
  assert.match(row.name, /settings could not be read \(Unexpected token\)\. Changes in this session will not be saved\./);
  assert.ok(store);
});

test('an issue found after loading re-renders the tab', async () => {
  const { tab, store } = makeTab({});
  assert.equal(tab.updates, 0);
  store.storage.data = { settingsVersion: 2 }; // sync replaced the file during the session
  await store.update('diagnostics', (d) => { d.logLevel = 'error'; });
  assert.equal(tab.updates, 1);
  assert.equal(tab.getSettingDefinitions()[0].visible(), true);
});

test('getControlValue reads the value from the section that owns the key; unknown keys give undefined', () => {
  const { tab } = makeTab({ logLevel: 'warn', logFilePath: '/var/x.log' });
  assert.equal(tab.getControlValue('logLevel'), 'warn');
  assert.equal(tab.getControlValue('logFilePath'), '/var/x.log');
  assert.equal(tab.getControlValue('nope'), undefined);
});

test('setControlValue saves through the store: the data holds the new value and listeners get the change', async () => {
  const { tab, store } = makeTab({ futureOption: 1 });
  const events = [];
  store.subscribe('diagnostics', (event) => events.push(event.changed));
  await tab.setControlValue('logLevel', 'debug');
  assert.equal(store.get('diagnostics').logLevel, 'debug');
  assert.equal(store.storage.data.logLevel, 'debug');
  assert.equal(store.storage.data.futureOption, 1);
  assert.equal(store.storage.data.settingsVersion, 1);
  assert.deepEqual(events, [['logLevel']]);
  assert.equal(tab.refreshes, 1, 'visible and disabled predicates are re-evaluated');
});

test('typing into the path saves after each change', async () => {
  const { tab, store } = makeTab({});
  await tab.setControlValue('logFilePath', '/t');
  await tab.setControlValue('logFilePath', '/tmp/a.log');
  assert.equal(store.storage.data.logFilePath, '/tmp/a.log');
  assert.equal(store.storage.writes, 2);
});

test('an invalid value is ignored: nothing changes, nothing is saved', async () => {
  const { tab, store } = makeTab({ logLevel: 'warn' });
  await tab.setControlValue('logLevel', 'verbose');
  await tab.setControlValue('logFilePath', 42);
  assert.equal(store.get('diagnostics').logLevel, 'warn');
  assert.equal(store.get('diagnostics').logFilePath, '');
  assert.equal(store.storage.writes, 0);
});

test('a key no section owns is ignored', async () => {
  const { tab, store } = makeTab({});
  await tab.setControlValue('unknownKey', 'x');
  assert.equal(store.storage.writes, 0);
});

test('a failed save shows a notice with the reason', async () => {
  const { tab, store, ctx } = makeTab({});
  store.storage.save = async () => { throw new Error('disk full'); };
  await tab.setControlValue('logLevel', 'error');
  assert.deepEqual(ctx.notices, ['Latent: could not save the settings: disk full']);
});

test('on newer data a change applies in memory, nothing is written, and typing does not re-render the tab', async () => {
  const { tab, store } = makeTab({ settingsVersion: 2 });
  await tab.setControlValue('logLevel', 'error');
  assert.equal(store.get('diagnostics').logLevel, 'error');
  assert.equal(store.storage.writes, 0);
  assert.equal(tab.updates, 0);
});

test('a phone keeps the stored desktop path when the level changes', async () => {
  const { tab, store } = makeTab({ logFilePath: '/Users/me/custom.log' }, { ctx: context({ isDesktop: false }) });
  await tab.setControlValue('logLevel', 'warn');
  assert.equal(store.storage.data.logFilePath, '/Users/me/custom.log');
});

// --- model-download: the "Embedding model" group, its place and its subscription ------------------

function embeddingContext() {
  const listeners = new Set();
  const model = {
    calls: [],
    state: () => ({ kind: 'missing', storedBytes: 0, totalBytes: 137_438_683 }),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    listeners,
    async refresh() { model.calls.push('refresh'); },
    async download() { return { outcome: 'ready', downloaded: [], ms: 0 }; },
    cancel() {},
    async remove() { return true; },
  };
  return { model, ctx: context({ embeddingModel: model, confirm: async () => true }) };
}

test('the endpoint keys are read and saved through the embedding section; an invalid type is ignored', async () => {
  const { tab, store } = makeTab({ huggingFaceEndpoint: 'https://a.example' });
  assert.equal(tab.getControlValue('huggingFaceEndpoint'), 'https://a.example');
  assert.equal(tab.getControlValue('runtimeEndpoint'), '');
  await tab.setControlValue('runtimeEndpoint', 'https://b.example');
  assert.equal(store.storage.data.runtimeEndpoint, 'https://b.example');
  assert.equal(store.storage.data.huggingFaceEndpoint, 'https://a.example');
  await tab.setControlValue('runtimeEndpoint', 42);
  assert.equal(store.storage.data.runtimeEndpoint, 'https://b.example');
});

test('the tab has two groups in order: "Embedding model" before "Diagnostics"', () => {
  const { ctx } = embeddingContext();
  const { tab } = makeTab({}, { groups: [diagnosticsGroup, embeddingGroup], ctx });
  const groups = tab.getSettingDefinitions().filter((d) => d.type === 'group');
  assert.deepEqual(groups.map((g) => [g.id, g.heading]), [['embedding-model', 'Embedding model'], ['diagnostics-logging', 'Diagnostics']]);
});

test('showing the tab (the first row renders) subscribes the group and reads the cache once; hide unsubscribes', () => {
  const { model, ctx } = embeddingContext();
  const { tab } = makeTab({}, { groups: [embeddingGroup, diagnosticsGroup], ctx });
  const renderStatus = () => groupOf(tab.getSettingDefinitions(), 'embedding-model').items[0].render({ setDesc() {} });
  assert.equal(model.listeners.size, 0, 'nothing is subscribed before the tab is shown');
  renderStatus();
  assert.equal(model.listeners.size, 1);
  assert.deepEqual(model.calls, ['refresh']);
  renderStatus();
  assert.equal(model.listeners.size, 1, 'rendering twice subscribes once');
  tab.hide();
  assert.equal(model.listeners.size, 0);
  renderStatus();
  assert.equal(model.listeners.size, 1, 'a new showing subscribes again');
});

test('a state event re-evaluates the rows (refreshDomState)', () => {
  const { model, ctx } = embeddingContext();
  const { tab } = makeTab({}, { groups: [embeddingGroup], ctx });
  groupOf(tab.getSettingDefinitions(), 'embedding-model').items[0].render({ setDesc() {} });
  const before = tab.refreshes;
  for (const listener of model.listeners) listener({ kind: 'ready', storedBytes: 1 });
  assert.equal(tab.refreshes, before + 1);
});

// --- index-scope --------------------------------------------------------------------------------

test('the five index scope keys are read and saved through the indexScope section; an invalid type is ignored', async () => {
  const { tab, store } = makeTab();
  assert.equal(tab.getControlValue('useObsidianExcludedFiles'), true);
  assert.deepEqual(tab.getControlValue('includeRules'), []);
  assert.deepEqual(tab.getControlValue('indexedProperties'), []);
  await tab.setControlValue('useObsidianExcludedFiles', false);
  assert.equal(store.get('indexScope').useObsidianExcludedFiles, false);
  assert.equal(store.storage.data.useObsidianExcludedFiles, false);
  await tab.setControlValue('useObsidianExcludedFiles', 'yes');
  assert.equal(store.get('indexScope').useObsidianExcludedFiles, false, 'a value of the wrong type is ignored');
  await tab.setControlValue('returnableProperties', ['Status', 'status', 'owner']);
  assert.deepEqual(store.get('indexScope').returnableProperties, ['Status', 'owner']);
  await tab.setControlValue('excludeRules', [{ kind: 'folder', value: 'Private' }]);
  assert.deepEqual(store.storage.data.excludeRules, [{ kind: 'folder', value: 'Private' }]);
  assert.equal(store.storage.data.settingsVersion, 1);
});

test('a group can ask the tab to read its definitions again through the view (search-scopes design Q4)', () => {
  let view = null;
  const group = { info: { id: 'rows', heading: 'Rows', order: 100 }, definitions: (_context, tabView) => { view = tabView; return []; } };
  const { tab } = makeTab({}, { groups: [group] });
  tab.getSettingDefinitions();
  assert.equal(tab.updates, 0);
  view.update();
  assert.equal(tab.updates, 1);
  view.update();
  assert.equal(tab.updates, 2);
});
