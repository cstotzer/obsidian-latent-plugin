// ModelFileStore port (embedding-model, ADR 0003, design D6): where complete model and runtime
// files are kept. A file is complete only after `commit`; an interrupted write leaves nothing
// that counts. The adapter is src/adapters/embedding/idb-model-store.ts (IndexedDB).

import type { ModelFile } from '../embedding/catalog';

export interface ModelFileWriter {
  /** Stores the next part of the file. */
  append(chunk: ArrayBuffer): Promise<void>;
  /** Marks the file complete; called only after the size and checksum checks passed. */
  commit(): Promise<void>;
  /** Deletes everything staged for the file. */
  abort(): Promise<void>;
}

export interface ModelFileStore {
  /** True when the file is stored complete (a record and every chunk). */
  isComplete(file: ModelFile): Promise<boolean>;
  /** Starts a write; whatever an earlier interrupted write left for the file is deleted first. */
  beginWrite(file: ModelFile): Promise<ModelFileWriter>;
  /** Deletes the file and its chunks. */
  remove(file: ModelFile): Promise<void>;
  /** Asks the browser not to evict the storage, and logs the answer; nothing depends on it. */
  persist(): Promise<void>;
}
