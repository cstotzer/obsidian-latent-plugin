// A SearchService over a real vault index (index-setup.cjs) with a real KeywordIndex. The fake
// embedder places a text by the concepts it speaks of, so "meaning" can be asserted; it counts
// `load` and `embed`.
const { loadSource } = require('./load-source.cjs');
const { setup } = require('./index-setup.cjs');
const { recordingLog } = require('./recording-log.cjs');
const { retrievalFiles } = require('./retrieval-fixtures.cjs');

const { KeywordIndex } = loadSource('core/retrieval/keyword-index.ts');
const { SearchService } = loadSource('core/retrieval/search.ts');
const { SearchScopes } = loadSource('core/retrieval/search-scopes.ts');
const { DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');
const { QueryEmbedder } = loadSource('core/retrieval/query-embedder.ts');

/** One axis per concept; a text on none of them is on the last one. */
const CONCEPTS = [/fehler|verify|correct|untersucht|zebra/i, /warehouse|lakehouse|platform|plattform/i];

function conceptVector(text) {
  const vector = new Float32Array(384);
  CONCEPTS.forEach((concept, axis) => {
    if (concept.test(text)) vector[axis] = 1;
  });
  if (!vector.some(Boolean)) vector[CONCEPTS.length] = 1;
  const length = Math.hypot(...vector);
  return vector.map((value) => value / length);
}

/** The user's search scopes as the settings hold them: `filter` as typed text, or `where` as a filter object. */
function storedScopes(scopes) {
  return scopes.map(({ name, filter, where }) => ({ name, filter: filter ?? JSON.stringify(where) }));
}

async function searchSetup({
  files = retrievalFiles(),
  build = true,
  start = true,
  scopes = [],
  // "Result cutoff" as the settings hold it (change `cutoffState.level` in a test), the model's
  // thresholds, and the vector of a text for both indexing and queries.
  resultCutoff = 'normal',
  preset = DEFAULT_MODEL.relevance,
  vectorFor = conceptVector,
  ...options
} = {}) {
  const keywordLog = recordingLog();
  const keywords = new KeywordIndex({ log: keywordLog.log, now: () => 0, indexedProperties: () => new Set(['summary']) });
  const run = setup({ files, keywords, ...options });
  run.embedder.embed = async (texts) => {
    run.embedder.batches.push(texts);
    return { vectors: texts.map(vectorFor), tokens: texts.map(() => 10), ms: 1 };
  };
  if (build) await run.index.build();
  run.embedder.loads = 0;
  run.embedder.batches.length = 0;
  run.reader.reads.length = 0;
  const { log, entries } = recordingLog();
  let ms = 0;
  const queryEmbedder = new QueryEmbedder({
    embedder: run.embedder,
    entry: DEFAULT_MODEL,
    modelMissing: () => run.index.status().modelMissing,
  });
  // Real SearchScopes over memory: `scopeState.scopes` is what the settings hold, and may be changed by a test.
  const scopeState = { scopes: storedScopes(scopes) };
  const scopeLog = recordingLog();
  const searchScopes = new SearchScopes({
    settings: { get: () => ({ searchScopes: scopeState.scopes }), save: async (next) => { scopeState.scopes = next; } },
    scope: run.scope,
    log: scopeLog.log,
  });
  const cutoffState = { level: resultCutoff };
  const deps = {
    cutoff: () => cutoffState.level,
    relevance: () => preset,
    keywords,
    store: run.store,
    vaultIndex: run.index,
    scope: run.scope,
    scopes: searchScopes,
    vault: run.vault,
    reader: run.reader,
    queryEmbedder,
    now: () => (ms += 1),
    log,
  };
  const service = new SearchService(deps);
  if (start) service.start();
  const search = (query, searchOptions) => service.search(query, searchOptions);
  const paths = async (query, searchOptions) => (await search(query, searchOptions)).results.map((hit) => hit.locator.path);
  return { ...run, service, deps, queryEmbedder, search, paths, cutoffState, searchLog: entries, searchScopes, scopeState, scopeLogEntries: scopeLog.entries, keywords, keywordEntries: keywordLog.entries };
}

module.exports = { searchSetup, conceptVector, storedScopes };
