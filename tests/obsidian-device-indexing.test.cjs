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
    // As Obsidian 1.15.1 does it: any falsy value removes the key (index-sync VERIFY-1).
    saveLocalStorage: (key, value) => {
      calls.push(['save', key]);
      if (value) stored.set(key, value);
      else stored.delete(key);
    },
    // Anything else of the app would be a mistake.
    get vault() { throw new Error('the toggle never touches the vault'); },
    saveData() { throw new Error('the toggle never touches data.json'); },
  };
  return { device: new ObsidianDeviceIndexing(app), app, stored, calls };
}

test('null at first; set is kept and read back, off too', () => {
  const { device, app, stored, calls } = setup();
  assert.equal(device.get(), null);
  device.set(false);
  assert.equal(device.get(), false);
  assert.deepEqual([...stored], [['latent-index-on-this-device', 'off']]);
  device.set(true);
  assert.equal(device.get(), true);
  assert.deepEqual([...stored], [['latent-index-on-this-device', 'on']]);
  device.set(false);
  assert.equal(new ObsidianDeviceIndexing(app).get(), false, 'off is still off for a new adapter (a restart)');
  assert.ok(calls.every(([, key]) => key === 'latent-index-on-this-device'));
});

test('anything but on or off reads as null', () => {
  const { device, stored } = setup();
  for (const value of [true, 'true', 'false', 0, 1, 'ON', {}]) {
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
