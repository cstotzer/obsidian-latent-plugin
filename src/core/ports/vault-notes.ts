// VaultNotes port (index-scope design D1, D8): the Markdown notes of the vault and what the scope
// rules may read of one. No note content: tags and frontmatter come from Obsidian's metadata
// cache. The adapter is src/adapters/obsidian/vault-notes.ts.

import type { NoteFacts } from '../index-scope/decide';

export interface VaultNotes {
  /** The vault paths of all Markdown notes. */
  markdownPaths(): string[];
  /** The facts of one note, or null while its metadata is not read yet (or the path is no note). */
  facts(path: string): NoteFacts | null;
  /** Whether there is a file at the path now. */
  exists(path: string): boolean;
}
