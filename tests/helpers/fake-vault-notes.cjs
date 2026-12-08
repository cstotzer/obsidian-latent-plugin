// A fake VaultNotes (src/core/ports/vault-notes.ts) over a list of notes: `{ path, tags, frontmatter }`,
// or `{ path, unread: true }` for a note whose metadata Obsidian has not read yet. `factsCalls` counts reads.
function fakeVaultNotes(notes = []) {
  const vault = {
    notes,
    factsCalls: 0,
    markdownPaths: () => vault.notes.filter((note) => note.path.toLowerCase().endsWith('.md')).map((note) => note.path),
    exists: (path) => vault.notes.some((note) => note.path === path),
    facts(path) {
      vault.factsCalls++;
      const note = vault.notes.find((candidate) => candidate.path === path);
      if (!note || note.unread) return null;
      return { path, tags: note.tags ?? [], frontmatter: note.frontmatter ?? null };
    },
  };
  return vault;
}

module.exports = { fakeVaultNotes };
