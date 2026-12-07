// DeviceIndexing over Obsidian's vault-specific local storage (index-sync design D7, ADR 0007):
// per device and per vault, never synced, never in data.json. Logs nothing.

import type { App } from 'obsidian';
import type { DeviceIndexing } from '../../core/ports/device-indexing';

const KEY = 'latent-index-on-this-device';

export class ObsidianDeviceIndexing implements DeviceIndexing {
  constructor(private readonly app: Pick<App, 'loadLocalStorage' | 'saveLocalStorage'>) {}

  get(): boolean | null {
    const stored: unknown = this.app.loadLocalStorage(KEY);
    return typeof stored === 'boolean' ? stored : null;
  }

  set(on: boolean): void {
    this.app.saveLocalStorage(KEY, on);
  }
}
