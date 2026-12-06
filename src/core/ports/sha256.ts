// Sha256Factory port (embedding-model, design D4): an incremental SHA-256, so a file is hashed
// part by part and never held whole. Adapter: src/adapters/embedding/sha256.ts.

export interface Sha256 {
  update(bytes: Uint8Array): void;
  /** The digest as lowercase hex; call once, after the last update. */
  hex(): string;
}

export interface Sha256Factory {
  create(): Sha256;
}
