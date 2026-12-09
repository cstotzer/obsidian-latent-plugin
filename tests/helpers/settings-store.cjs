// A real SettingsStore with the plugin's sections on in-memory data, for tests that need a
// plugin or a tab with settings but not a data file. Add a section here when a capability adds one.
const { loadSource } = require('./load-source.cjs');
const { recordingLog } = require('./recording-log.cjs');

const { SettingsStore } = loadSource('core/settings/store.ts');
const sections = {
  diagnostics: loadSource('core/diagnostics/settings.ts').diagnosticsSection,
  embedding: loadSource('core/embedding/settings.ts').embeddingSection,
  indexScope: loadSource('core/index-scope/settings.ts').indexScopeSection,
  searchScopes: loadSource('core/retrieval/settings.ts').searchScopesSection,
};

/** Storage that keeps the data in memory; `writes` counts saves. */
function memoryStorage(initial = null) {
  const storage = {
    data: structuredClone(initial),
    writes: 0,
    async load() { return structuredClone(storage.data); },
    async save(data) { storage.data = structuredClone(data); storage.writes++; },
  };
  return storage;
}

/** A store loaded from `data` (the saved data, as in data.json); `entries` records its log lines. */
function storeWith(data = null) {
  const storage = memoryStorage(data);
  const { log, entries } = recordingLog();
  const store = new SettingsStore(storage, sections, { data: structuredClone(data) }, { log });
  return Object.assign(store, { storage, entries });
}

module.exports = { storeWith, memoryStorage, sections };
