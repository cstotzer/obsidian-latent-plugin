// ObsidianIndexId over a stub app (index-store design D4; vault-index: "The index stays on this
// device"): only vault-specific local storage, never the vault's files or data.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { ObsidianIndexId } = loadSource('adapters/obsidian/index-id.ts');

function setup() {
  const stored = new Map();
  const calls = [];
  const app = {
    loadLocalStorage: (key) => { calls.push(['load', key]); return stored.get(key) ?? null; },
    saveLocalStorage: (key, value) => {
      calls.push(['save', key]);
      if (value === null) stored.delete(key);
      else stored.set(key, value);
    },
    // Anything else of the app would be a mistake.
    get vault() { throw new Error('the id never touches the vault'); },
  };
  return { ids: new ObsidianIndexId(app), stored, calls };
}

test('no id at first; create saves a random UUID that get returns; clear removes it', () => {
  const { ids, stored, calls } = setup();
  assert.equal(ids.get(), null);
  const id = ids.create();
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(ids.get(), id);
  assert.deepEqual([...stored], [['latent-index-id', id]]);
  assert.notEqual(ids.create(), id);
  ids.clear();
  assert.equal(ids.get(), null);
  assert.equal(stored.size, 0);
  assert.ok(calls.every(([, key]) => key === 'latent-index-id'));
});

test('a stored value that is no id counts as none', () => {
  const { ids, stored } = setup();
  for (const value of ['', 42, { id: 'x' }]) {
    stored.set('latent-index-id', value);
    assert.equal(ids.get(), null);
  }
});
