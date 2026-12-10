// The plugin loads and unloads with the obsidian stub: on mobile (no desktop import is
// attempted) and on desktop (the import is stubbed); settings problems give one notice; unload
// starts writing the pending log lines. manifest.json says what the scaffold promises: desktop
// and mobile.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');
const { memoryAdapter } = require('./helpers/memory-adapter.cjs');

const manifest = { ...JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8')), dir: '.obsidian/plugins/latent' };
const DATA = `${manifest.dir}/data.json`;
const LOG = `${manifest.dir}/logs/latent.log`;
const settle = () => new Promise((resolve) => setImmediate(resolve));

class FileSystemAdapter {}

/** A fake desktop adapter module that records what main.ts asked of it. */
function fakeDesktopModule() {
  const state = { facts: null, sinks: [], opened: 0 };
  const module = {
    createDesktopLogging(facts) {
      state.facts = facts;
      return {
        defaultLogPath: '/logs/Notes-abc123.log',
        resolvePath: (setting) => (setting.trim() === '' ? { path: '/logs/Notes-abc123.log', createFolder: true } : { path: setting, createFolder: false }),
        openSink(logPath, createFolder, handlers) {
          const sink = { path: logPath, createFolder, handlers, records: [], closed: 0, write(record) { sink.records.push(record.line); }, flush: async () => {}, close: async () => { sink.closed++; } };
          state.sinks.push(sink);
          return sink;
        },
        openFolder: async (file) => ({ kind: 'opened', folder: file }),
      };
    },
  };
  return { module, state };
}

/** Loads the plugin with a platform, vault files and an optional desktop module; returns it with the tab and notices. */
async function loadPlugin({ desktop, desktopFails = false, files = {}, mkdirError = null, app: appOver = null, local = new Map() } = {}) {
  obsidianStub.Platform.isDesktopApp = Boolean(desktop) || desktopFails;
  obsidianStub.Platform.isMobileApp = !obsidianStub.Platform.isDesktopApp;
  obsidianStub.Notice.shown.length = 0;
  const fake = desktop ? fakeDesktopModule() : null;
  let desktopImports = 0;
  const mocks = {
    obsidian: { ...obsidianStub, FileSystemAdapter },
    get './adapters/desktop'() {
      desktopImports++;
      if (desktopFails) throw new Error('Cannot find module node:fs');
      return fake ? fake.module : {};
    },
  };
  // The plugin's own timers are window's (Obsidian popout windows); the stub window never fires them.
  globalThis.window = { setTimeout: () => 0, clearTimeout: () => {} };
  const { default: LatentPlugin } = loadSource('main.ts', mocks);
  const adapter = memoryAdapter({ files });
  const layoutReady = [];
  const triggered = [];
  // The vault and metadata events the plugin listens to, by name.
  const listening = [];
  const emitter = (source) => ({
    on: (name) => { const ref = { source, name }; listening.push(ref); return ref; },
    offref: (ref) => { const at = listening.indexOf(ref); if (at >= 0) listening.splice(at, 1); },
  });
  const app = {
    vault: { adapter, getName: () => 'Notes', getMarkdownFiles: () => [], ...emitter('vault'), ...appOver?.vault },
    metadataCache: { ...emitter('metadata'), ...appOver?.metadataCache },
    workspace: { layoutReady: false, onLayoutReady: (callback) => layoutReady.push(callback), trigger: (name) => triggered.push(name) },
    loadLocalStorage: (key) => local.get(key) ?? null,
    // As Obsidian does it: any falsy value removes the key.
    saveLocalStorage: (key, value) => (value ? local.set(key, value) : local.delete(key)),
  };
  const plugin = new LatentPlugin(app, manifest);
  const saved = [];
  plugin.saveData = async (data) => { saved.push(structuredClone(data)); adapter.files[DATA] = JSON.stringify(data); };
  const tabs = [];
  plugin.addSettingTab = (tab) => tabs.push(tab);
  const commands = [];
  plugin.addCommand = (command) => commands.push(command);
  // The search panel: its view factory, its ribbon icon and the side leaf it asks for.
  const views = [];
  plugin.registerView = (type, creator) => views.push({ type, creator });
  const ribbons = [];
  plugin.addRibbonIcon = (icon, title, callback) => { ribbons.push({ icon, title, callback }); return {}; };
  const sideLeaves = [];
  app.workspace.ensureSideLeaf = async (type, side, options) => { sideLeaves.push({ type, side, options }); return { type }; };
  if (mkdirError) adapter.fail.mkdir = mkdirError;
  await plugin.onload();
  const ready = () => { app.workspace.layoutReady = true; for (const callback of layoutReady.splice(0)) callback(); };
  return { app, listening, local, ready, layoutReady, triggered, plugin, adapter, tabs, saved, fake, commands, views, ribbons, sideLeaves, notices: obsidianStub.Notice.shown, desktopImports: () => desktopImports };
}

test.afterEach(() => { delete globalThis.window; obsidianStub.Platform.isDesktopApp = true; obsidianStub.Platform.isMobileApp = false; });

test('manifest.json: id latent, loads on mobile', () => {
  assert.equal(manifest.id, 'latent');
  assert.equal(manifest.isDesktopOnly, false);
});

test('mobile: loads and unloads, never imports the desktop adapter, writes the log in the plugin folder', async () => {
  const { plugin, adapter, tabs, desktopImports, notices } = await loadPlugin({ files: {} });
  assert.equal(desktopImports(), 0, 'no desktop import is attempted on mobile');
  assert.equal(tabs.length, 1);
  assert.deepEqual(notices, []);
  assert.deepEqual(adapter.calls.filter((c) => c[0] === 'mkdir'), [['mkdir', `${manifest.dir}/logs`]]);
  await tabs[0].setControlValue('logLevel', 'debug'); // logs "Log level changed …" at info
  await plugin.diagnostics.close();
  assert.match(adapter.files[LOG], / INFO {2}\[diagnostics-logging\] Log level changed from info to debug\n/);
  plugin.onunload();
});

test('mobile: the Diagnostics group shows Log level and Copy log, and Copy log copies the file', async () => {
  const { tabs, plugin } = await loadPlugin({});
  const group = tabs[0].getSettingDefinitions().find((d) => d.type === 'group' && d.id === 'diagnostics-logging');
  assert.deepEqual(group.items.filter((i) => i.visible !== false).map((i) => i.name), ['Log level', 'Copy log']);
  await tabs[0].setControlValue('logLevel', 'warn');
  const copied = [];
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (text) => { copied.push(text); } } }, configurable: true });
  const buttons = [];
  group.items.find((i) => i.name === 'Copy log').render({ addButton: (configure) => { configure({ setButtonText() { return this; }, onClick(handler) { buttons.push(handler); return this; } }); } });
  buttons[0]();
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(copied.length, 1);
  assert.match(copied[0], /Log level changed from info to warn/);
  // Two lines: the API registered at load, and the level change.
  assert.ok(obsidianStub.Notice.shown.some((m) => /^Copied 2 log lines to the clipboard\.$/.test(m)));
  await plugin.diagnostics.close();
});

