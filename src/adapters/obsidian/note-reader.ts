// NoteReader over Obsidian's vault and metadata cache (section-index design D1): the text through
// `cachedRead`, headings and block positions from the cache, so the index has Obsidian's own view of
// a note. "Metadata ready" uses only documented names.

import { TFile, getAllTags, parseFrontMatterAliases, type App, type EventRef } from 'obsidian';
import type { NoteRead, NoteReader, NoteStamp } from '../../core/ports/note-reader';

export interface ObsidianNoteReaderDeps {
  readonly app: Pick<App, 'vault' | 'metadataCache' | 'workspace'>;
  /** Ties an event to the plugin's lifetime (`registerEvent`). */
  register(ref: EventRef): void;
}

const stampOf = (file: TFile): NoteStamp => ({ mtime: file.stat.mtime, size: file.stat.size });

export class ObsidianNoteReader implements NoteReader {
  constructor(private readonly deps: ObsidianNoteReaderDeps) {}

  metadataReady(): boolean {
    const { vault, metadataCache, workspace } = this.deps.app;
    return workspace.layoutReady && vault.getMarkdownFiles().every((file) => metadataCache.getFileCache(file) !== null);
  }

  onMetadataResolved(listener: () => void): () => void {
    const { metadataCache, workspace } = this.deps.app;
    let listening = true;
    const ref = metadataCache.on('resolved', () => {
      if (listening) listener();
    });
    this.deps.register(ref);
    // Asked before the layout was ready: `resolved` may not fire again once it is.
    if (!workspace.layoutReady) {
      workspace.onLayoutReady(() => {
        if (listening && this.metadataReady()) listener();
      });
    }
    return () => {
      listening = false;
      metadataCache.offref(ref);
    };
  }

  stamp(path: string): NoteStamp | null {
    const file = this.deps.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile ? stampOf(file) : null;
  }

  async read(path: string): Promise<NoteRead> {
    const { vault, metadataCache } = this.deps.app;
    const file = vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return { kind: 'missing' };
    const cache = metadataCache.getFileCache(file);
    if (!cache) return { kind: 'no-metadata' };
    // Before the read: an edit during it gives a newer stamp and is read at the next build.
    const stamp = stampOf(file);
    const text = await vault.cachedRead(file);
    const frontmatter = cache.frontmatter ?? null;
    return {
      kind: 'note',
      note: {
        path,
        stamp,
        title: file.basename,
        aliases: parseFrontMatterAliases(frontmatter) ?? [],
        tags: getAllTags(cache) ?? [],
        frontmatter,
        text,
        headings: (cache.headings ?? []).map((heading) => ({
          text: heading.heading,
          level: heading.level,
          line: heading.position.start.line,
          offset: heading.position.start.offset,
          endOffset: heading.position.end.offset,
        })),
        blocks: (cache.sections ?? [])
          .filter((section) => section.type !== 'yaml' && section.type !== 'heading')
          .map((section) => ({
            type: section.type,
            startLine: section.position.start.line,
            endLine: section.position.end.line,
            startOffset: section.position.start.offset,
            endOffset: section.position.end.offset,
          })),
        bodyStart: cache.frontmatterPosition?.end.offset ?? 0,
      },
    };
  }
}
