// A v1 object over fake core services. `calls` records the arguments of each core call; `emitStatus`
// and `emitChanges` are core's events; `decisions` and `gone` are the scope's answers by path.
const { loadSource } = require('./load-source.cjs');
const { recordingLog } = require('./recording-log.cjs');
const { fakeTimers } = require('./fake-timers.cjs');

const { createLatentV1 } = loadSource('api/latent-v1.ts');

/** Words that must never reach the log. */
const PRIVATE = ['Geheimwort', 'Privat/', 'Geheimnis', 'Vertraulich', 'streng-vertraulich'];

const IN = { inScope: true };

function apiSetup({
  search = async () => ({ results: [], partial: false, mode: 'hybrid' }),
  related = search,
  readSection = async () => ({ locator: { path: 'a.md' }, text: '', stale: false }),
  settle = async () => ({ settled: true, pending: [], notes: 0, timedOut: false }),
  scopes = () => [],
  links = async () => ({ outgoing: [], backlinks: [], totals: { outgoing: 0, backlinks: 0, unresolved: 0 }, unresolved: [], partial: false }),
  findNote = async () => ({ results: [] }),
  state = 'ready',
  progress,
  stats = { notes: 0, sections: 0 },
  started = true,
  linkText = (path, headings) => [path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, ''), ...(headings ?? [])].join('#'),
} = {}) {
  const calls = { search: [], related: [], readSection: [], settle: [], scopes: [], links: [], findNote: [] };
  const record = (name, work) => (...args) => {
    calls[name].push(args);
    return work(...args);
  };
  const statusListeners = new Set();
  const changeListeners = new Set();
  const core = { state, progress, started, built: true, keywordOnly: null, stats, decisions: new Map(), gone: new Map() };
  const add = (set, listener) => {
    set.add(listener);
    return () => set.delete(listener);
  };
  const timers = fakeTimers();
  const { log, entries } = recordingLog();
  let ms = 0;
  const made = createLatentV1({
    search: { search: record('search', search), keywordOnlyReason: () => core.keywordOnly, isStarted: () => core.started },
    related: { related: record('related', related) },
    sections: { readSection: record('readSection', readSection) },
    settle: { settle: record('settle', settle) },
    scopes: { list: record('scopes', scopes) },
    links: { links: record('links', links) },
    findNote: { findNote: record('findNote', findNote) },
    vaultIndex: {
      status: () => ({ state: core.state, ...(core.progress ? { progress: core.progress } : {}), counts: { notes: 0, sections: 0 } }),
      subscribe: (listener) => add(statusListeners, listener),
      subscribeChanges: (listener) => add(changeListeners, listener),
    },
    keywords: { stats: () => core.stats, isBuilt: () => core.built },
    scope: {
      decide: (path) => core.decisions.get(path) ?? IN,
      decideGone: (path) => core.gone.get(path) ?? core.decisions.get(path) ?? IN,
    },
    linkText: { linkText },
    timers,
    now: () => (ms += 5),
    log,
  });
  return {
    ...made,
    calls,
    core,
    timers,
    entries,
    statusListeners,
    changeListeners,
    emitStatus: (change = {}) => {
      Object.assign(core, change);
      for (const listener of [...statusListeners]) listener();
    },
    emitChanges: (paths) => {
      for (const listener of [...changeListeners]) listener(paths);
    },
  };
}

module.exports = { apiSetup, PRIVATE };
