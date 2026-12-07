// DeviceIndexing over Obsidian's vault-specific local storage (index-sync design D7, ADR 0007):
// per device and per vault, never synced, never in data.json. Logs nothing.
//
// The value is stored as the text `on` or `off`: Obsidian's `saveLocalStorage` removes the key for
// any falsy value, so a stored `false` would read back as "not set" (index-sync VERIFY-1).

import type { App } from 'obsidian';
import type { DeviceIndexing } from '../../core/ports/device-indexing';

const KEY = 'latent-index-on-this-device';
const ON = 'on';
const OFF = 'off';

export class ObsidianDeviceIndexing implements DeviceIndexing {
  constructor(private readonly app: Pick<App, 'loadLocalStorage' | 'saveLocalStorage'>) {}

  get(): boolean | null {
    const stored: unknown = this.app.loadLocalStorage(KEY);
    return stored === ON ? true : stored === OFF ? false : null;
  }

  set(on: boolean): void {
    this.app.saveLocalStorage(KEY, on ? ON : OFF);
  }
}
