// ObsidianNoteReader over a stub app (section-index design D1).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const { ObsidianNoteReader } = loadSource('adapters/obsidian/note-reader.ts', { obsidian: obsidianStub });

const pos = (line, offset, endLine, endOffset) => ({ start: { line, col: 0, offset }, end: { line: endLine, col: 0, offset: endOffset } });

function setup({ caches = {}, texts = {}, layoutReady = true } = {}) {
  const files = Object.keys(texts).map((path) => Object.assign(new obsidianStub.TFile(path), { basename: path.replace(/^.*\//, '').replace(/\.md$/, ''), stat: { ctime: 1, mtime: 5000, size: texts[path].length } }));
  const listeners = [];
  const layout = [];
  const registered = [];
  const reads = [];
  const app = {
    vault: {
      getMarkdownFiles: () => files,
      getAbstractFileByPath: (path) => files.find((file) => file.path === path) ?? null,
      cachedRead: async (file) => { reads.push(file.path); return texts[file.path]; },
    },
    metadataCache: {
      getFileCache: (file) => caches[file.path] ?? null,
      on: (name, callback) => { const ref = { name, callback }; listeners.push(ref); return ref; },
      offref: (ref) => { listeners.splice(listeners.indexOf(ref), 1); },
    },
    workspace: { layoutReady, onLayoutReady: (callback) => layout.push(callback) },
  };
  const reader = new ObsidianNoteReader({ app, register: (ref) => registered.push(ref) });
  return { reader, app, listeners, layout, registered, reads };
}

const CACHE = {
  frontmatter: { aliases: ['A', 'B'], tags: ['fm'] },
  frontmatterPosition: pos(0, 0, 2, 20),
  tags: [{ tag: '#inline' }],
  headings: [{ heading: 'Title', level: 2, position: pos(3, 21, 3, 29) }],
  sections: [
    { type: 'yaml', position: pos(0, 0, 2, 20) },
    { type: 'heading', position: pos(3, 21, 3, 29) },
    { type: 'paragraph', position: pos(5, 31, 5, 36) },
  ],
};

test('a note: title, aliases, tags, headings, blocks without yaml and heading, bodyStart', async () => {
  const { reader } = setup({ caches: { 'F/n.md': CACHE }, texts: { 'F/n.md': 'text' } });
  assert.deepEqual(await reader.read('F/n.md'), {
    kind: 'note',
    note: {
      path: 'F/n.md',
      stamp: { mtime: 5000, size: 4 },
      title: 'n',
      aliases: ['A', 'B'],
      tags: ['#inline', '#fm'],
      frontmatter: CACHE.frontmatter,
      text: 'text',
      headings: [{ text: 'Title', level: 2, line: 3, offset: 21, endOffset: 29 }],
      blocks: [{ type: 'paragraph', startLine: 5, endLine: 5, startOffset: 31, endOffset: 36 }],
      bodyStart: 20,
    },
  });
});

test('no frontmatter: bodyStart 0; an alias written as a string', async () => {
  const { reader } = setup({ caches: { 'a.md': {}, 'b.md': { frontmatter: { aliases: 'One, Two' } } }, texts: { 'a.md': 'x', 'b.md': 'y' } });
  const { note } = await reader.read('a.md');
  assert.equal(note.bodyStart, 0);
  assert.equal(note.frontmatter, null);
  assert.deepEqual([note.aliases, note.tags, note.headings, note.blocks], [[], [], [], []]);
  assert.deepEqual((await reader.read('b.md')).note.aliases, ['One', 'Two']);
});

test('no cache: no-metadata without reading the file; no file: missing', async () => {
  const { reader, reads } = setup({ texts: { 'a.md': 'x' } });
  assert.deepEqual(await reader.read('a.md'), { kind: 'no-metadata' });
  assert.deepEqual(await reader.read('gone.md'), { kind: 'missing' });
  assert.deepEqual(reads, []);
});

test('metadata is ready only with the layout ready and a cache for every Markdown file', () => {
  assert.equal(setup({ caches: { 'a.md': {} }, texts: { 'a.md': '' } }).reader.metadataReady(), true);
  assert.equal(setup({ caches: { 'a.md': {} }, texts: { 'a.md': '', 'b.md': '' } }).reader.metadataReady(), false);
  assert.equal(setup({ caches: { 'a.md': {} }, texts: { 'a.md': '' }, layoutReady: false }).reader.metadataReady(), false);
});

test('the resolved listener is registered with the plugin and stops when removed', () => {
  const { reader, listeners, registered, layout } = setup();
  let calls = 0;
  const stop = reader.onMetadataResolved(() => calls++);
  assert.deepEqual(registered.map((ref) => ref.name), ['resolved']);
  assert.equal(layout.length, 0);
  listeners[0].callback();
  stop();
  assert.equal(listeners.length, 0);
  assert.equal(calls, 1);
});

test('asked before the layout is ready, the listener also hears the layout', () => {
  const { reader, app, layout } = setup({ layoutReady: false });
  let calls = 0;
  reader.onMetadataResolved(() => calls++);
  app.workspace.layoutReady = true;
  layout[0]();
  assert.equal(calls, 1);
});

test('the stamp comes from the file stat without a read; null for a missing file', () => {
  const { reader, reads } = setup({ texts: { 'a.md': 'abc' } });
  assert.deepEqual(reader.stamp('a.md'), { mtime: 5000, size: 3 });
  assert.equal(reader.stamp('gone.md'), null);
  assert.deepEqual(reads, []);
});

test('the content carries the stamp taken before the read', async () => {
  const { reader, app } = setup({ caches: { 'a.md': {} }, texts: { 'a.md': 'abc' } });
  const cachedRead = app.vault.cachedRead;
  app.vault.cachedRead = async (file) => {
    file.stat = { ctime: 1, mtime: 9999, size: 99 };
    return cachedRead(file);
  };
  assert.deepEqual((await reader.read('a.md')).note.stamp, { mtime: 5000, size: 3 });
});
