// SettingsStore (src/core/settings/store.ts) with an in-memory storage and two
// test sections. Covers the plugin-settings requirements that do not need the tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');

const { SettingsStore } = loadSource('core/settings/store.ts');
const { readBoolean, readString, readList } = loadSource('core/settings/section.ts');
const { SETTINGS_VERSION } = loadSource('core/settings/migrations.ts');

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Storage on an in-memory value; loads and saves take a tick, like real I/O. */
function memoryStorage(initial) {
  const storage = {
    data: initial === undefined ? null : structuredClone(initial),
    loads: 0,
    writes: [],
    failNextSave: null,
    failLoad: null,
    async load() {
      storage.loads++;
      await tick();
      if (storage.failLoad) throw storage.failLoad;
      return storage.data === null ? null : structuredClone(storage.data);
    },
    async save(data) {
      await tick();
      if (storage.failNextSave) {
        const error = storage.failNextSave;
        storage.failNextSave = null;
        throw error;
      }
      storage.data = structuredClone(data);
      storage.writes.push(structuredClone(data));
    },
  };
  return storage;
}

const isEntry = (e) => typeof e === 'object' && e !== null && typeof e.id === 'string';

const sections = {
  a: {
    keys: ['flag', 'name'],
    read: (data) => {
      const fellBack = [];
      if ('name' in data && typeof data.name !== 'string') fellBack.push('name');
      return { value: { flag: readBoolean(data.flag, false), name: readString(data.name, '') }, fellBack };
    },
    write: (value) => ({ flag: value.flag, name: value.name }),
  },
  b: {
    keys: ['list'],
    // Entries keep keys this version does not know (the section never strips them).
    read: (data) => ({ value: { list: readList(data.list, isEntry, () => []).map((e) => ({ ...e })) }, fellBack: [] }),
    write: (value) => ({ list: value.list }),
  },
};

function open(storage, entries = recordingLog()) {
  return SettingsStore.open(storage, sections, { log: entries.log }).then((store) => ({ store, ...entries }));
}

test('first start: every setting has its default, nothing is written, no issue', async () => {
  for (const initial of [undefined, 'hello', 42, ['x'], {}]) {
    const storage = memoryStorage(initial);
    const { store, entries } = await open(storage);
    assert.deepEqual(store.get('a'), { flag: false, name: '' });
    assert.deepEqual(store.get('b'), { list: [] });
    assert.equal(store.issue, null);
    assert.deepEqual(storage.writes, []);
    assert.deepEqual(entries, []);
  }
});

test('each section has one live value, built from the stored data', async () => {
  const { store } = await open(memoryStorage({ flag: true, name: 'x', list: [{ id: '1' }] }));
  assert.deepEqual(store.get('a'), { flag: true, name: 'x' });
  assert.equal(store.get('a'), store.get('a'), 'the same object every time');
  assert.deepEqual(store.get('b'), { list: [{ id: '1' }] });
});

test('an invalid setting falls back on its own; one warn line names the field and not its value', async () => {
  const storage = memoryStorage({ flag: true, name: 12345, settingsVersion: 1 });
  const { store, entries } = await open(storage);
  assert.deepEqual(store.get('a'), { flag: true, name: '' });
  assert.deepEqual(storage.writes, [], 'the stored data stays unchanged until the next save');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'warn');
  assert.match(entries[0].message, /name/);
  assert.ok(!JSON.stringify(entries[0]).includes('12345'));
});

test('malformed list entries are dropped and the valid ones kept in order', async () => {
  const { store } = await open(memoryStorage({ list: [{ id: 'a' }, { nope: 1 }, { id: 'b' }] }));
  assert.deepEqual(store.get('b').list.map((e) => e.id), ['a', 'b']);
});

test('a save reads again and writes only its section keys, the version and every other stored key', async () => {
  const storage = memoryStorage({ flag: false, list: [{ id: '1' }], futureOption: 42 });
  const { store } = await open(storage);
  storage.data.list = [{ id: '1' }, { id: '2' }]; // changed on disk by someone else since the load
  store.get('a').flag = true;
  await store.save('a');
  assert.deepEqual(storage.data, { flag: true, name: '', list: [{ id: '1' }, { id: '2' }], futureOption: 42, settingsVersion: SETTINGS_VERSION });
});

