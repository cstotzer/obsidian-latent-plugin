// ModelFileStore over IndexedDB (embedding-model, ADR 0003, design D6), plus the read side the
// worker uses. Database `latent-model-cache`, version 2, three stores: `files` (key: the file's
// SHA-256; value: its record), `chunks` (key: [sha256, index]; value: a Blob of up to 8 MiB) and
// `partials` (key: the SHA-256; value: how much of an unfinished file is stored; model-download
// design D3). Entries are keyed by checksum, so a new model or runtime never collides with an old
// one and two vaults share one copy. A file is complete only with a record and all its chunks. A
// part and the partial record are stored in one transaction, so a reload between two parts leaves
// a partial that matches its chunks.
//
// This file runs on the main thread (the store) and in the worker (the read side): it imports
// neither obsidian nor the runtime libraries (ADR 0003).

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Log } from '../../core/diagnostics/logger';
import type { ModelFile } from '../../core/embedding/catalog';
import type { ModelFileStore, ModelFileWriter, StoreUsage } from '../../core/ports/model-file-store';

export const DATABASE_NAME = 'latent-model-cache';
export const DATABASE_VERSION = 2;

interface FileRecord {
  sha256: string;
  size: number;
  chunkCount: number;
  path: string;
  completedAt: number;
}

interface PartialRecord {
  sha256: string;
  size: number;
  chunkCount: number;
  bytesStored: number;
  updatedAt: number;
}

interface CacheSchema extends DBSchema {
  files: { key: string; value: FileRecord };
  chunks: { key: [string, number]; value: Blob };
  partials: { key: string; value: PartialRecord };
}

type Database = IDBPDatabase<CacheSchema>;

/** The part of `navigator.storage` the store uses. */
export interface StorageManagerLike {
  persist?: () => Promise<boolean>;
}

export interface IdbModelStoreOptions {
  log?: Log;
  storage?: StorageManagerLike;
  now?: () => number;
}

const chunkRange = (sha256: string): IDBKeyRange => IDBKeyRange.bound([sha256, 0], [sha256, Infinity]);

export class IdbModelStore implements ModelFileStore {
  private opened: Promise<Database> | null = null;
  private readonly log: Log | undefined;
  private readonly storage: StorageManagerLike | undefined;
  private readonly now: () => number;

  constructor(options: IdbModelStoreOptions = {}) {
    this.log = options.log;
    this.storage = options.storage;
    this.now = options.now ?? (() => Date.now());
  }

