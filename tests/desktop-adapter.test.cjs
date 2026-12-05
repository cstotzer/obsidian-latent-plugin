// The desktop adapter's entry (src/adapters/desktop/index.ts): loads without `obsidian`, builds
// the default log path from facts, resolves the "Log-file path" setting, opens the log file and
// the log folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadSource } = require('./helpers/load-source.cjs');

// Any attempt to import `obsidian` fails the test: the adapter must not need it (ADR 0002).
const noObsidian = new Proxy({}, {
  has(_target, id) {
    if (id === 'obsidian') throw new Error('src/adapters/desktop imported obsidian');
    return false;
  },
});
const { createDesktopLogging } = loadSource('adapters/desktop/index.ts', noObsidian);

const vault = { pluginId: 'latent', vaultName: 'Notes', vaultBasePath: '/Users/me/Notes' };
const mac = { platform: 'darwin', env: {}, homedir: '/Users/me' };
const timers = { setTimeout: (cb, ms) => globalThis.setTimeout(cb, ms), clearTimeout: (h) => globalThis.clearTimeout(h) };

test('loading the adapter and creating its logging needs no obsidian', () => {
  assert.equal(typeof createDesktopLogging, 'function');
  createDesktopLogging(vault, { system: mac, timers });
});

test('the default log path follows the OS and the plugin id latent', () => {
  assert.match(createDesktopLogging(vault, { system: mac, timers }).defaultLogPath, /^\/Users\/me\/Library\/Logs\/latent\/Notes-[0-9a-f]{6}\.log$/);
  const win = createDesktopLogging(
    { ...vault, vaultBasePath: 'C:\\Vaults\\Notes' },
    { system: { platform: 'win32', env: { LOCALAPPDATA: 'D:\\Local' }, homedir: 'C:\\Users\\me' }, timers },
  );
  assert.match(win.defaultLogPath, /^D:\\Local\\latent\\logs\\Notes-[0-9a-f]{6}\.log$/);
  const linux = createDesktopLogging(
    { ...vault, vaultBasePath: '/home/me/Notes' },
    { system: { platform: 'linux', env: {}, homedir: '/home/me' }, timers },
  );
  assert.match(linux.defaultLogPath, /^\/home\/me\/\.local\/state\/latent\/logs\/Notes-[0-9a-f]{6}\.log$/);
});

test('resolvePath: empty is the default with folder creation, absolute is itself, relative is an error', () => {
  const logging = createDesktopLogging(vault, { system: mac, timers });
  assert.deepEqual(logging.resolvePath(''), { path: logging.defaultLogPath, createFolder: true });
  assert.deepEqual(logging.resolvePath('/tmp/a.log'), { path: '/tmp/a.log', createFolder: false });
  assert.ok('error' in logging.resolvePath('a.log'));
});

test('openSink writes lines to the file and close() waits for them', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latent-desktop-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'x.log');
  const sink = createDesktopLogging(vault, { system: mac, timers }).openSink(file, false, { onFailure() { throw new Error('failed'); }, onWarning() {} });
  sink.write({ time: new Date(), level: 'info', source: 's', line: 'hello' });
  await sink.close();
  assert.equal(fs.readFileSync(file, 'utf8'), 'hello\n');
});

test('openFolder: the folder of the log file; missing folder is reported with its name', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latent-desktop-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const opened = [];
  const shell = { openPath: async (folder) => { opened.push(folder); return ''; } };
  // The adapter splits the file path with the platform's rules from the facts, so use the host's.
  const system = { platform: process.platform, env: {}, homedir: os.homedir() };
  const logging = createDesktopLogging(vault, { system, timers, shell });
  assert.deepEqual(await logging.openFolder(path.join(dir, 'a.log')), { kind: 'opened', folder: dir });
  assert.deepEqual(opened, [dir]);
  const missing = path.join(dir, 'nope');
  assert.deepEqual(await logging.openFolder(path.join(missing, 'a.log')), { kind: 'missing', folder: missing });
  assert.deepEqual(opened, [dir], 'nothing opened for a missing folder');
});

test('openFolder: the file manager failing or missing is reported with a reason', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latent-desktop-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const system = { platform: process.platform, env: {}, homedir: os.homedir() };
  const failing = createDesktopLogging(vault, { system, timers, shell: { openPath: async () => 'no handler' } });
  assert.deepEqual(await failing.openFolder(path.join(dir, 'a.log')), { kind: 'failed', folder: dir, reason: 'no handler' });
  const none = createDesktopLogging(vault, { system, timers, shell: null });
  assert.equal((await none.openFolder(path.join(dir, 'a.log'))).kind, 'failed');
});
