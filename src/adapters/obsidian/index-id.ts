// IndexIdStore over Obsidian's vault-specific local storage (index-store design D4, ADR 0006):
// per device and per vault, never synced, never in data.json.

import type { App } from 'obsidian';
import type { IndexIdStore } from '../../core/ports/index-id';

const KEY = 'latent-index-id';

export class ObsidianIndexId implements IndexIdStore {
  constructor(private readonly app: Pick<App, 'loadLocalStorage' | 'saveLocalStorage'>) {}

  get(): string | null {
    const stored: unknown = this.app.loadLocalStorage(KEY);
    return typeof stored === 'string' && stored !== '' ? stored : null;
  }

  create(): string {
    const id = crypto.randomUUID();
    this.app.saveLocalStorage(KEY, id);
    return id;
  }

  clear(): void {
    this.app.saveLocalStorage(KEY, null);
  }
}
