// The vault adapter (index-scope design D8): paths of the Markdown notes, and a note's facts from
// the metadata cache; null while the cache has nothing for the note.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const { ObsidianVaultNotes } = loadSource('adapters/obsidian/vault-notes.ts', { obsidian: obsidianStub });
const { TFile } = obsidianStub;

function app({ files = [], caches = {}, folders = [] } = {}) {
  const byPath = new Map(files.map((path) => [path, new TFile(path)]));
  return {
    vault: {
      getMarkdownFiles: () => [...byPath.values()].filter((file) => file.path.endsWith('.md')),
      getAbstractFileByPath: (path) => byPath.get(path) ?? (folders.includes(path) ? { path, children: [] } : null),
    },
    metadataCache: { getFileCache: (file) => caches[file.path] ?? null },
  };
}

test('markdownPaths lists the paths of the Markdown notes only', () => {
  const notes = new ObsidianVaultNotes(app({ files: ['a.md', 'B/c.md', 'B/d.pdf'] }));
  assert.deepEqual(notes.markdownPaths(), ['a.md', 'B/c.md']);
});

test('facts: tags with # (frontmatter and inline) and the frontmatter object', () => {
  const caches = { 'a.md': { tags: [{ tag: '#inline' }], frontmatter: { tags: ['fm'], status: 'done' } } };
  const notes = new ObsidianVaultNotes(app({ files: ['a.md'], caches }));
  assert.deepEqual(notes.facts('a.md'), { path: 'a.md', tags: ['#inline', '#fm'], frontmatter: { tags: ['fm'], status: 'done' } });
});

test('facts: no tags and no frontmatter give an empty list and null', () => {
  const notes = new ObsidianVaultNotes(app({ files: ['a.md'], caches: { 'a.md': {} } }));
  assert.deepEqual(notes.facts('a.md'), { path: 'a.md', tags: [], frontmatter: null });
});

test('facts: null while the metadata is not read, for a folder and for an unknown path', () => {
  const notes = new ObsidianVaultNotes(app({ files: ['a.md'], folders: ['F'] }));
  assert.equal(notes.facts('a.md'), null, 'getFileCache gives null');
  assert.equal(notes.facts('F'), null, 'a folder is no note');
  assert.equal(notes.facts('missing.md'), null);
});

test('exists: a file at the path, not a folder and not a path without a file', () => {
  const notes = new ObsidianVaultNotes(app({ files: ['a.md'], folders: ['F.md'] }));
  assert.equal(notes.exists('a.md'), true, 'also while its metadata is not read');
  assert.equal(notes.exists('F.md'), false);
  assert.equal(notes.exists('gone.md'), false);
});
