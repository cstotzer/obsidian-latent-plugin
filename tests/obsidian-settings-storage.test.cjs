// The Obsidian adapter of the SettingsStorage port.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { ObsidianSettingsStorage } = loadSource('adapters/obsidian/settings-storage.ts');

const DIR = '.obsidian/plugins/latent';

/** A plugin stub whose plugin folder holds `files` (path → text). */
function pluginWith(files, options = {}) {
  const dir = 'dir' in options ? options.dir : DIR;
  const calls = [];
  const plugin = {
    manifest: { dir },
    app: {
      vault: {
        adapter: {
          exists: async (path) => path in files,
          read: async (path) => {
            calls.push(['read', path]);
            return files[path];
          },
        },
      },
    },
    loadData: async () => { calls.push(['loadData']); return { from: 'loadData' }; },
    saveData: async function (data) { calls.push(['save', this === plugin, data]); },
  };
  return { plugin, calls };
}

test('load reads and parses data.json in the plugin folder', async () => {
  const { plugin, calls } = pluginWith({ [`${DIR}/data.json`]: '{"a":1}' });
  assert.deepEqual(await new ObsidianSettingsStorage(plugin).load(), { a: 1 });
  assert.deepEqual(calls, [['read', `${DIR}/data.json`]]);
});

test('no data.json, or an empty one, loads as null (nothing saved)', async () => {
  assert.equal(await new ObsidianSettingsStorage(pluginWith({}).plugin).load(), null);
  assert.equal(await new ObsidianSettingsStorage(pluginWith({ [`${DIR}/data.json`]: '  \n' }).plugin).load(), null);
});

test('a data.json that is not valid JSON rejects, so the store can report it', async () => {
  const { plugin } = pluginWith({ [`${DIR}/data.json`]: '{ broken\n{"a":1}' });
  await assert.rejects(new ObsidianSettingsStorage(plugin).load(), SyntaxError);
});

test('a read that fails rejects too', async () => {
  const { plugin } = pluginWith({ [`${DIR}/data.json`]: '{}' });
  plugin.app.vault.adapter.read = async () => { throw new Error('EACCES'); };
  await assert.rejects(new ObsidianSettingsStorage(plugin).load(), /EACCES/);
});

test('without a plugin folder, Obsidian\'s loadData decides', async () => {
  const { plugin, calls } = pluginWith({}, { dir: undefined });
  assert.deepEqual(await new ObsidianSettingsStorage(plugin).load(), { from: 'loadData' });
  assert.deepEqual(calls, [['loadData']]);
});

test('save goes through the plugin\'s saveData', async () => {
  const { plugin, calls } = pluginWith({});
  await new ObsidianSettingsStorage(plugin).save({ b: 2 });
  assert.deepEqual(calls, [['save', true, { b: 2 }]]);
});
