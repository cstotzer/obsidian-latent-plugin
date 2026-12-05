// The "Diagnostics" group of the settings tab (diagnostics-logging: "The Diagnostics group offers the
// log settings and the log file"; plugin-settings: platform rows, button style rule).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingSetting } = require('./helpers/setting-stub.cjs');

const { diagnosticsGroup } = loadSource('ui/settings/diagnostics-group.ts');

const settle = () => new Promise((resolve) => setImmediate(resolve));

function context(over = {}) {
  const notices = [];
  return {
    notices,
    isDesktop: true,
    notice: (message) => notices.push(message),
    diagnostics: {
      defaultLogPath: '/Users/me/Library/Logs/latent/Notes-abc123.log',
      openLogFolder: async () => ({ kind: 'opened', folder: '/x' }),
      copyLog: async () => ({ kind: 'copied', lines: 3 }),
    },
    ...over,
  };
}

const find = (items, name) => items.find((item) => item.name === name);
const visibleNames = (items) => items.filter((item) => item.visible !== false).map((item) => item.name);

test('the group is Diagnostics, order 900, owned by diagnostics-logging', () => {
  assert.deepEqual(diagnosticsGroup.info, { id: 'diagnostics-logging', heading: 'Diagnostics', order: 900 });
});

test('desktop: Log level, Log-file path and Open log folder are shown, Copy log is not', () => {
  const items = diagnosticsGroup.definitions(context());
  assert.deepEqual(visibleNames(items), ['Log level', 'Log-file path', 'Open log folder']);
  assert.equal(find(items, 'Copy log').visible, false, 'hidden items are also left out of the settings search');
});

test('mobile: Log level and Copy log are shown, Log-file path and Open log folder are not', () => {
  const items = diagnosticsGroup.definitions(context({ isDesktop: false }));
  assert.deepEqual(visibleNames(items), ['Log level', 'Copy log']);
  assert.equal(find(items, 'Log-file path').visible, false);
  assert.equal(find(items, 'Open log folder').visible, false);
});

test('Log level is a dropdown on logLevel with the four levels', () => {
  const { control } = find(diagnosticsGroup.definitions(context()), 'Log level');
  assert.equal(control.type, 'dropdown');
  assert.equal(control.key, 'logLevel');
  assert.deepEqual(Object.keys(control.options), ['error', 'warn', 'info', 'debug']);
});

test('Log-file path is a text field on logFilePath whose placeholder is the default path', () => {
  const { control } = find(diagnosticsGroup.definitions(context()), 'Log-file path');
  assert.equal(control.type, 'text');
  assert.equal(control.key, 'logFilePath');
  assert.equal(control.placeholder, '/Users/me/Library/Logs/latent/Notes-abc123.log');
});

test('texts do not mention the Copilot CLI or Copilot Agents', () => {
  const text = JSON.stringify(diagnosticsGroup.definitions(context()).map((item) => [item.name, item.desc]));
  assert.doesNotMatch(text, /copilot/i);
});

for (const [name, isDesktop] of [['Open log folder', true], ['Copy log', false]]) {
  test(`${name}: one button with its name as text, in the default style`, () => {
    const item = find(diagnosticsGroup.definitions(context({ isDesktop })), name);
    const setting = recordingSetting();
    item.render(setting);
    assert.equal(setting.buttons.length, 1);
    assert.equal(setting.buttons[0].text, name);
    assert.equal(setting.buttons[0].style, 'default', 'no call-to-action and no warning style');
  });
}

test('no button in the group uses the call-to-action or warning style', () => {
  for (const isDesktop of [true, false]) {
    for (const item of diagnosticsGroup.definitions(context({ isDesktop }))) {
      if (!item.render) continue;
      const setting = recordingSetting();
      item.render(setting);
      for (const button of setting.buttons) assert.equal(button.style, 'default');
    }
  }
});

async function click(name, ctx) {
  const item = find(diagnosticsGroup.definitions(ctx), name);
  const setting = recordingSetting();
  item.render(setting);
  setting.buttons[0].click();
  await settle();
}

test('Open log folder: no notice when the folder opens', async () => {
  const ctx = context();
  await click('Open log folder', ctx);
  assert.deepEqual(ctx.notices, []);
});

test('Open log folder: a missing folder is named in a notice', async () => {
  const ctx = context();
  ctx.diagnostics.openLogFolder = async () => ({ kind: 'missing', folder: '/nope/logs' });
  await click('Open log folder', ctx);
  assert.deepEqual(ctx.notices, ['The log folder does not exist: /nope/logs']);
});

test('Open log folder: a file manager that fails gives a notice with the reason', async () => {
  const ctx = context();
  ctx.diagnostics.openLogFolder = async () => ({ kind: 'failed', folder: '/x', reason: 'no handler' });
  await click('Open log folder', ctx);
  assert.deepEqual(ctx.notices, ['Could not open the log folder /x: no handler']);
});

test('Copy log: a notice confirms the copy', async () => {
  const ctx = context({ isDesktop: false });
  await click('Copy log', ctx);
  assert.deepEqual(ctx.notices, ['Copied 3 log lines to the clipboard.']);
  ctx.diagnostics.copyLog = async () => ({ kind: 'copied', lines: 1 });
  await click('Copy log', ctx);
  assert.equal(ctx.notices[1], 'Copied 1 log line to the clipboard.');
});

test('Copy log: a failed copy gives a notice with the reason', async () => {
  const ctx = context({ isDesktop: false });
  ctx.diagnostics.copyLog = async () => ({ kind: 'failed', reason: 'the clipboard is not available' });
  await click('Copy log', ctx);
  assert.deepEqual(ctx.notices, ['Could not copy the log: the clipboard is not available']);
});
