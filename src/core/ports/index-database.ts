// IndexDatabases port (index-store design D2, ADR 0006): the saved index on this device, one
// database per vault with one manifest and a record per bucket. The adapter is
// src/adapters/index-db/idb-index-database.ts. No call rejects: a failure is a `StorageResult`.

import type { BucketRecord, Manifest } from '../vault-index/persisted';

export type StorageFailure = 'quota' | 'aborted' | 'blocked' | 'unavailable' | 'other';

export type StorageResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: StorageFailure };

export interface IndexDatabases {
  /** Opens (and on first use creates) the database `latent-index-<id>`. */
  open(id: string): Promise<StorageResult<IndexDatabase>>;
  /** Deletes the database; ok also when it never existed. */
  delete(id: string): Promise<StorageResult<void>>;
  /** Asks the browser once to keep this origin's storage (navigator.storage.persist). */
  persist(): Promise<void>;
}

export interface IndexDatabase {
  readManifest(): Promise<StorageResult<Manifest | null>>;
  /** One bucket record; null when the database holds none for that number. */
  readBucket(bucket: number): Promise<StorageResult<BucketRecord | null>>;
  /**
   * One readwrite transaction over both stores: when `replaceAll`, the buckets are cleared first;
   * then each record is put (an empty one is deleted), and the manifest is put last. Resolves after
   * the transaction completed; a failure leaves the database as it was.
   */
  write(change: {
    readonly buckets: readonly BucketRecord[];
    readonly replaceAll: boolean;
    readonly manifest: Manifest;
  }): Promise<StorageResult<void>>;
  close(): void;
}
