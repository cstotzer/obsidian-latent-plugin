// VaultNotes over Obsidian's vault and metadata cache (index-scope design D8). Only the cache is
// read: tags (frontmatter and inline, `#` kept) and the frontmatter object, never a note's content.

import { TFile, getAllTags, type App } from 'obsidian';
import type { NoteFacts } from '../../core/index-scope/decide';
import type { VaultNotes } from '../../core/ports/vault-notes';

export class ObsidianVaultNotes implements VaultNotes {
  constructor(private readonly app: Pick<App, 'vault' | 'metadataCache'>) {}

  markdownPaths(): string[] {
    return this.app.vault.getMarkdownFiles().map((file) => file.path);
  }

  exists(path: string): boolean {
    return this.app.vault.getAbstractFileByPath(path) instanceof TFile;
  }

  facts(path: string): NoteFacts | null {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return null;
    const cache = this.app.metadataCache.getFileCache(file);
    if (!cache) return null;
    return { path, tags: getAllTags(cache) ?? [], frontmatter: cache.frontmatter ?? null };
  }
}
