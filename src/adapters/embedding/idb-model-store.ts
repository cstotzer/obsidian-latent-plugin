// ModelFileStore over IndexedDB (embedding-model, ADR 0003, design D6), plus the read side the
// worker uses. Database `latent-model-cache`, version 1, two stores: `files` (key: the file's
// SHA-256; value: its record) and `chunks` (key: [sha256, index]; value: a Blob of up to 8 MiB).
// Entries are keyed by checksum, so a new model or runtime never collides with an old one and two
// vaults share one copy. A file is complete only with a record and all its chunks.
//
// This file runs on the main thread (the store) and in the worker (the read side): it imports
// neither obsidian nor the runtime libraries (ADR 0003).

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Log } from '../../core/diagnostics/logger';
import type { ModelFile } from '../../core/embedding/catalog';
import type { ModelFileStore, ModelFileWriter } from '../../core/ports/model-file-store';

export const DATABASE_NAME = 'latent-model-cache';
export const DATABASE_VERSION = 1;

interface FileRecord {
  sha256: string;
  size: number;
  chunkCount: number;
  path: string;
  completedAt: number;
}

interface CacheSchema extends DBSchema {
  files: { key: string; value: FileRecord };
  chunks: { key: [string, number]; value: Blob };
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
    this.opened ??= openDB<CacheSchema>(DATABASE_NAME, DATABASE_VERSION, {
      upgrade(db) {
        db.createObjectStore('files');
        db.createObjectStore('chunks');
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
    // Whatever an earlier interrupted download left for this file goes first.
    await this.deleteChunks(db, file.sha256);
    let count = 0;
    return {
      append: async (chunk) => {
        await db.put('chunks', new Blob([chunk]), [file.sha256, count]);
        count++;
      },
      commit: async () => {
        if (await db.get('files', file.sha256)) return; // another window stored the same verified bytes
        await db.put('files', { sha256: file.sha256, size: file.size, chunkCount: count, path: file.path, completedAt: this.now() }, file.sha256);
      },
      abort: async () => {
        // A record means another window completed the same file: its chunks are the same bytes.
        if (!(await db.get('files', file.sha256))) await this.deleteChunks(db, file.sha256);
      },
    };
  }

  async remove(file: ModelFile): Promise<void> {
    const db = await this.database();
    await db.delete('files', file.sha256);
    await this.deleteChunks(db, file.sha256);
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
