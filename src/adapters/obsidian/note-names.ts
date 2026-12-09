// NoteNames over Obsidian's file list and metadata cache (find-note design Q2, ADR 0012): the title
// is the file name without `.md`, the aliases are the frontmatter's as `parseFrontMatterAliases`
// reads them (a list or a comma text), trimmed, non-empty strings only. The only place that uses
// `parseFrontMatterAliases` for a name lookup. A file without cached metadata has no aliases. No note
// is read and nothing is logged.

import { parseFrontMatterAliases, type App } from 'obsidian';
import type { NoteName, NoteNames } from '../../core/ports/note-names';

export class ObsidianNoteNames implements NoteNames {
  constructor(private readonly app: Pick<App, 'vault' | 'metadataCache'>) {}

  list(): NoteName[] {
    const { vault, metadataCache } = this.app;
    return vault.getMarkdownFiles().map((file) => {
      const frontmatter = metadataCache.getFileCache(file)?.frontmatter ?? null;
      const aliases = (parseFrontMatterAliases(frontmatter) ?? [])
        .filter((alias): alias is string => typeof alias === 'string')
        .map((alias) => alias.trim())
        .filter((alias) => alias !== '');
      return { path: file.path, title: file.basename, aliases };
    });
  }
}