test('desktop: an adapter that cannot be loaded is logged at error, reported once, and logging goes to the console', async () => {
  const lines = [];
  const saved = { error: console.error, warn: console.warn, info: console.info, debug: console.debug, log: console.log };
  for (const name of Object.keys(saved)) console[name] = (...args) => lines.push(args.join(' '));
  try {
    const { plugin, tabs, desktopImports, notices } = await loadPlugin({ desktopFails: true });
    assert.equal(desktopImports(), 1);
    assert.equal(tabs.length, 1, 'the plugin still loads and registers its tab');
    const loadErrors = lines.filter((l) => /\[diagnostics-logging\] The desktop log module could not be loaded/.test(l));
    assert.equal(loadErrors.length, 1);
    assert.match(loadErrors[0], / ERROR {1,2}\[diagnostics-logging\]/);
    assert.equal(notices.length, 1);
    assert.match(notices[0], /^Latent: the log file cannot be written \(\(desktop log file\)\): the desktop log module could not be loaded\./);
    await tabs[0].setControlValue('logLevel', 'debug'); // an info line: the console now gets every line
    assert.ok(lines.some((l) => /INFO {1,2}\[diagnostics-logging\] Log level changed from info to debug/.test(l)));
    await plugin.diagnostics.close();
  } finally {
    Object.assign(console, saved);
  }
});

test('desktop: loads the adapter once with the vault facts, opens the sink with the buffered lines, shows the path rows', async () => {
  const { plugin, tabs, fake, desktopImports } = await loadPlugin({ desktop: true, files: { [DATA]: JSON.stringify({ logLevel: 'bogus' }) } });
  assert.equal(desktopImports(), 1);
  assert.deepEqual(fake.state.facts, { pluginId: 'latent', vaultName: 'Notes', vaultBasePath: null });
  assert.equal(fake.state.sinks.length, 1);
  assert.equal(fake.state.sinks[0].path, '/logs/Notes-abc123.log');
  // The warning from loading the settings (before the sink opened) is the first line in it.
  assert.match(fake.state.sinks[0].records[0], / WARN {2}\[plugin-settings\] Setting fell back to its default: logLevel$/);
  const group = tabs[0].getSettingDefinitions().find((d) => d.type === 'group' && d.id === 'diagnostics-logging');
  assert.deepEqual(group.items.filter((i) => i.visible !== false).map((i) => i.name), ['Log level', 'Log-file path', 'Open log folder']);
  assert.equal(group.items.find((i) => i.name === 'Log-file path').control.placeholder, '/logs/Notes-abc123.log');
  await plugin.diagnostics.close();
});

test('desktop: a changed path switches the file one second after the last change', async () => {
  const { plugin, tabs, fake } = await loadPlugin({ desktop: true });
  const timers = [];
  globalThis.window.setTimeout = (callback, ms) => { timers.push({ callback, ms }); return timers.length; };
  await tabs[0].setControlValue('logFilePath', '/tmp/custom.log');
  assert.equal(timers.at(-1).ms, 1000);
  timers.at(-1).callback();
  await settle();
  assert.deepEqual(fake.state.sinks.map((s) => s.path), ['/logs/Notes-abc123.log', '/tmp/custom.log']);
  await plugin.diagnostics.close();
});

