// Shared setup of the search panel's tests (query-view): the fake of `obsidian-latent/testing` as the
// panel's backend, wrapped so a test can hold a call, fail one and see every call with its options.
const { loadSource } = require('./load-source.cjs');

const { createFakeLatent } = loadSource('../packages/obsidian-latent/src/testing/index.ts');

const NOTES = {
  'Notes/Lakehouse.md': '---\ntags: [data]\npriority: 3\naliases: [Data lake]\n---\n# Lakehouse\n\nA platform.\n\n## Advantages\n\nOne copy of the data.\n\n## Operations\n\nCompaction.',
  'Notes/Other.md': 'Something about a lakehouse.',
  'Projects/Plan.md': '---\ntags: [plan]\n---\n# Plan\n\nBuild a lakehouse next year.',
  'Private/Secret.md': '# Secret\n\nThe zebrafinch lakehouse.',
};

/** One more tick of the event loop; the fake answers through a few awaits. */
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
};

/**
 * The fake, wrapped. `calls` lists every `search`, `findNote` and `scopes` call as `{ name, query, options }`.
 * `hold(name)` (or a function of the call) keeps matching calls pending until `release(name)`; `failWith(name, error)`
 * makes the next such call reject with `error`; `listeners()` counts the status listeners still attached.
 */
function createHarness(options = {}) {
  const fake = createFakeLatent({ notes: NOTES, excluded: ['Private/'], returnableProperties: ['priority'], ...options });
  const calls = [];
  const holds = new Map();
  const pending = [];
  const failures = new Map();
  let listenerCount = 0;
  const wrap = (name) => (...args) => {
    const record = { name, query: args[0], options: name === 'scopes' ? undefined : args[1] };
    if (name === 'scopes') record.query = undefined;
    calls.push(record);
    if (failures.has(name)) {
      const error = failures.get(name);
      failures.delete(name);
      return Promise.reject(error);
    }
    const hold = holds.get(name);
    if (hold && hold(record)) {
      return new Promise((resolve, reject) => pending.push({ name, run: () => fake.v1[name](...args).then(resolve, reject) }));
    }
    return fake.v1[name](...args);
  };
  const v1 = {
    ...fake.v1,
    search: wrap('search'),
    findNote: wrap('findNote'),
    scopes: wrap('scopes'),
    onStatusChange(listener) {
      listenerCount++;
      const off = fake.v1.onStatusChange(listener);
      let removed = false;
      return () => {
        if (!removed) listenerCount--;
        removed = true;
        off();
      };
    },
  };
  return {
    ...fake,
    v1,
    calls,
    callsOf: (name) => calls.filter((call) => call.name === name),
    hold(name, when = () => true) { holds.set(name, when); },
    unhold(name) { holds.delete(name); },
    async release(name) {
      for (const entry of pending.splice(0).filter((e) => !name || e.name === name)) entry.run();
      await settle();
    },
    failWith(name, error) { failures.set(name, error); },
    listeners: () => listenerCount,
  };
}

module.exports = { createHarness, settle, NOTES };
