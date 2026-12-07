// VaultEvents over Obsidian's vault and metadata cache (index-sync design D3): Markdown files only.
// A folder rename is expanded into one rename per note under it, so a move works whether or not
// Obsidian also reports the files; a second move of the same note finds nothing and does nothing.
// Logs nothing.

import { TFile, TFolder, type App, type EventRef, type TAbstractFile } from 'obsidian';
import type { VaultEvent, VaultEvents } from '../../core/ports/vault-events';

export interface ObsidianVaultEventsDeps {
  readonly app: Pick<App, 'vault' | 'metadataCache'>;
  /** Ties an event to the plugin's lifetime (`registerEvent`). */
  register(ref: EventRef): void;
}

const isMarkdownPath = (path: string): boolean => path.toLowerCase().endsWith('.md');

const isNote = (file: unknown): file is TFile => file instanceof TFile && file.extension.toLowerCase() === 'md';

/** Every note under a folder, in the order of the children. */
function notesUnder(folder: TFolder): TFile[] {
  return folder.children.flatMap((child) => (child instanceof TFolder ? notesUnder(child) : isNote(child) ? [child] : []));
}

export class ObsidianVaultEvents implements VaultEvents {
  constructor(private readonly deps: ObsidianVaultEventsDeps) {}

  subscribe(listener: (event: VaultEvent) => void): () => void {
    const { vault, metadataCache } = this.deps.app;
    let listening = true;
    const send = (event: VaultEvent): void => {
      if (listening) listener(event);
    };
    const changed = (file: TAbstractFile): void => {
      if (isNote(file)) send({ kind: 'changed', path: file.path });
    };
    const deleted = (file: TAbstractFile): void => {
      if (isNote(file)) send({ kind: 'deleted', path: file.path });
    };
    const renamed = (file: TAbstractFile, oldPath: string): void => {
      if (file instanceof TFolder) {
        for (const note of notesUnder(file)) {
          send({ kind: 'renamed', path: note.path, oldPath: `${oldPath}${note.path.slice(file.path.length)}` });
        }
      } else if (isNote(file)) {
        send(isMarkdownPath(oldPath) ? { kind: 'renamed', path: file.path, oldPath } : { kind: 'changed', path: file.path });
      } else if (isMarkdownPath(oldPath)) {
        send({ kind: 'deleted', path: oldPath });
      }
    };
    const vaultRefs = [
      vault.on('create', changed),
      vault.on('modify', changed),
      vault.on('delete', deleted),
      vault.on('rename', renamed),
    ];
    const metadataRef = metadataCache.on('changed', changed);
    for (const ref of [...vaultRefs, metadataRef]) this.deps.register(ref);
    return () => {
      listening = false;
      for (const ref of vaultRefs) vault.offref(ref);
      metadataCache.offref(metadataRef);
    };
  }
}
