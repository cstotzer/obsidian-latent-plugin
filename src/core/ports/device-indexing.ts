// DeviceIndexing port (index-sync design D7, ADR 0007): the user's "Index on this device" choice,
// per device and per vault. Core decides the default. The adapter is
// src/adapters/obsidian/device-indexing.ts.

export interface DeviceIndexing {
  /** The stored choice; null while the user has made none. */
  get(): boolean | null;
  set(on: boolean): void;
}
