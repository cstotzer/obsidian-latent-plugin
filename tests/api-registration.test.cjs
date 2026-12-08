// Registration (public-api design D2, D9): `api` is set before the event fires, the package finds it,
// and unregistering removes it first and disposes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');

const { registerApi } = loadSource('api/registration.ts');
const { getAPI } = loadSource('../packages/obsidian-latent/src/access.ts');

function run() {
  const plugin = {};
  const v1 = { apiVersion: '1.0.0' };
  const seen = { events: [], disposed: 0, apiAtDispose: null };
  const app = { plugins: { plugins: { latent: plugin } } };
  const workspace = { trigger: (name) => seen.events.push([name, getAPI(app, 1)]) };
  const { log, entries } = recordingLog();
  const made = { v1, dispose: () => { seen.disposed++; seen.apiAtDispose = plugin.api; } };
  const unregister = registerApi(plugin, made, workspace, log);
  return { plugin, v1, seen, app, entries, unregister };
}

test('api is set before latent:api-ready fires, and getAPI finds it', () => {
  const { plugin, v1, seen, app, entries } = run();
  assert.deepEqual(plugin.api, { versions: [1], v1 });
  assert.deepEqual(seen.events.map(([name]) => name), ['latent:api-ready']);
  assert.equal(seen.events[0][1], v1);
  assert.equal(getAPI(app, 1), v1);
  assert.deepEqual(entries, [{ level: 'info', message: 'API registered', details: [{ versions: [1], apiVersion: '1.0.0' }] }]);
});

test('unregister removes api, then disposes, and says so', () => {
  const { plugin, seen, app, entries, unregister } = run();
  unregister();
  assert.equal('api' in plugin, false);
  assert.equal(getAPI(app, 1), undefined);
  assert.equal(seen.disposed, 1);
  assert.equal(seen.apiAtDispose, undefined);
  assert.deepEqual(entries.at(-1), { level: 'info', message: 'API unregistered', details: [{ versions: [1] }] });
});
