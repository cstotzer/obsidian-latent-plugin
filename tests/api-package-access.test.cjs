// getAPI and whenReady (public-api design D2) over a fake `app`: nothing throws, an unserved or
// missing API is undefined, and waiting leaves no listener and no timer behind.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { getAPI, whenReady, LATENT_API_READY_EVENT } = loadSource('../packages/obsidian-latent/src/access.ts');
const { isLatentError } = loadSource('../packages/obsidian-latent/src/errors.ts');

// The helpers use Obsidian's window timers (popout windows); here the window is the global object,
// so the mocked timers apply to it.
test.before(() => { globalThis.window = globalThis; });
test.after(() => { delete globalThis.window; });

const v1 = { apiVersion: '1.0.0' };
const api = { versions: [1], v1 };
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** An `app` whose plugins can be set later; `listeners` is what is registered on the workspace. */
function fakeApp(plugins) {
  const listeners = new Set();
  const app = {
    workspace: {
      on(name, callback) {
        const ref = { name, callback };
        listeners.add(ref);
        return ref;
      },
      offref: (ref) => listeners.delete(ref),
    },
    listeners,
    fire: () => {
      for (const ref of [...listeners]) if (ref.name === LATENT_API_READY_EVENT) ref.callback();
    },
  };
  if (plugins !== undefined) app.plugins = plugins;
  return app;
}
const withPlugin = (plugin) => fakeApp({ plugins: plugin === undefined ? {} : { latent: plugin } });

test('the event name is latent:api-ready', () => {
  assert.equal(LATENT_API_READY_EVENT, 'latent:api-ready');
});

test('getAPI returns the v1 object of the latent plugin', () => {
  assert.equal(getAPI(withPlugin({ api }), 1), v1);
});

test('getAPI is undefined, and never throws, whatever is missing', () => {
  const cases = {
    'no plugins': fakeApp(),
    'plugins null': fakeApp(null),
    'no plugin map': fakeApp({}),
    'plugin missing or disabled': withPlugin(undefined),
    'plugin without api': withPlugin({}),
    'api not an object': withPlugin({ api: 'x' }),
    'no versions': withPlugin({ api: { v1 } }),
    'versions without 1': withPlugin({ api: { versions: [2], v1 } }),
    'v1 missing': withPlugin({ api: { versions: [1] } }),
  };
  for (const [name, app] of Object.entries(cases)) assert.equal(getAPI(app, 1), undefined, name);
  assert.equal(getAPI(undefined, 1), undefined);
});

test('a version Latent does not serve is undefined', () => {
  assert.equal(getAPI(withPlugin({ api }), 2), undefined);
});

test('whenReady resolves at once when the API is there, and registers nothing', async () => {
  const app = withPlugin({ api });
  assert.equal(await whenReady(app, 1), v1);
  assert.equal(app.listeners.size, 0);
});

test('whenReady resolves on the event after a late load, and leaves no listener or timer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = withPlugin(undefined);
  let result;
  const waiting = whenReady(app, 1, { timeoutMs: 500 }).then((value) => (result = value));
  assert.equal(app.listeners.size, 1);
  app.plugins.plugins.latent = { api };
  app.fire();
  await waiting;
  assert.equal(result, v1);
  assert.equal(app.listeners.size, 0);
  // Nothing happens when the time of the cancelled timer comes.
  t.mock.timers.tick(10_000);
  await settle();
});

test('an event without a v1 keeps waiting', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = withPlugin({});
  let settled = false;
  const waiting = whenReady(app, 1, { timeoutMs: 500 }).finally(() => (settled = true));
  app.fire();
  await settle();
  assert.equal(settled, false);
  assert.equal(app.listeners.size, 1);
  app.plugins.plugins.latent = { api };
  app.fire();
  assert.equal(await waiting, v1);
});

test('whenReady rejects not-ready timeout after timeoutMs and removes its listener', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = withPlugin(undefined);
  let error;
  const waiting = whenReady(app, 1, { timeoutMs: 500 }).catch((e) => (error = e));
  t.mock.timers.tick(499);
  await settle();
  assert.equal(error, undefined);
  t.mock.timers.tick(1);
  await waiting;
  assert.equal(isLatentError(error), true);
  assert.equal(error.code, 'not-ready');
  assert.equal(error.reason, 'timeout');
  assert.equal(app.listeners.size, 0);
});

test('the default time is 10,000 ms', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = withPlugin(undefined);
  let error;
  const waiting = whenReady(app, 1).catch((e) => (error = e));
  t.mock.timers.tick(9_999);
  await settle();
  assert.equal(error, undefined);
  t.mock.timers.tick(1);
  await waiting;
  assert.equal(error.reason, 'timeout');
});