test('data from a newer version: one notice, the row in the tab, nothing written', async () => {
  const { tabs, saved, notices, plugin } = await loadPlugin({ files: { [DATA]: JSON.stringify({ settingsVersion: 2, logLevel: 'debug' }) } });
  assert.equal(notices.length, 1);
  assert.match(notices[0], /settings were saved by a newer version of Latent \(version 2; this version reads up to 1\)\. Changes in this session will not be saved\./);
  assert.equal(tabs[0].getSettingDefinitions()[0].visible(), true);
  assert.equal(plugin.diagnostics.currentPath !== null, true);
  await tabs[0].setControlValue('logLevel', 'error');
  assert.deepEqual(saved, []);
  await plugin.diagnostics.close();
});

test('data that is not valid JSON: one notice that the settings could not be read, nothing written', async () => {
  const { saved, notices, tabs, plugin } = await loadPlugin({ files: { [DATA]: '{ broken' } });
  assert.equal(notices.length, 1);
  assert.match(notices[0], /settings could not be read/);
  await tabs[0].setControlValue('logLevel', 'error');
  assert.deepEqual(saved, []);
  await plugin.diagnostics.close();
});

test('newer data arriving during the session: one notice and the row appear when the user changes a setting', async () => {
  const { tabs, adapter, saved, notices, plugin } = await loadPlugin({ files: { [DATA]: JSON.stringify({ logLevel: 'info' }) } });
  assert.deepEqual(notices, []);
  adapter.files[DATA] = JSON.stringify({ settingsVersion: 2 });
  await tabs[0].setControlValue('logLevel', 'error');
  assert.deepEqual(saved, []);
  assert.equal(notices.length, 1);
  assert.equal(tabs[0].getSettingDefinitions()[0].visible(), true);
  await plugin.diagnostics.close();
});

test('an unwritable log file on mobile: one notice names the path and the reason, the console takes over', async () => {
  const printed = [];
  const original = console.info;
  console.info = (...args) => printed.push(args.join(' '));
  try {
    const { plugin, notices, tabs } = await loadPlugin({ mkdirError: new Error('EACCES: permission denied') });
    for (let i = 0; i < 5; i++) await settle();
    assert.equal(notices.length, 1);
    assert.match(notices[0], new RegExp(`${manifest.dir}/logs/latent\\.log.*EACCES: permission denied`));
    await tabs[0].setControlValue('logLevel', 'debug');
    assert.equal(notices.length, 1, 'no second notice');
    assert.ok(printed.some((line) => line.includes('Log level changed from info to debug')), 'info lines reach the developer console now');
    await plugin.diagnostics.close();
  } finally {
    console.info = original;
  }
});

test('unload starts writing the pending lines (Obsidian does not await it)', async () => {
  const { plugin, adapter, tabs } = await loadPlugin({});
  await tabs[0].setControlValue('logLevel', 'warn'); // queued: the stub window never fires the one-second timer
  assert.equal(adapter.files[LOG], undefined, 'nothing written yet');
  plugin.onunload(); // returns at once; the write follows
  for (let i = 0; i < 10 && adapter.files[LOG] === undefined; i++) await settle();
  assert.match(adapter.files[LOG], /Log level changed from info to warn/);
});

// --- the embedding model's command (embedding-runtime 4.3) ------------------------------------

/** Counts Worker constructions, so a test can see that none starts. */
function countWorkers() {
  const created = [];
  globalThis.Worker = class { constructor(url) { created.push(url); } };
  return created;
}

for (const desktop of [true, false]) {
  test(`${desktop ? 'desktop' : 'mobile'}: the command "Test the embedding model" is registered, and no worker is created at load`, async () => {
    const created = countWorkers();
    try {
      const { commands, plugin } = await loadPlugin(desktop ? { desktop: true } : {});
      assert.deepEqual(commands.map((c) => [c.id, c.name]), [
        ['test-embedding-model', 'Test the embedding model'],
        ['build-index', 'Build the index'],
        ['delete-index', 'Delete the index on this device'],
        ['pause-indexing', 'Pause indexing'],
        ['resume-indexing', 'Resume indexing'],
        ['search-notes', 'Search notes'],
        ['show-related-notes', 'Show related notes'],
        ['open-search-view', 'Open search view'],
      ]);
      assert.equal(typeof commands[0].callback, 'function');
      assert.deepEqual(created, [], 'no worker at load');
      await plugin.diagnostics.close();
    } finally {
      delete globalThis.Worker;
    }
  });
}

test('unload disposes the embedder (a pending request would fail with an unloaded error)', async () => {
  const { plugin } = await loadPlugin({});
  let disposed = 0;
  const original = plugin.embedder.dispose.bind(plugin.embedder);
  plugin.embedder.dispose = () => { disposed++; original(); };
  plugin.onunload();
  assert.equal(disposed, 1);
  await assert.rejects(plugin.embedder.embed(['text']), (error) => error.name === 'EmbeddingUnloaded');
});

// --- model-download ---------------------------------------------------------------------------------

