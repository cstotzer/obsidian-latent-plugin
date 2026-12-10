// The "Search" group of the settings tab (retrieval spec "The user sets how strict the cutoff is";
// search-cutoff design Q6): one dropdown, saved through the store and read by the next search.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { loadSource } = require('./helpers/load-source.cjs');
const { searchSetup } = require('./helpers/search-setup.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const { searchGroup } = loadSource('ui/settings/search-group.ts', { obsidian: obsidianStub });
const { LatentSettingTab } = loadSource('ui/settings/settings-tab.ts', { obsidian: obsidianStub });
const { SettingsStore } = loadSource('core/settings/store.ts');
const { resultCutoffSection } = loadSource('core/retrieval/settings.ts');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const sections = { search: resultCutoffSection };

async function tabWith(data) {
  let stored = data;
  const storage = { load: async () => stored, save: async (next) => { stored = next; } };
  const store = await SettingsStore.open(storage, sections, { log: recordingLog().log });
  const tab = new LatentSettingTab({}, {}, { groups: [searchGroup], store, sections, context: { notice: () => {} } });
  return { tab, store, stored: () => stored };
}

test('the group is "Search", order 350, with the one row "Result cutoff" and four options', () => {
  assert.deepEqual(searchGroup.info, { id: 'search', heading: 'Search', order: 350 });
  const items = searchGroup.definitions({});
  assert.equal(items.length, 1);
  const [{ name, desc, control, render }] = items;
  assert.equal(name, 'Result cutoff');
  assert.match(desc, /Off shows the closest notes even when none is about your search/);
  assert.doesNotMatch(desc, /\d/, 'no numbers');
  assert.equal(render, undefined, 'no button');
  assert.deepEqual([control.type, control.key], ['dropdown', 'resultCutoff']);
  assert.deepEqual(control.options, { off: 'Off', loose: 'Loose', normal: 'Normal (recommended)', strict: 'Strict' });
});

test('Normal is chosen until the user chooses; a change is saved and the next search reads it', async () => {
  const { tab, store, stored } = await tabWith(null);
  assert.equal(tab.getControlValue('resultCutoff'), 'normal');

  const run = await searchSetup({ files: { 'a.md': 'zebra' } });
  const { SearchService } = loadSource('core/retrieval/search.ts');
  const service = new SearchService({ ...run.deps, cutoff: () => store.get('search').resultCutoff });
  service.start();
  await service.search('zebra');
  await tab.setControlValue('resultCutoff', 'strict');
  assert.equal(stored().resultCutoff, 'strict');
  await service.search('zebra');
  assert.deepEqual(run.searchLog.map((entry) => entry.details[0].relevance), ['normal', 'strict']);

  await tab.setControlValue('resultCutoff', 'harsh');
  assert.equal(stored().resultCutoff, 'strict', 'an invalid value is ignored');
});
