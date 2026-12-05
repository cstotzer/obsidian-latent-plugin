// Default log path per OS , the file name with the vault id 
// and the "Log-file path" setting (diagnostics-logging).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { loadSource } = require('./helpers/load-source.cjs');

const { defaultLogFilePath, sanitizeFileName, vaultPathId, resolveLogFilePath } = loadSource('adapters/desktop/log-paths.ts');

const facts = (over) => ({ platform: 'darwin', env: {}, homedir: '/Users/me', pluginId: 'latent', vaultName: 'Notes', vaultBasePath: '/Users/me/Notes', ...over });
const sha6 = (text) => createHash('sha256').update(text).digest('hex').slice(0, 6);

test('macOS: ~/Library/Logs/latent/<vault>-<id>.log, the id from the lower-cased path', () => {
  assert.equal(defaultLogFilePath(facts({ vaultBasePath: '/Users/me/Vaults/Notes' })), `/Users/me/Library/Logs/latent/Notes-${sha6('/users/me/vaults/notes')}.log`);
});

test('Windows: %LOCALAPPDATA%\\latent\\logs, or AppData\\Local without it', () => {
  const win = { platform: 'win32', homedir: 'C:\\Users\\me', vaultBasePath: 'C:\\Vaults\\Notes' };
  const id = sha6('c:\\vaults\\notes');
  assert.equal(defaultLogFilePath(facts({ ...win, env: { LOCALAPPDATA: 'D:\\Local' } })), `D:\\Local\\latent\\logs\\Notes-${id}.log`);
  assert.equal(defaultLogFilePath(facts({ ...win, env: {} })), `C:\\Users\\me\\AppData\\Local\\latent\\logs\\Notes-${id}.log`);
});

test('Linux: $XDG_STATE_HOME when absolute, else ~/.local/state; the id keeps case', () => {
  const linux = { platform: 'linux', homedir: '/home/me', vaultBasePath: '/home/me/Notes' };
  const id = sha6('/home/me/Notes');
  assert.equal(defaultLogFilePath(facts({ ...linux, env: { XDG_STATE_HOME: '/state' } })), `/state/latent/logs/Notes-${id}.log`);
  assert.equal(defaultLogFilePath(facts({ ...linux, env: { XDG_STATE_HOME: 'relative' } })), `/home/me/.local/state/latent/logs/Notes-${id}.log`);
  assert.equal(defaultLogFilePath(facts({ ...linux, env: {} })), `/home/me/.local/state/latent/logs/Notes-${id}.log`);
});

test('two vaults named Notes in different folders get different files; the same folder the same file', () => {
  const a = defaultLogFilePath(facts({ vaultBasePath: '/Users/me/Work/Notes' }));
  const b = defaultLogFilePath(facts({ vaultBasePath: '/Users/me/Personal/Notes' }));
  assert.notEqual(a, b);
  assert.match(a, /\/Notes-[0-9a-f]{6}\.log$/);
  assert.match(b, /\/Notes-[0-9a-f]{6}\.log$/);
  assert.equal(defaultLogFilePath(facts({ vaultBasePath: '/Users/me/Work/Notes' })), a);
});

test('the id ignores case and trailing separators on Windows and macOS; on Linux case counts', () => {
  assert.equal(vaultPathId('C:\\Vaults\\Notes\\', 'win32'), vaultPathId('c:\\vaults\\notes', 'win32'));
  assert.equal(vaultPathId('/Users/Me/Notes/', 'darwin'), vaultPathId('/users/me/notes', 'darwin'));
  assert.notEqual(vaultPathId('/home/Me/Notes', 'linux'), vaultPathId('/home/me/notes', 'linux'));
  assert.equal(vaultPathId('/home/me/notes/', 'linux'), vaultPathId('/home/me/notes', 'linux'));
  assert.match(vaultPathId('/x', 'linux'), /^[0-9a-f]{6}$/);
});

test('without a base path the name is <vault>.log', () => {
  assert.equal(defaultLogFilePath(facts({ vaultBasePath: null })), '/Users/me/Library/Logs/latent/Notes.log');
});

test('vault names are sanitised the same way on every OS', () => {
  assert.equal(sanitizeFileName('Work: 2026/Q4'), 'Work_ 2026_Q4');
  assert.equal(sanitizeFileName('a<b>c"d\\e|f?g*h\u0001'), 'a_b_c_d_e_f_g_h_');
  assert.equal(sanitizeFileName('CON'), 'CON_');
  assert.equal(sanitizeFileName('nul.txt'), 'nul.txt_');
  assert.equal(sanitizeFileName('Notes. . '), 'Notes');
  assert.equal(sanitizeFileName(''), 'vault');
  assert.equal(sanitizeFileName('...'), 'vault');
  assert.equal(sanitizeFileName('x'.repeat(150)).length, 100);
  const file = defaultLogFilePath(facts({ vaultName: 'Work: 2026/Q4' }));
  assert.ok(file.startsWith('/Users/me/Library/Logs/latent/Work_ 2026_Q4-'));
});

test('the setting: empty → default with folder creation; absolute → itself without; relative → error', () => {
  assert.deepEqual(resolveLogFilePath('  ', '/d/x.log', 'darwin'), { path: '/d/x.log', createFolder: true });
  assert.deepEqual(resolveLogFilePath(' /tmp/a.log ', '/d/x.log', 'darwin'), { path: '/tmp/a.log', createFolder: false });
  assert.deepEqual(resolveLogFilePath('D:\\logs\\a.log', 'x', 'win32'), { path: 'D:\\logs\\a.log', createFolder: false });
  assert.deepEqual(resolveLogFilePath('logs/a.log', '/d/x.log', 'linux'), { path: 'logs/a.log', error: 'the log-file path must be absolute' });
});