test('the first save adds the version to data that had none', async () => {
  const storage = memoryStorage({ name: 'old' });
  const { store } = await open(storage);
  await store.update('a', (a) => { a.flag = true; });
  assert.equal(storage.data.settingsVersion, 1);
  assert.equal(storage.data.name, 'old');
});

test('unknown top-level keys and unknown keys in list entries are kept through a save', async () => {
  const storage = memoryStorage({ futureOption: { deep: true }, list: [{ id: 'a', unknownKey: 'kept' }] });
  const { store } = await open(storage);
  await store.update('a', (a) => { a.name = 'changed'; });
  assert.deepEqual(storage.data.futureOption, { deep: true });
  assert.deepEqual(storage.data.list, [{ id: 'a', unknownKey: 'kept' }]);
  await store.save('b');
  assert.deepEqual(storage.data.list, [{ id: 'a', unknownKey: 'kept' }]);
});

test('writes run one after another, in the order they were started: overlapping saves are all kept', async () => {
  const storage = memoryStorage({});
  const { store } = await open(storage);
  store.get('a').name = 'one';
  const first = store.save('a');
  store.get('b').list = [{ id: 'x' }];
  const second = store.save('b');
  await Promise.all([first, second]);
  assert.equal(storage.writes.length, 2);
  assert.equal(storage.writes[0].list, undefined);
  assert.deepEqual(storage.data, { flag: false, name: 'one', list: [{ id: 'x' }], settingsVersion: SETTINGS_VERSION });
});

test('update changes a section and saves it', async () => {
  const storage = memoryStorage({});
  const { store } = await open(storage);
  await store.update('a', (value) => { value.name = 'changed'; });
  assert.equal(storage.data.name, 'changed');
});

test('a failed write rejects for its caller, logs the reason, and the next write still runs', async () => {
  const storage = memoryStorage({});
  const { store, entries } = await open(storage);
  storage.failNextSave = new Error('disk full');
  store.get('a').name = 'lost';
  const failing = store.save('a');
  store.get('b').list = [{ id: '1' }];
  const next = store.save('b');
  await assert.rejects(failing, /disk full/);
  await next;
  assert.deepEqual(storage.data.list, [{ id: '1' }]);
  assert.equal(store.get('a').name, 'lost', 'the in-memory value stays');
  assert.deepEqual(entries.map((e) => [e.level, e.details]), [['error', ['disk full']]]);
});

test('data of a newer version: values read, issue reported and logged with both numbers, nothing written', async () => {
  const storage = memoryStorage({ flag: true, settingsVersion: SETTINGS_VERSION + 1, newShape: { x: 1 } });
  const { store, entries } = await open(storage);
  assert.deepEqual(store.issue, { kind: 'newer-version', found: SETTINGS_VERSION + 1, supported: SETTINGS_VERSION });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'warn');
  assert.match(entries[0].message, new RegExp(`found ${SETTINGS_VERSION + 1}`));
  assert.match(entries[0].message, new RegExp(`up to ${SETTINGS_VERSION}`));
  assert.equal(store.get('a').flag, true);
  store.get('a').name = 'in memory only';
  await store.save('a');
  await store.save('b');
  assert.deepEqual(storage.writes, []);
  assert.equal(store.get('a').name, 'in memory only');
});

test('a newer version found by a later write makes the session read-only, is reported and logged once', async () => {
  const storage = memoryStorage({ flag: false });
  const { store, entries } = await open(storage);
  const issues = [];
  store.onIssue((issue) => issues.push(issue));
  storage.data = { flag: true, settingsVersion: SETTINGS_VERSION + 1 }; // written by a newer version meanwhile
  store.get('a').name = 'x';
  await store.save('a');
  assert.deepEqual(storage.writes, []);
  assert.deepEqual(issues, [{ kind: 'newer-version', found: SETTINGS_VERSION + 1, supported: SETTINGS_VERSION }]);
  assert.deepEqual(store.issue, issues[0]);
  await store.save('b');
  assert.deepEqual(storage.writes, [], 'later saves write nothing either');
  assert.equal(issues.length, 1);
  assert.deepEqual(entries.map((e) => e.level), ['warn']);
});

test('a file that became unreadable since the load: the save resolves, nothing is written, the issue is reported', async () => {
  const storage = memoryStorage({ flag: false });
  const { store } = await open(storage);
  const issues = [];
  store.onIssue((issue) => issues.push(issue));
  storage.failLoad = new SyntaxError('Unexpected token b in JSON');
  store.get('a').name = 'x';
  await store.save('a'); // resolves
  assert.deepEqual(storage.writes, []);
  assert.deepEqual(issues, [{ kind: 'unreadable', reason: 'Unexpected token b in JSON' }]);
  storage.failLoad = null;
  await store.save('b');
  assert.deepEqual(storage.writes, [], 'the session stays read-only');
});

