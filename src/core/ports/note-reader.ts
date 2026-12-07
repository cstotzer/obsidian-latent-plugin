// NoteReader port (section-index design D1): the text of one note with what Obsidian's metadata
// cache knows about it. The one place a note's text is read; the vault index calls it only after
// the index scope said yes. The adapter is src/adapters/obsidian/note-reader.ts.

export interface NoteHeading {
  readonly text: string;
  readonly level: number;
  /** 0-based. */
  readonly line: number;
  readonly offset: number;
  readonly endOffset: number;
}

export interface NoteBlock {
  /** Obsidian's section type: `paragraph`, `list`, `code`, … */
  readonly type: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly startOffset: number;
  readonly endOffset: number;
}

/** What tells whether a note changed, without reading it (index-store design D7). */
export interface NoteStamp {
  readonly mtime: number;
  readonly size: number;
}

export interface NoteContent {
  readonly path: string;
  /** The stamp of the file, taken immediately before its text was read. */
  readonly stamp: NoteStamp;
  /** The file name without extension. */
  readonly title: string;
  readonly aliases: readonly string[];
  /** As Obsidian gives them, with `#`. */
  readonly tags: readonly string[];
  readonly frontmatter: Readonly<Record<string, unknown>> | null;
  readonly text: string;
  /** In document order. */
  readonly headings: readonly NoteHeading[];
  /** In document order, without the frontmatter and heading blocks. */
  readonly blocks: readonly NoteBlock[];
  /** The offset after the frontmatter; 0 without frontmatter. */
  readonly bodyStart: number;
}

export type NoteRead =
  | { readonly kind: 'note'; readonly note: NoteContent }
  /** Obsidian has no metadata for the note yet; it was not read. */
  | { readonly kind: 'no-metadata' }
  /** There is no such file any more. */
  | { readonly kind: 'missing' };

export interface NoteReader {
  /** True once the layout is ready and every Markdown file has a metadata cache entry. */
  metadataReady(): boolean;
  /** Calls `listener` on Obsidian's next `resolved`; the result stops listening. */
  onMetadataResolved(listener: () => void): () => void;
  /** The note's modification time and size, without a read; null when there is no such file. */
  stamp(path: string): NoteStamp | null;
  /** Reads one note; rejects only on a read error. */
  read(path: string): Promise<NoteRead>;
}
