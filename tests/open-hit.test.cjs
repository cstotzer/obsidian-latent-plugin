// openHit (query-view design Q1): opens a hit's note at its section line, a name at line 0, in a new
// tab on request; a missing file opens nothing. The parameter is structural, so core's `SearchHit` and
// the contract's `Hit` both fit.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const { openHit } = loadSource('ui/search/open-hit.ts', { obsidian: obsidianStub });

function setup() {
  const opened = [];
  const app = {
    vault: { getFileByPath: (path) => (path === 'gone.md' ? null : { path }) },
    workspace: { getLeaf: (kind) => ({ openFile: async (file, state) => { opened.push({ kind, file: file.path, state }); } }) },
  };
  return { app, opened };
}

test('a hit with lines opens at the first line, in the current pane', async () => {
  const { app, opened } = setup();
  await openHit(app, { locator: { path: 'a.md', headings: ['A'], lines: [7, 9] }, title: 'a', snippet: '', score: 1 });
  assert.deepEqual(opened, [{ kind: false, file: 'a.md', state: { eState: { line: 7 } } }]);
});

test('a locator with a path only opens at line 0', async () => {
  const { app, opened } = setup();
  await openHit(app, { locator: { path: 'a.md' } });
  assert.deepEqual(opened, [{ kind: false, file: 'a.md', state: { eState: { line: 0 } } }]);
});

test('newTab asks for a tab', async () => {
  const { app, opened } = setup();
  await openHit(app, { locator: { path: 'a.md', lines: [3, 4] } }, true);
  assert.deepEqual(opened, [{ kind: 'tab', file: 'a.md', state: { eState: { line: 3 } } }]);
});

test('a missing file opens nothing', async () => {
  const { app, opened } = setup();
  await openHit(app, { locator: { path: 'gone.md' } });
  assert.deepEqual(opened, []);
});
