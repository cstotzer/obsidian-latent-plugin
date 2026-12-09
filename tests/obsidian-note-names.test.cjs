// The note-names adapter (find-note design Q2, ADR 0012): the title from the file name, the aliases
// from the cached frontmatter as `parseFrontMatterAliases` reads them, no note read. The fake app
// pins what the adapter touches: `vault.getMarkdownFiles()`, `file.basename`, `file.path`,
// `metadataCache.getFileCache(file)?.frontmatter`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { parseFrontMatterAliases } = require('./helpers/obsidian-stub.cjs');

const { ObsidianNoteNames } = loadSource('adapters/obsidian/note-names.ts', { obsidian: { parseFrontMatterAliases } });

function app(notes) {
  const reads = [];
  const files = notes.map(({ path }) => ({ path, basename: path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, ''), extension: 'md' }));
  return {
    reads,
    vault: {
      getMarkdownFiles: () => files,
      read: () => { reads.push('read'); throw new Error('no note may be read'); },
      cachedRead: () => { reads.push('cachedRead'); throw new Error('no note may be read'); },
    },
    metadataCache: {
      getFileCache(file) {
        const note = notes.find((n) => n.path === file.path);
        return note.cache === undefined ? null : note.cache;
      },
    },
  };
}
const namesOf = (notes) => new ObsidianNoteNames(app(notes)).list();

test('the title is the file name without .md and the path is the vault path', () => {
  assert.deepEqual(namesOf([{ path: 'Projects/Plan.md', cache: {} }]), [{ path: 'Projects/Plan.md', title: 'Plan', aliases: [] }]);
});

test('aliases come as a list, in frontmatter order', () => {
  const [name] = namesOf([{ path: 'A.md', cache: { frontmatter: { aliases: ['Q3 roadmap', 'Plan B'] } } }]);
  assert.deepEqual(name.aliases, ['Q3 roadmap', 'Plan B']);
});

test('a comma text is one alias', () => {
  const [name] = namesOf([{ path: 'A.md', cache: { frontmatter: { aliases: 'One, Two' } } }]);
  assert.deepEqual(name.aliases, ['One, Two']);
});

test('the key is read in any case; `alias` alone is not read', () => {
  const [upper, lone] = namesOf([
    { path: 'A.md', cache: { frontmatter: { Aliases: ['Up'] } } },
    { path: 'B.md', cache: { frontmatter: { alias: 'Lone' } } },
  ]);
  assert.deepEqual(upper.aliases, ['Up']);
  assert.deepEqual(lone.aliases, []);
});

test('non-strings and blank aliases are dropped, the rest trimmed', () => {
  const [name] = namesOf([{ path: 'A.md', cache: { frontmatter: { aliases: [' Keep ', '', '   ', 7, null, 'Also'] } } }]);
  // The stand-in turns 7 into '7', as Obsidian's parser does for scalars; null and blanks are gone.
  assert.ok(name.aliases.includes('Keep') && name.aliases.includes('Also'));
  assert.ok(name.aliases.every((alias) => typeof alias === 'string' && alias === alias.trim() && alias !== ''));
});

test('a file without metadata, or without frontmatter, has no aliases', () => {
  const names = namesOf([{ path: 'A.md' }, { path: 'B.md', cache: {} }, { path: 'C.md', cache: { frontmatter: { title: 'x' } } }]);
  assert.deepEqual(names.map((name) => name.aliases), [[], [], []]);
});

test('only what the vault lists as Markdown, and no note is read', () => {
  const fake = app([{ path: 'A.md', cache: {} }, { path: 'B.md', cache: {} }]);
  const names = new ObsidianNoteNames(fake).list();
  assert.deepEqual(names.map((name) => name.path), ['A.md', 'B.md']);
  assert.deepEqual(fake.reads, []);
});
