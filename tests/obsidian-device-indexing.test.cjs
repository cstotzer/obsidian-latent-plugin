// ObsidianDeviceIndexing over a stub app (plugin-settings: "Per-device settings stay on the
// device"; index-sync design D7): only vault-specific local storage, never data.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { ObsidianDeviceIndexing } = loadSource('adapters/obsidian/device-indexing.ts');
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
    get vault() { throw new Error('the toggle never touches the vault'); },
    saveData() { throw new Error('the toggle never touches data.json'); },
  };
  return { device: new ObsidianDeviceIndexing(app), app, stored, calls };
}

test('null at first; set is kept and read back', () => {
  const { device, stored, calls } = setup();
  assert.equal(device.get(), null);
  device.set(false);
  assert.equal(device.get(), false);
  device.set(true);
  assert.equal(device.get(), true);
  assert.deepEqual([...stored], [['latent-index-on-this-device', true]]);
  assert.ok(calls.every(([, key]) => key === 'latent-index-on-this-device'));
});

test('anything but true or false reads as null', () => {
  const { device, stored } = setup();
  for (const value of ['true', 'false', 0, 1, '', {}]) {
    stored.set('latent-index-on-this-device', value);
    assert.equal(device.get(), null, JSON.stringify(value));
  }
});

test("the index id's key is not touched", () => {
  const { device, app, stored } = setup();
  const id = new ObsidianIndexId(app).create();
  device.set(false);
  assert.equal(stored.get('latent-index-id'), id);
});