  private database(): Promise<Database> {
    const log = this.log;
    this.opened ??= openDB<CacheSchema>(DATABASE_NAME, DATABASE_VERSION, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          db.createObjectStore('files');
          db.createObjectStore('chunks');
        }
        if (oldVersion < 2) db.createObjectStore('partials');
        if (oldVersion > 0) log?.info('Model cache upgraded', { from: oldVersion, to: DATABASE_VERSION });
      },
    }).catch((error: unknown) => {
      this.opened = null; // the next call tries again
      throw error;
    });
    return this.opened;
  }

  /** Closes the connection; the next call opens it again. */
  async close(): Promise<void> {
    const opened = this.opened;
    this.opened = null;
    if (opened) (await opened).close();
  }

  async isComplete(file: ModelFile): Promise<boolean> {
    const db = await this.database();
    const record = await db.get('files', file.sha256);
    if (!record) return false;
    const stored = await db.count('chunks', chunkRange(file.sha256));
    if (stored === record.chunkCount && record.chunkCount > 0) return true;
    // A record with a missing chunk is not complete: remove it so the file downloads again.
    await this.remove(file);
    return false;
  }

  async beginWrite(file: ModelFile): Promise<ModelFileWriter> {
    const db = await this.database();
    const partial = await db.get('partials', file.sha256);
    if (!partial) {
      // No partial record: whatever an earlier interrupted version 1 write left for this file goes first.
      await this.deleteChunks(db, file.sha256);
    }
    let count = partial?.chunkCount ?? 0;
    let bytes = partial?.bytesStored ?? 0;
    const stored = { chunks: count, bytes };
    return {
      stored,
      readStoredChunk: async (index) => {
        const chunk = await db.get('chunks', [file.sha256, index]);
        if (!chunk) throw new Error(`stored part ${index} is missing`);
        return chunk.arrayBuffer();
      },
      append: async (chunk) => {
        // The part and the partial record together: both are there or neither is.
        const transaction = db.transaction(['chunks', 'partials'], 'readwrite');
        const record: PartialRecord = {
          sha256: file.sha256,
          size: file.size,
          chunkCount: count + 1,
          bytesStored: bytes + chunk.byteLength,
          updatedAt: this.now(),
        };
        await Promise.all([
          transaction.objectStore('chunks').put(new Blob([chunk]), [file.sha256, count]),
          transaction.objectStore('partials').put(record, file.sha256),
          transaction.done,
        ]);
        count++;
        bytes += chunk.byteLength;
      },
      commit: async () => {
        const transaction = db.transaction(['files', 'partials'], 'readwrite');
        const files = transaction.objectStore('files');
        // A record means another window stored the same verified bytes: it wins.
        if (!(await files.get(file.sha256))) {
          await files.put({ sha256: file.sha256, size: file.size, chunkCount: count, path: file.path, completedAt: this.now() }, file.sha256);
        }
        await Promise.all([transaction.objectStore('partials').delete(file.sha256), transaction.done]);
      },
      discard: async () => {
        // A record means another window completed the same file: its chunks are the same bytes.
        const complete = await db.get('files', file.sha256);
        await db.delete('partials', file.sha256);
        if (!complete) await this.deleteChunks(db, file.sha256);
        count = 0;
        bytes = 0;
      },
      release: () => Promise.resolve(),
    };
  }

  async remove(file: ModelFile): Promise<void> {
    const db = await this.database();
    const transaction = db.transaction(['files', 'chunks', 'partials'], 'readwrite');
    await Promise.all([
      transaction.objectStore('files').delete(file.sha256),
      transaction.objectStore('partials').delete(file.sha256),
      transaction.objectStore('chunks').delete(chunkRange(file.sha256)),
      transaction.done,
    ]);
  }

  async usage(files: readonly ModelFile[]): Promise<StoreUsage> {
    const db = await this.database();
    let complete = 0;
    let partial = 0;
    for (const file of files) {
      const record = await db.get('files', file.sha256);
      if (record) {
        complete += record.size;
        continue;
      }
      const stored = await db.get('partials', file.sha256);
      if (stored) partial += stored.bytesStored;
    }
    return { complete, partial };
  }

  async persist(): Promise<void> {
    const persist = this.storage?.persist;
    if (typeof persist !== 'function') {
      this.log?.info('Model cache persistence', { persisted: 'unsupported' });
      return;
    }
    try {
      const granted = await persist.call(this.storage);
      this.log?.info('Model cache persistence', { persisted: granted ? 'granted' : 'denied' });
    } catch {
      this.log?.info('Model cache persistence', { persisted: 'unsupported' });
    }
  }

  /** The complete file's bytes as one Blob over the stored chunks, in order; undefined when not complete. */
  async read(sha256: string): Promise<Blob | undefined> {
    const db = await this.database();
    const record = await db.get('files', sha256);
    if (!record) return undefined;
    const parts: Blob[] = [];
    for (let index = 0; index < record.chunkCount; index++) {
      const chunk = await db.get('chunks', [sha256, index]);
      if (!chunk) return undefined;
      parts.push(chunk);
    }
    return new Blob(parts, { type: 'application/octet-stream' });
  }

  private async deleteChunks(db: Database, sha256: string): Promise<void> {
    await db.delete('chunks', chunkRange(sha256));
  }
}