test('storage that cannot be read: defaults, issue reported, reason logged without the content, nothing written', async () => {
  const storage = memoryStorage({ flag: true });
  storage.failLoad = new SyntaxError('Unexpected token b in JSON');
  const { store, entries } = await open(storage);
  assert.deepEqual(store.issue, { kind: 'unreadable', reason: 'Unexpected token b in JSON' });
  assert.deepEqual(store.get('a'), { flag: false, name: '' });
  assert.deepEqual(entries.map((e) => [e.level, e.details]), [['warn', ['Unexpected token b in JSON']]]);
  storage.failLoad = null;
  await store.save('a');
  assert.deepEqual(storage.writes, []);
});

test('stored data that is not an object gives defaults and is replaced on save', async () => {
  const storage = memoryStorage('text');
  const { store } = await open(storage);
  assert.equal(store.issue, null);
  await store.save('a');
  assert.deepEqual(storage.data, { flag: false, name: '', settingsVersion: SETTINGS_VERSION });
});

test('change events list the changed fields and are sent before the write', async () => {
  const storage = memoryStorage({});
  const { store } = await open(storage);
  const events = [];
  store.subscribe('a', (event) => events.push({ ...event, writesSoFar: storage.writes.length }));
  store.get('a').flag = true;
  const saving = store.save('a');
  assert.equal(events.length, 1, 'sent when the save is requested');
  assert.deepEqual(events[0], { section: 'a', value: store.get('a'), changed: ['flag'], writesSoFar: 0 });
  await saving;
});

test('no event for a save without a change, for other sections, or on load', async () => {
  const { store } = await open(memoryStorage({ flag: true }));
  const events = [];
  store.subscribe('a', (event) => events.push(event));
  await store.save('a');
  store.get('b').list.push({ id: '1' });
  await store.save('b');
  assert.deepEqual(events, []);
});

test('a throwing listener is logged at error and does not stop the save or other listeners; unsubscribe stops events', async () => {
  const storage = memoryStorage({});
  const { store, entries } = await open(storage);
  const got = [];
  const stop = store.subscribe('a', () => got.push('stopped one'));
  store.subscribe('a', () => { throw new Error('listener broke'); });
  store.subscribe('a', (event) => got.push(event.changed));
  stop();
  store.get('a').name = 'x';
  await store.save('a');
  assert.deepEqual(got, [['name']]);
  assert.deepEqual(entries.map((e) => [e.level, e.details[0].message]), [['error', 'listener broke']]);
  assert.equal(storage.data.name, 'x');
});

test('events are sent in a read-only session too', async () => {
  const { store } = await open(memoryStorage({ settingsVersion: 9 }));
  const events = [];
  store.subscribe('a', (event) => events.push(event.changed));
  store.get('a').flag = true;
  await store.save('a');
  assert.deepEqual(events, [['flag']]);
});

test('a migration that runs is logged at info with both versions, and the next save writes the migrated data at the current version', async () => {
  // The real list has no step yet: load the store against a fake two-step migrations module.
  const realMigrations = loadSource('core/settings/migrations.ts');
  const steps = [
    (data) => ({ ...data, name: data.oldName, settingsVersion: 2 }),
    (data) => ({ ...data, settingsVersion: 3 }),
  ];
  const fake = {
    SETTINGS_VERSION: 3,
    readVersion: realMigrations.readVersion,
    migrate: (data, from, to = 3) => realMigrations.migrate(data, from, to, steps),
  };
  const { SettingsStore: MigratingStore } = loadSource('core/settings/store.ts', { './migrations': fake });
  const storage = memoryStorage({ settingsVersion: 1, oldName: 'was renamed' });
  const { log, entries } = recordingLog();
  const store = await MigratingStore.open(storage, sections, { log });
  assert.equal(store.get('a').name, 'was renamed');
  assert.deepEqual(storage.writes, [], 'loading writes nothing');
  assert.deepEqual(entries.map((e) => [e.level, e.message]), [['info', 'Settings migrated from version 1 to 3']]);
  await store.save('b');
  assert.equal(storage.data.settingsVersion, 3);
  assert.equal(storage.data.name, 'was renamed');
});
