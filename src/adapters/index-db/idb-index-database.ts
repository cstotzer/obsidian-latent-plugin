// IndexDatabases over IndexedDB (index-store design D2, D3, D5; ADR 0006): one database
// `latent-index-<id>` per vault, version 1, two stores with out-of-line keys: `manifest` (the key
// 'manifest') and `buckets` (the bucket number). A write is one transaction with the manifest put
// last, so a reload leaves the old index or the new one. No call rejects; this is where an
// IndexedDB error becomes a `StorageResult`, with a debug line that holds no record contents.
// No obsidian here.

import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Log } from '../../core/diagnostics/logger';
import type { IndexDatabase, IndexDatabases, StorageFailure, StorageResult } from '../../core/ports/index-database';
import type { BucketRecord, Manifest } from '../../core/vault-index/persisted';

export const DATABASE_VERSION = 1;
export const databaseName = (id: string): string => `latent-index-${id}`;

interface IndexSchema extends DBSchema {
  manifest: { key: string; value: Manifest };
  buckets: { key: number; value: BucketRecord };
}

type Operation = 'open' | 'read' | 'write' | 'delete';
type StoreName = 'manifest' | 'buckets' | 'none';

/** The part of `navigator.storage` the adapter uses. */
export interface StorageManagerLike {
  persist?: () => Promise<boolean>;
}

export interface IdbIndexDatabasesOptions {
  readonly log: Log;
  readonly storage?: StorageManagerLike;
  /** `openDB` of `idb`; tests wrap it to force failures. */
  readonly open?: typeof openDB;
}

const nameOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : typeof error;

const FAILURES: Readonly<Record<string, StorageFailure>> = {
  QuotaExceededError: 'quota',
  AbortError: 'aborted',
  BlockedError: 'blocked',
  InvalidStateError: 'unavailable',
  UnknownError: 'unavailable',
  NotSupportedError: 'unavailable',
};

const success = <T>(value: T): StorageResult<T> => ({ ok: true, value });

export class IdbIndexDatabases implements IndexDatabases {
  constructor(private readonly options: IdbIndexDatabasesOptions) {}

  async open(id: string): Promise<StorageResult<IndexDatabase>> {
    if (typeof indexedDB === 'undefined') return this.failed('open', 'none', { name: 'NotSupportedError' });
    const open = this.options.open ?? openDB;
    try {
      const db = await new Promise<IDBPDatabase<IndexSchema>>((resolve, reject) => {
        let blocked = false;
        open<IndexSchema>(databaseName(id), DATABASE_VERSION, {
          upgrade(upgrading) {
            upgrading.createObjectStore('manifest');
            upgrading.createObjectStore('buckets');
          },
          blocked() {
            blocked = true;
            reject(Object.assign(new Error('blocked'), { name: 'BlockedError' }));
          },
        }).then((opened) => {
          // Too late: the caller has its answer, so the connection must not stay open.
          if (blocked) opened.close();
          else resolve(opened);
        }, reject);
      });
      return success(this.database(db));
    } catch (error) {
      return this.failed('open', 'none', error);
    }
  }

  async delete(id: string): Promise<StorageResult<void>> {
    if (typeof indexedDB === 'undefined') return this.failed('delete', 'none', { name: 'NotSupportedError' });
    try {
      await new Promise<void>((resolve, reject) => {
        deleteDB(databaseName(id), {
          blocked: () => reject(Object.assign(new Error('blocked'), { name: 'BlockedError' })),
        }).then(resolve, reject);
      });
      return success(undefined);
    } catch (error) {
      return this.failed('delete', 'none', error);
    }
  }

  async persist(): Promise<void> {
    const { log, storage } = this.options;
    let persisted: boolean | 'unsupported' = 'unsupported';
    try {
      if (typeof storage?.persist === 'function') persisted = await storage.persist();
    } catch {
      persisted = 'unsupported';
    }
    log.info('Index storage persistence', { persisted });
  }

  private database(db: IDBPDatabase<IndexSchema>): IndexDatabase {
    return {
      readManifest: async () => {
        try {
          return success((await db.get('manifest', 'manifest')) ?? null);
        } catch (error) {
          return this.failed('read', 'manifest', error);
        }
      },
      readBucket: async (bucket) => {
        try {
          return success((await db.get('buckets', bucket)) ?? null);
        } catch (error) {
          return this.failed('read', 'buckets', error);
        }
      },
      write: (change) => this.write(db, change),
      close: () => db.close(),
    };
  }

  private async write(
    db: IDBPDatabase<IndexSchema>,
    change: Parameters<IndexDatabase['write']>[0],
  ): Promise<StorageResult<void>> {
    let store: StoreName = 'none';
    let requestError: unknown;
    let transaction;
    try {
      transaction = db.transaction(['manifest', 'buckets'], 'readwrite');
      // The requests are only queued here; the transaction's end says whether they happened.
      const queued = (request: Promise<unknown>): void => {
        request.catch((error: unknown) => {
          requestError ??= error;
        });
      };
      const done = transaction.done;
      done.catch(() => {});
      store = 'buckets';
      const buckets = transaction.objectStore('buckets');
      if (change.replaceAll) queued(buckets.clear());
      for (const record of change.buckets) {
        queued(record.notes.length === 0 ? buckets.delete(record.bucket) : buckets.put(record, record.bucket));
      }
      store = 'manifest';
      queued(transaction.objectStore('manifest').put(change.manifest, 'manifest'));
      store = 'none';
      await done;
      return success(undefined);
    } catch (error) {
      // A put that threw leaves the earlier ones queued: abort, or they would be committed alone.
      try {
        transaction?.abort();
      } catch {
        // Already finished.
      }
      return this.failed('write', store, transaction?.error ?? (store === 'none' ? (requestError ?? error) : error));
    }
  }

  private failed(operation: Operation, store: StoreName, error: unknown): { readonly ok: false; readonly failure: StorageFailure } {
    const name = nameOf(error);
    this.options.log.debug('Index database request failed', { operation, store, name });
    return { ok: false, failure: FAILURES[name] ?? 'other' };
  }
}
