// ModelFileStore port (embedding-model, ADR 0003, design D6; model-download design D3): where
// model and runtime files are kept. A file is complete only after `commit`; an interrupted write
// leaves a partial (the parts stored so far, each stored with the partial record in one step)
// that a later write can continue. The adapter is src/adapters/embedding/idb-model-store.ts
// (IndexedDB).

import type { ModelFile } from '../embedding/catalog';

/** What a partial file already holds. */
export interface StoredParts {
  /** How many parts are stored. */
  readonly chunks: number;
  /** Their length together, in bytes. */
  readonly bytes: number;
}

export interface ModelFileWriter {
  /** What an earlier write left for the file: zeros for a new file. */
  readonly stored: StoredParts;
  /** Reads one stored part, so it can be hashed again; rejects when it cannot be read. */
  readStoredChunk(index: number): Promise<ArrayBuffer>;
  /** Stores the next part of the file, together with the partial record, in one step. */
  append(chunk: ArrayBuffer): Promise<void>;
  /** Marks the file complete and drops the partial record; called only after the size and checksum checks passed. */
  commit(): Promise<void>;
  /** Deletes the parts and the partial record (a mismatch, or a partial that does not check out). */
  discard(): Promise<void>;
  /** Ends the write and keeps the parts for a later download (cancel, a failed address, unload). */
  release(): Promise<void>;
}

/** The bytes the cache holds for some files. */
export interface StoreUsage {
  /** Bytes of the files that are complete. */
  readonly complete: number;
  /** Bytes of the parts stored for files that are not complete. */
  readonly partial: number;
}

export interface ModelFileStore {
  /** True when the file is stored complete (a record and every chunk). */
  isComplete(file: ModelFile): Promise<boolean>;
  /**
   * Starts a write. With a partial record the writer continues it (`stored`); without one, any
   * chunks an interrupted version 1 write left for the file are deleted first.
   */
  beginWrite(file: ModelFile): Promise<ModelFileWriter>;
  /** Deletes the file, its partial record and its chunks. */
  remove(file: ModelFile): Promise<void>;
  /** The bytes stored for the given files, complete and partial. */
  usage(files: readonly ModelFile[]): Promise<StoreUsage>;
  /** Asks the browser not to evict the storage, and logs the answer; nothing depends on it. */
  persist(): Promise<void>;
}
