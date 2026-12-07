// IndexIdStore port (index-store design D4, ADR 0006): the random id that names this vault's
// database on this device. Per device and per vault, never synced. The adapter is
// src/adapters/obsidian/index-id.ts.

export interface IndexIdStore {
  /** The stored id; null when this device has no index for the vault. */
  get(): string | null;
  /** Makes a new random id, saves and returns it. */
  create(): string;
  clear(): void;
}
