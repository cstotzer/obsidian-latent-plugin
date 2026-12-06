// ExcludedFiles port (index-scope design D5): Obsidian's "Excluded files". The adapter is
// src/adapters/obsidian/excluded-files.ts; the calls behind it are undocumented, so it answers
// 'unavailable' instead of guessing when it cannot read them.

export interface ExcludedFiles {
  /** Whether Obsidian excludes the path, read live; 'unavailable' when Obsidian's list cannot be read. */
  check(path: string): boolean | 'unavailable';
  /** Whether this Obsidian lets the list be read at all. */
  available(): boolean;
  /** Calls `listener` when Obsidian reports a change of its list (where it reports one); the result removes it. */
  onChange(listener: () => void): () => void;
}
