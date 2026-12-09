// NoteNames port (find-note design Q2): the names a note answers to, from Obsidian's file list and
// metadata cache, without reading any note. The index scope is not asked here; the caller decides
// which of the notes it gets back may be seen. The adapter is src/adapters/obsidian/note-names.ts.

export interface NoteName {
  readonly path: string;
  /** The file name without `.md`. */
  readonly title: string;
  /** As Obsidian reads them; empty while the note's metadata is not read yet. */
  readonly aliases: readonly string[];
}

export interface NoteNames {
  /** Every Markdown note of the vault; no note content. */
  list(): NoteName[];
}