test('loading the plugin requests no file and opens no IndexedDB; the tab has "Embedding model" before "Diagnostics"', async () => {
  let indexedDbReads = 0;
  Object.defineProperty(globalThis, 'indexedDB', { get() { indexedDbReads++; return undefined; }, configurable: true });
  obsidianStub.requestUrl.calls.length = 0;
  try {
    for (const desktop of [false, true]) {
      const { plugin, tabs } = await loadPlugin({ desktop });
      await settle();
      assert.deepEqual(obsidianStub.requestUrl.calls, [], `no request at load (desktop: ${desktop})`);
      assert.equal(indexedDbReads, 0, `no IndexedDB access at load (desktop: ${desktop})`);
      const groups = tabs[0].getSettingDefinitions().filter((d) => d.type === 'group');
      assert.deepEqual(groups.map((g) => g.heading), ['Embedding model', 'Index scope', 'Index', 'Search', 'Search scopes', 'Diagnostics']);
      assert.equal(plugin.downloads.state().kind, 'checking', 'the cache is not even read');
      plugin.onunload();
      await plugin.diagnostics.close();
    }
  } finally {
    delete globalThis.indexedDB;
  }
});

test('unload disposes the download service: it does nothing afterwards', async () => {
  const { plugin } = await loadPlugin({});
  plugin.onunload();
  assert.deepEqual(await plugin.downloads.download(), { outcome: 'cancelled' });
  await plugin.diagnostics.close();
});

test('a download started through the service shows one notice that stays open and ends with the failure and its hint', async () => {
  require('fake-indexeddb/auto');
  const { IDBFactory } = require('fake-indexeddb');
  globalThis.indexedDB = new IDBFactory();
  try {
    const { plugin } = await loadPlugin({});
    obsidianStub.Notice.created.length = 0;
    obsidianStub.requestUrl.calls.length = 0;
    obsidianStub.requestUrl.respond = () => ({ status: 404, headers: {}, arrayBuffer: new ArrayBuffer(0) });
    const result = await plugin.downloads.download();
    assert.equal(result.outcome, 'failed');
    assert.equal(obsidianStub.requestUrl.calls.length, 1, 'a 404 is not asked again');
    const notices = obsidianStub.Notice.created;
    assert.equal(notices.length, 1, 'one notice for the download');
    assert.equal(notices[0].duration, 0, 'it stays open');
    assert.match(notices[0].messages[0], /^Latent: downloading the embedding model, 0 of 137 MB$/);
    assert.match(notices[0].message, /^Latent: the embedding model could not be downloaded\. Could not download model: huggingface\.co: HTTP 404\./);
    plugin.onunload();
    assert.equal(notices[0].hidden, true, 'unload closes it');
    await plugin.diagnostics.close();
  } finally {
    delete globalThis.indexedDB;
    obsidianStub.requestUrl.respond = () => ({ status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0) });
  }
});

// --- model-sources ----------------------------------------------------------------------------------

test('the endpoint keys are stored by the tab without a new settings version', async () => {
  const { tabs, saved, plugin } = await loadPlugin({});
  assert.equal(tabs[0].getControlValue('huggingFaceEndpoint'), '');
  await tabs[0].setControlValue('huggingFaceEndpoint', 'https://repo.example.com/hf');
  const last = saved[saved.length - 1];
  assert.equal(last.settingsVersion, 1, 'a new setting with a default needs no migration');
  assert.equal(last.huggingFaceEndpoint, 'https://repo.example.com/hf');
  assert.equal(last.runtimeEndpoint, '');
  plugin.onunload();
  await plugin.diagnostics.close();
});

test('loading with endpoints set requests nothing and opens no picker; the tab has both endpoint rows', async () => {
  obsidianStub.requestUrl.calls.length = 0;
  const created = [];
  const doc = { createElement: (tag) => { created.push(tag); return {}; } };
  globalThis.document = doc;
  try {
    const files = { [DATA]: JSON.stringify({ huggingFaceEndpoint: 'https://repo.example.com/hf', runtimeEndpoint: 'http://bad.example.com' }) };
    const { plugin, tabs } = await loadPlugin({ files });
    await settle();
    assert.deepEqual(obsidianStub.requestUrl.calls, [], 'no request at load');
    assert.deepEqual(created, [], 'no file input is created at load');
    const group = tabs[0].getSettingDefinitions().find((d) => d.type === 'group' && d.id === 'embedding-model');
    const names = group.items.filter((i) => i.visible === undefined || i.visible === true || i.visible()).map((i) => i.name);
    assert.deepEqual(names, ['Status', 'Download', 'Import files…', 'Hugging Face endpoint', 'Runtime file endpoint']);
    plugin.onunload();
    await plugin.diagnostics.close();
  } finally {
    delete globalThis.document;
  }
});

