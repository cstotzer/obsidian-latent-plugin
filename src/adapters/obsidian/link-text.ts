// LinkText over Obsidian's metadata cache (public-api design D4). The note part is the shortest name
// unique in the whole vault, made with the vault root as source, so it resolves the same from any
// note. The heading part is the section's last heading, or every heading of its path when the last
// one's text repeats in the note (Obsidian compares headings without case).

import { TFile, stripHeadingForLink, type App } from 'obsidian';
import type { LinkText } from '../../core/ports/link-text';

const comparable = (heading: string): string => stripHeadingForLink(heading).toLowerCase();

export class ObsidianLinkText implements LinkText {
  constructor(private readonly app: Pick<App, 'vault' | 'metadataCache'>) {}

  linkText(path: string, headings?: readonly string[]): string {
    const file = this.app.vault.getAbstractFileByPath(path);
    // Removed since it was found.
    if (!(file instanceof TFile)) return path.replace(/\.md$/i, '');
    const note = this.app.metadataCache.fileToLinktext(file, '', true);
    const last = headings?.[headings.length - 1];
    if (headings === undefined || last === undefined) return note;
    const wanted = comparable(last);
    const same = (this.app.metadataCache.getFileCache(file)?.headings ?? []).filter((held) => comparable(held.heading) === wanted);
    const parts = (same.length === 1 ? [last] : headings).map((heading) => stripHeadingForLink(heading)).filter((part) => part !== '');
    return [note, ...parts].join('#');
  }
}