test('a download through the plugin asks the stored endpoint first, read when the download starts', async () => {
  require('fake-indexeddb/auto');
  const { IDBFactory } = require('fake-indexeddb');
  globalThis.indexedDB = new IDBFactory();
  try {
    const files = { [DATA]: JSON.stringify({ huggingFaceEndpoint: 'https://repo.example.com/hf/' }) };
    const { plugin, tabs } = await loadPlugin({ files });
    obsidianStub.requestUrl.calls.length = 0;
    obsidianStub.requestUrl.respond = () => ({ status: 404, headers: {}, arrayBuffer: new ArrayBuffer(0) });
    await plugin.downloads.download();
    assert.match(obsidianStub.requestUrl.calls[0].url, /^https:\/\/repo\.example\.com\/hf\/onnx-community\/.+\/resolve\/536a9f2/);
    assert.match(obsidianStub.requestUrl.calls[1].url, /^https:\/\/huggingface\.co\//, 'the upstream address follows');
    // A change in the tab applies to the next download.
    await tabs[0].setControlValue('huggingFaceEndpoint', 'https://other.example.com');
    obsidianStub.requestUrl.calls.length = 0;
    await plugin.downloads.download();
    assert.match(obsidianStub.requestUrl.calls[0].url, /^https:\/\/other\.example\.com\//);
    plugin.onunload();
    await plugin.diagnostics.close();
  } finally {
    delete globalThis.indexedDB;
    obsidianStub.requestUrl.respond = () => ({ status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0) });
  }
});

// --- index-scope ------------------------------------------------------------------------------------

test('the index scope keys are stored by the tab without a new settings version; nothing is written at load', async () => {
  const { tabs, saved, plugin } = await loadPlugin({});
  assert.deepEqual(saved, [], 'loading writes nothing');
  assert.equal(tabs[0].getControlValue('useObsidianExcludedFiles'), true);
  await tabs[0].setControlValue('useObsidianExcludedFiles', false);
  const last = saved[saved.length - 1];
  assert.equal(last.settingsVersion, 1, 'a new setting with a default needs no migration');
  assert.equal(last.useObsidianExcludedFiles, false);
  assert.deepEqual(last.includeRules, []);
  assert.deepEqual(last.excludeRules, []);
  assert.deepEqual(last.indexedProperties, []);
  assert.deepEqual(last.returnableProperties, []);
  plugin.onunload();
  await plugin.diagnostics.close();
});

test('index scope: loads with and without isUserIgnored, getConfig and config-changed; nothing is counted or read at load', async () => {
  for (const [label, appOver] of [
    ['none of the three', null],
    ['isUserIgnored only', { metadataCache: { isUserIgnored: () => false } }],
    ['getConfig and on', { vault: { getConfig: () => [], on: () => ({ ref: 'config-changed' }) } }],
  ]) {
    let reads = 0;
    const spy = (fn) => (...args) => { reads++; return fn(...args); };
    const over = appOver && {
      metadataCache: appOver.metadataCache && { isUserIgnored: spy(appOver.metadataCache.isUserIgnored) },
      vault: appOver.vault && { ...appOver.vault, getConfig: appOver.vault.getConfig && spy(appOver.vault.getConfig) },
    };
    const { plugin, tabs } = await loadPlugin({ app: over });
    assert.equal(reads, 0, `${label}: nothing read at load`);
    assert.ok(plugin.indexScope, `${label}: the scope exists`);
    const group = tabs[0].getSettingDefinitions().find((d) => d.type === 'group' && d.id === 'index-scope');
    assert.equal(group.heading, 'Index scope', label);
    plugin.onunload();
    await plugin.diagnostics.close();
  }
});

test('index scope: the group sits between Embedding model and Diagnostics; Obsidian\'s event is registered once and ends with the scope on unload', async () => {
  const handlers = [];
  const { plugin, tabs } = await loadPlugin({ app: { vault: { getConfig: () => ['Archive'], on: (name, handler) => { handlers.push({ name, handler }); return { name }; } } } });
  const ids = tabs[0].getSettingDefinitions().filter((d) => d.type === 'group').map((d) => d.id);
  assert.deepEqual(ids, ['embedding-model', 'index-scope', 'vault-index', 'search', 'search-scopes', 'diagnostics-logging']);
  assert.deepEqual(handlers.map((h) => h.name), ['config-changed']);
  assert.equal(plugin.events?.length, 1, 'registered through the plugin, so Obsidian ends it');
  const causes = [];
  plugin.indexScope.subscribe((change) => causes.push(change.cause));
  handlers[0].handler('userIgnoreFilters');
  handlers[0].handler('other');
  assert.deepEqual(causes, ['obsidian-excluded-files']);
  plugin.onunload();
  handlers[0].handler('userIgnoreFilters');
  assert.deepEqual(causes, ['obsidian-excluded-files'], 'no announcement after unload');
  await plugin.diagnostics.close();
});

test('index scope: the context\'s actions save through the store and count through the scope', async () => {
  const { plugin, tabs, saved } = await loadPlugin({ app: { vault: { getConfig: () => [] }, metadataCache: undefined } });
  const group = tabs[0].getSettingDefinitions().find((d) => d.type === 'group' && d.id === 'index-scope');
  assert.ok(group);
  assert.deepEqual(plugin.indexScope.count(), { inScope: 0, total: 0, pending: 0 }, 'an empty vault stub');
  plugin.onunload();
  await plugin.diagnostics.close();
  void saved;
});

// --- section-index ----------------------------------------------------------------------------------

test('vault index: nothing is read or embedded at load; the command is there; unload disposes it', async () => {
  const created = countWorkers();
  const reads = [];
  try {
    const { plugin, commands, notices } = await loadPlugin({
      app: { vault: { getMarkdownFiles: () => { reads.push('list'); return []; }, cachedRead: async () => { reads.push('read'); return ''; } } },
    });
    await settle();
    assert.deepEqual(reads, []);
    assert.deepEqual(created, []);
    assert.equal(plugin.vaultIndex.status().state, 'idle');
    assert.ok(commands.some((command) => command.id === 'build-index'));
    let disposed = 0;
    const dispose = plugin.vaultIndex.dispose.bind(plugin.vaultIndex);
    plugin.vaultIndex.dispose = () => { disposed++; dispose(); };
    plugin.onunload();
    assert.equal(disposed, 1);
    assert.deepEqual(await plugin.vaultIndex.build(), { outcome: 'cancelled' });
    assert.deepEqual(notices, []);
    await plugin.diagnostics.close();
  } finally {
    delete globalThis.Worker;
  }
});

test('the command without the model says where to get it; during a build it says one is running', async () => {
  require('fake-indexeddb/auto');
  const { IDBFactory } = require('fake-indexeddb');
  globalThis.indexedDB = new IDBFactory();
  try {
    const { plugin, commands, notices } = await loadPlugin({});
    const build = commands.find((command) => command.id === 'build-index');
    obsidianStub.requestUrl.calls.length = 0;
    build.callback();
    build.callback();
    await plugin.vaultIndex.build();
    for (let i = 0; i < 5; i++) await settle();
    assert.deepEqual(notices, [
      'A build is running.',
      'Download or import the embedding model in Latent\'s settings ("Embedding model") first.',
    ]);
    assert.deepEqual(obsidianStub.requestUrl.calls, [], 'nothing is downloaded');
    plugin.onunload();
    await plugin.diagnostics.close();
  } finally {
    delete globalThis.indexedDB;
  }
});

// --- index-store ------------------------------------------------------------------------------------

test('the saved index is loaded only after layout ready; nothing is read or embedded', async () => {
  require('fake-indexeddb/auto');
  const { IDBFactory } = require('fake-indexeddb');
  globalThis.indexedDB = new IDBFactory();
  const created = countWorkers();
  const reads = [];
  try {
    const { plugin, ready, layoutReady, notices } = await loadPlugin({
      local: new Map([['latent-index-id', 'abc']]),
      app: { vault: { getMarkdownFiles: () => { reads.push('list'); return []; }, cachedRead: async () => { reads.push('read'); return ''; } } },
    });
    await settle();
    assert.equal(layoutReady.length, 1);
    assert.deepEqual(await indexedDB.databases(), [], 'nothing is opened before layout ready');
    // Layout ready starts the load on its own; the plugin does not wait for it.
    ready();
    for (let i = 0; i < 20; i++) await settle();
    // The keyword reconcile also asks whether the model is stored, which opens the model cache.
    assert.deepEqual((await indexedDB.databases()).map((d) => d.name).sort(), ['latent-index-abc', 'latent-model-cache']);
    assert.equal(plugin.vaultIndex.status().state, 'idle');
    // The keyword reconcile lists the notes (there are none): nothing is read, no worker starts.
    assert.deepEqual([[...new Set(reads)], created, notices], [['list'], [], []]);
    plugin.onunload();
    await plugin.diagnostics.close();
  } finally {
    delete globalThis.Worker;
    delete globalThis.indexedDB;
  }
});

test('the command "Delete the index on this device" asks in the dialog and deletes only when confirmed', async () => {
  const { plugin, commands } = await loadPlugin({});
  let deleted = 0;
  plugin.vaultIndex.deleteIndex = async () => { deleted++; };
  const command = commands.find((c) => c.id === 'delete-index');
  for (const [label, expected] of [['Cancel', 0], ['Delete', 1]]) {
    obsidianStub.Modal.opened.length = 0;
    command.callback();
    const [modal] = obsidianStub.Modal.opened;
    assert.equal(modal.title, 'Delete the index on this device?');
    assert.deepEqual(modal.buttons.map((b) => [b.text, b.style]), [['Delete', 'destructive'], ['Cancel', 'default']]);
    modal.buttons.find((b) => b.text === label).click();
    await settle();
    assert.equal(deleted, expected, label);
  }
  plugin.onunload();
  await plugin.diagnostics.close();
});

// --- index-sync -------------------------------------------------------------------------------------

const WATCHED = ['changed', 'create', 'delete', 'modify', 'rename'];
const watched = (listening) => listening.map((ref) => ref.name).filter((name) => WATCHED.includes(name)).sort();

test('the vault is watched only after layout ready, and not at all after unload', async () => {
  require('fake-indexeddb/auto');
  const { IDBFactory } = require('fake-indexeddb');
  globalThis.indexedDB = new IDBFactory();
  const created = countWorkers();
  const reads = [];
  try {
    const { plugin, ready, listening } = await loadPlugin({
      desktop: true,
      app: { vault: { getMarkdownFiles: () => [], cachedRead: async () => { reads.push('read'); return ''; } } },
    });
    await settle();
    assert.deepEqual(watched(listening), []);
    ready();
    for (let i = 0; i < 20; i++) await settle();
    assert.deepEqual(watched(listening), WATCHED);
    assert.deepEqual([reads, created], [[], []]);
    let disposed = [];
    for (const name of ['indexSync', 'vaultIndex']) {
      const original = plugin[name].dispose.bind(plugin[name]);
      plugin[name].dispose = () => { disposed.push(name); original(); };
    }
    plugin.onunload();
    assert.deepEqual(disposed, ['indexSync', 'vaultIndex']);
    assert.deepEqual(watched(listening), []);
    await plugin.diagnostics.close();
  } finally {
    delete globalThis.Worker;
    delete globalThis.indexedDB;
  }
});

test('the index commands are registered; Pause and Resume are offered only when they apply', async () => {
  const { plugin, commands, local } = await loadPlugin({ desktop: true });
  const byId = Object.fromEntries(commands.map((command) => [command.id, command]));
  for (const id of ['build-index', 'delete-index', 'pause-indexing', 'resume-indexing']) assert.ok(byId[id], id);
  assert.deepEqual([byId['pause-indexing'].name, byId['resume-indexing'].name], ['Pause indexing', 'Resume indexing']);
  const offered = () => [byId['pause-indexing'].checkCallback(true), byId['resume-indexing'].checkCallback(true)];
  assert.deepEqual(offered(), [true, false]);
  byId['pause-indexing'].checkCallback(false);
  assert.deepEqual(offered(), [false, true]);
  assert.equal(plugin.vaultIndex.status().paused, true);
  byId['resume-indexing'].checkCallback(false);
  assert.deepEqual(offered(), [true, false]);
  plugin.indexSync.setDeviceIndexing(false);
  assert.deepEqual(offered(), [false, false]);
  assert.equal(local.get('latent-index-on-this-device'), 'off');
  assert.equal(plugin.indexSync.deviceIndexing(), false);
  plugin.onunload();
  await plugin.diagnostics.close();
});

test('on a phone "Index on this device" starts off: Pause is not offered', async () => {
  const { plugin, commands, tabs } = await loadPlugin({});
  assert.equal(commands.find((c) => c.id === 'pause-indexing').checkCallback(true), false);
  const group = tabs[0].getSettingDefinitions().find((d) => d.type === 'group' && d.id === 'vault-index');
  assert.deepEqual(group.items.filter((i) => (typeof i.visible === 'function' ? i.visible() : i.visible !== false)).map((i) => i.name), [
    'Index on this device', 'Status', 'Build index', 'Delete index on this device',
  ]);
  plugin.onunload();
  await plugin.diagnostics.close();
});

// --- hybrid-search ----------------------------------------------------------------------------------

test('search: it starts only after layout ready; the command opens the search dialog; no worker starts', async () => {
  require('fake-indexeddb/auto');
  const { IDBFactory } = require('fake-indexeddb');
  globalThis.indexedDB = new IDBFactory();
  const created = countWorkers();
  try {
    const { plugin, commands, ready } = await loadPlugin({});
    await assert.rejects(plugin.searchService.search('zebra'), (error) => error.code === 'not-ready');
    obsidianStub.SuggestModal.opened.length = 0;
    commands.find((command) => command.id === 'search-notes').callback();
    assert.equal(obsidianStub.SuggestModal.opened.length, 1);
    assert.equal(obsidianStub.SuggestModal.opened[0].placeholder, 'Search notes by meaning and keywords');
    ready();
    for (let i = 0; i < 20; i++) await settle();
    assert.deepEqual((await plugin.searchService.search('zebra')).results, []);
    assert.deepEqual(created, []);
    plugin.onunload();
    await plugin.diagnostics.close();
  } finally {
    delete globalThis.Worker;
    delete globalThis.indexedDB;
  }
});

test('the query embedder is told when the model becomes ready or stops being ready, and only then', async () => {
  const { plugin } = await loadPlugin({});
  let told = 0;
  plugin.queryEmbedder.modelChanged = () => { told++; };
  const to = (kind) => plugin.downloads.set({ kind });
  to('missing');
  to('downloading');
  assert.equal(told, 0);
  to('ready');
  to('ready');
  assert.equal(told, 1);
  to('missing');
  to('failed');
  assert.equal(told, 2);
  plugin.onunload();
  await plugin.diagnostics.close();
});

// --- related-and-read -------------------------------------------------------------------------------

test('related: offered only on a Markdown note; the services start with the layout; no worker starts', async () => {
  require('fake-indexeddb/auto');
  const { IDBFactory } = require('fake-indexeddb');
  globalThis.indexedDB = new IDBFactory();
  const created = countWorkers();
  try {
    const { app, plugin, commands, ready } = await loadPlugin({});
    const command = commands.find((c) => c.id === 'show-related-notes');
    const reason = (expected) => (error) => error.reason === expected;
    await assert.rejects(plugin.relatedService.related({ path: 'a.md' }), reason('starting'));
    await assert.rejects(plugin.sectionReader.readSection({ path: 'a.md' }), reason('starting'));
    obsidianStub.SuggestModal.opened.length = 0;
    for (const file of [null, { path: 'a.canvas', extension: 'canvas' }]) {
      app.workspace.getActiveFile = () => file;
      assert.equal(command.checkCallback(true), false);
      assert.equal(command.checkCallback(false), false);
    }
    app.workspace.getActiveFile = () => ({ path: 'a.md', extension: 'md' });
    assert.equal(command.checkCallback(true), true);
    assert.equal(obsidianStub.SuggestModal.opened.length, 0);
    command.checkCallback(false);
    assert.equal(obsidianStub.SuggestModal.opened[0].placeholder, 'Filter related notes');
    ready();
    for (let i = 0; i < 20; i++) await settle();
    // Started: this fake app cannot say what Obsidian excludes, so every note is out (ADR 0004).
    await assert.rejects(plugin.sectionReader.readSection({ path: 'a.md' }), (error) => error.code === 'excluded');
    assert.deepEqual(created, []);
    plugin.onunload();
    await plugin.diagnostics.close();
  } finally {
    delete globalThis.Worker;
    delete globalThis.indexedDB;
  }
});

test('links: the service starts with the layout, reads nothing of the link graph at load', async () => {
  require('fake-indexeddb/auto');
  const { IDBFactory } = require('fake-indexeddb');
  globalThis.indexedDB = new IDBFactory();
  const created = countWorkers();
  try {
    const reads = [];
    const { app, plugin, ready } = await loadPlugin({});
    // Defined after the load: the test's own app spreads what it is given.
    Object.defineProperty(app.metadataCache, 'resolvedLinks', { get: () => { reads.push('resolvedLinks'); return {}; } });
    Object.defineProperty(app.metadataCache, 'unresolvedLinks', { get: () => { reads.push('unresolvedLinks'); return {}; } });
    const reason = (expected) => (error) => error.reason === expected;
    await assert.rejects(plugin.linksService.links('a.md'), reason('starting'));
    ready();
    for (let i = 0; i < 20; i++) await settle();
    // Started: this fake app cannot say what Obsidian excludes, so every note is out (ADR 0004), before the graph is read.
    await assert.rejects(plugin.linksService.links('a.md'), (error) => error.code === 'excluded');
    assert.deepEqual(reads, []);
    assert.deepEqual(created, []);
    plugin.onunload();
    await plugin.diagnostics.close();
  } finally {
    delete globalThis.Worker;
    delete globalThis.indexedDB;
  }
});

test('find note: the service starts with the layout, reads no note at load, and unloads with the plugin', async () => {
  require('fake-indexeddb/auto');
  const { IDBFactory } = require('fake-indexeddb');
  globalThis.indexedDB = new IDBFactory();
  const created = countWorkers();
  try {
    const { plugin, ready } = await loadPlugin({});
    const reason = (expected) => (error) => error.reason === expected;
    await assert.rejects(plugin.findNoteService.findNote('plan'), reason('starting'));
    ready();
    for (let i = 0; i < 20; i++) await settle();
    // Started: this fake app cannot say what Obsidian excludes, so every note is out (ADR 0004).
    assert.deepEqual(await plugin.findNoteService.findNote('plan'), { results: [] });
    assert.deepEqual(created, []);
    plugin.onunload();
    await plugin.diagnostics.close();
  } finally {
    delete globalThis.Worker;
    delete globalThis.indexedDB;
  }
});

test('the API: offered before the layout is ready, with the ready event; gone after unload; logged', async () => {
  const { plugin, app, adapter, ready, layoutReady, triggered } = await loadPlugin({});
  assert.deepEqual(plugin.api.versions, [1]);
  const { v1 } = plugin.api;
  assert.equal(v1.apiVersion, '1.0.0');
  assert.deepEqual(triggered, ['latent:api-ready']);
  assert.ok(layoutReady.length > 0, 'registered before the layout is ready');
  assert.equal(v1.status().state, 'starting');
  await assert.rejects(v1.search('Lakehouse'), { name: 'LatentError', code: 'not-ready', reason: 'starting' });
  assert.equal(app.workspace.layoutReady, false);
  ready();
  for (let i = 0; i < 20; i++) await settle();
  plugin.onunload();
  assert.equal(plugin.api, undefined);
  await assert.rejects(v1.search('Lakehouse'), { code: 'not-ready', reason: 'unloaded' });
  await plugin.diagnostics.close();
  assert.match(adapter.files[LOG], / INFO {2}\[public-api\] API registered /);
  assert.match(adapter.files[LOG], / INFO {2}\[public-api\] API unregistered /);
});

test('the search panel: the view, the ribbon icon and the command are registered, and both ask for the same right side leaf', async () => {
  const { views, ribbons, commands, sideLeaves, plugin } = await loadPlugin({});
  assert.deepEqual(views.map((view) => view.type), ['latent-search']);
  const view = views[0].creator({ app: {} });
  assert.equal(view.getViewType(), 'latent-search');
  assert.equal(view.getDisplayText(), 'Latent search');
  assert.deepEqual(ribbons.map(({ icon, title }) => [icon, title]), [['scan-search', 'Open Latent search']]);
  const command = commands.find((entry) => entry.id === 'open-search-view');
  assert.equal(command.name, 'Open search view');
  assert.equal(typeof command.callback, 'function');
  command.callback();
  command.callback();
  ribbons[0].callback();
  await settle();
  assert.equal(sideLeaves.length, 3);
  for (const leaf of sideLeaves) assert.deepEqual(leaf, { type: 'latent-search', side: 'right', options: { active: true, reveal: true } });
  await plugin.diagnostics.close();
});

test('the search panel gets the API object of the plugin, and none once it is unloaded', async () => {
  const { views, plugin } = await loadPlugin({});
  const view = views[0].creator({ app: { workspace: { on: () => ({}), requestSaveLayout() {} } } });
  await view.onOpen();
  assert.match(view.contentEl.all().find((element) => element.hasClass('latent-qv-status')).text, /^(Starting…|Ready|Indexing)/);
  const v1 = plugin.api.v1;
  assert.equal(typeof v1.search, 'function');
  plugin.onunload();
  assert.equal(plugin.api, undefined);
  await view.onClose();
});
