// The store the index uses (index-store design D2, D3, D5, D6, D8; ADR 0006): a
// MemorySectionStore that knows which buckets changed and saves them, with the manifest, in one
// write; it loads the saved index one bucket at a time and discards what does not check out.
//
// Logging (source `vault-index`): counts, bytes and failure kinds only; never a note path.

import type { Log } from '../diagnostics/logger';
import type { ModelEntry } from '../embedding/catalog';
import type { IndexDatabase, IndexDatabases, StorageFailure, StorageResult } from '../ports/index-database';
import type { IndexIdStore } from '../ports/index-id';
import type { NoteStamp } from '../ports/note-reader';
import type { Sha256Factory } from '../ports/sha256';
import { CHUNKER_VERSION } from './parts';
import {
  BUCKET_LIMIT_BYTES,
  bucketBytes,
  bucketChecksum,
  bucketOf,
  decodeBucket,
  encodeBucket,
  FIRST_BUCKETS,
  FORMAT_VERSION,
  MAX_BUCKETS,
  modelFingerprint,
  rowsOf,
  type BucketNote,
  type BucketRecord,
  type Manifest,
} from './persisted';
import type { MemorySectionStore, SectionStore, StoredSection } from './store';

/** What every stored note was split with. */
export interface BuiltWith {
  readonly chunker: number;
  /** Lower-cased and sorted. */
  readonly properties: readonly string[];
}

export const sortedNames = (names: Iterable<string>): string[] => [...names].map((name) => name.toLowerCase()).sort();

export const sameBuiltWith = (a: BuiltWith | null, b: BuiltWith): boolean =>
  a !== null &&
  a.chunker === b.chunker &&
  a.properties.length === b.properties.length &&
  a.properties.every((name, index) => name === b.properties[index]);

export type CorruptKind = 'missing-bucket' | 'rows' | 'checksum' | 'vectors' | 'counts';

export type LoadResult =
  /** Nothing saved for this vault on this device. */
  | { readonly outcome: 'none' }
  | { readonly outcome: 'loaded'; readonly builtAt: string }
  | { readonly outcome: 'discarded'; readonly reason: 'format' | 'model' }
  | { readonly outcome: 'corrupt'; readonly kind: CorruptKind }
  | { readonly outcome: 'failed'; readonly failure: StorageFailure };

export type SaveResult =
  /** There was nothing to write, or no write may start. */
  | { readonly outcome: 'unchanged' }
  | { readonly outcome: 'saved'; readonly buckets: number; readonly bytes: number; readonly ms: number }
  | { readonly outcome: 'failed'; readonly failure: StorageFailure };

export interface IndexStore extends SectionStore {
  /** The bytes of the vectors held: sections × dimensions × 4. */
  bytes(): number;
  /** Changes in memory that the last save could not write. */
  readonly unsaved: boolean;
  load(): Promise<LoadResult>;
  /** Writes what changed; one save at a time, a request during one runs after it. Never rejects. */
  save(): Promise<SaveResult>;
  /** Deletes the saved index and empties memory. */
  destroy(): Promise<StorageResult<void>>;
  /** Null only while the store holds no note. */
  readonly builtWith: BuiltWith | null;
  markBuiltWith(chunker: number, properties: readonly string[]): void;
  /** On unload: no further save starts; a write already queued finishes on its own. */
  dispose(): void;
}

export interface PersistentSectionStoreDeps {
  readonly memory: MemorySectionStore;
  readonly databases: IndexDatabases;
  readonly ids: IndexIdStore;
  readonly sha256: Sha256Factory;
  readonly entry: ModelEntry;
  /** The current "Indexed properties", as `sortedNames` gives them. */
  readonly properties: () => readonly string[];
  /** A clock in milliseconds, for durations. */
  readonly now: () => number;
  /** The time of day, for `builtAt`. */
  readonly date: () => Date;
  readonly log: Log;
  /** Smaller bounds for tests. */
  readonly bucketLimitBytes?: number;
  readonly maxBuckets?: number;
}

type BucketEntry = Manifest['buckets'][number];

const UNCHANGED: SaveResult = { outcome: 'unchanged' };
const NONE: LoadResult = { outcome: 'none' };
const EMPTY_ENTRY: BucketEntry = { notes: 0, rows: 0, sha256: '' };

const range = (count: number): number[] => Array.from({ length: count }, (_, i) => i);
const largest = (records: readonly BucketRecord[]): number => records.reduce((max, record) => Math.max(max, bucketBytes(record)), 0);

export class PersistentSectionStore implements IndexStore {
  private database: IndexDatabase | null = null;
  private persistAsked = false;
  private built: BuiltWith | null = null;
  private bucketCount = FIRST_BUCKETS;
  /** The manifest's entries for what the database holds; null while that is unknown: the next save writes all. */
  private cached: readonly BucketEntry[] | null = null;
  private readonly dirty = new Set<number>();
  /** `builtWith` changed since the saved manifest was written. */
  private manifestStale = false;
  private failedSave = false;
  private saving: Promise<SaveResult> | null = null;
  private next: Promise<SaveResult> | null = null;
  private destroying = false;
  private disposed = false;

  constructor(private readonly deps: PersistentSectionStoreDeps) {}

  get modelId(): string {
    return this.deps.memory.modelId;
  }

  get dimensions(): number {
    return this.deps.memory.dimensions;
  }

  get unsaved(): boolean {
    return this.failedSave;
  }

  get builtWith(): BuiltWith | null {
    return this.built;
  }

  markBuiltWith(chunker: number, properties: readonly string[]): void {
    const next = { chunker, properties: [...properties] };
    if (this.built && this.cached && !sameBuiltWith(this.built, next)) this.manifestStale = true;
    this.built = next;
  }

  putNote(path: string, sections: readonly StoredSection[], vectors: Float32Array, stamp: NoteStamp | null): void {
    this.deps.memory.putNote(path, sections, vectors, stamp);
    this.touch(path);
  }

  removeNote(path: string): boolean {
    const removed = this.deps.memory.removeNote(path);
    if (removed) this.touch(path);
    return removed;
  }

  moveNote(from: string, to: string, keepStamp: boolean): boolean {
    const moved = this.deps.memory.moveNote(from, to, keepStamp);
    if (moved) {
      // Both, so one write removes the old path and holds the new one.
      this.touch(from);
      this.touch(to);
    }
    return moved;
  }

  clear(): void {
    this.deps.memory.clear();
    for (const bucket of range(this.bucketCount)) this.dirty.add(bucket);
  }

  stampOf(path: string): NoteStamp | null {
    return this.deps.memory.stampOf(path);
  }

  hasNote(path: string): boolean {
    return this.deps.memory.hasNote(path);
  }

  paths(): string[] {
    return this.deps.memory.paths();
  }

  sectionsOf(path: string): readonly StoredSection[] {
    return this.deps.memory.sectionsOf(path);
  }

  vectorsOf(path: string): Float32Array {
    return this.deps.memory.vectorsOf(path);
  }

  counts(): { readonly notes: number; readonly sections: number } {
    return this.deps.memory.counts();
  }

  forEach(visit: (section: StoredSection, vector: Float32Array) => void): void {
    this.deps.memory.forEach(visit);
  }

  bytes(): number {
    return this.counts().sections * this.dimensions * 4;
  }

  async load(): Promise<LoadResult> {
    try {
      return await this.read();
    } catch {
      return this.loadFailed('other');
    }
  }

  save(): Promise<SaveResult> {
    if (this.disposed || this.destroying) return Promise.resolve(UNCHANGED);
    if (this.saving) {
      this.next ??= this.saving.then(() => {
        this.next = null;
        return this.save();
      });
      return this.next;
    }
    this.saving = this.write().finally(() => {
      this.saving = null;
    });
    return this.saving;
  }

  async destroy(): Promise<StorageResult<void>> {
    this.destroying = true;
    try {
      while (this.saving || this.next) await (this.next ?? this.saving);
      const result = await this.drop();
      this.deps.memory.clear();
      return result;
    } finally {
      this.destroying = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.database?.close();
    this.database = null;
  }

  private touch(path: string): void {
    this.dirty.add(bucketOf(path, this.bucketCount));
  }

  /** The database of this vault on this device; creates the id and the database on first use. */
  private async open(): Promise<StorageResult<IndexDatabase>> {
    if (this.database) return { ok: true, value: this.database };
    const { ids, databases } = this.deps;
    const opened = await databases.open(ids.get() ?? ids.create());
    if (!opened.ok) return opened;
    if (this.disposed) {
      opened.value.close();
      return { ok: false, failure: 'aborted' };
    }
    this.database = opened.value;
    if (!this.persistAsked) {
      this.persistAsked = true;
      void databases.persist();
    }
    return opened;
  }

  /** Deletes the database and forgets everything known about it; memory is the caller's. */
  private async drop(): Promise<StorageResult<void>> {
    const { ids, databases, log } = this.deps;
    this.database?.close();
    this.database = null;
    const id = ids.get();
    const result: StorageResult<void> = id === null ? { ok: true, value: undefined } : await databases.delete(id);
    ids.clear();
    if (!result.ok) log.warn('The saved index could not be deleted', { failure: result.failure });
    this.bucketCount = FIRST_BUCKETS;
    this.cached = null;
    this.dirty.clear();
    this.manifestStale = false;
    this.failedSave = false;
    this.built = null;
    return result;
  }

  private loadFailed(failure: StorageFailure): LoadResult {
    this.deps.memory.clear();
    if (this.disposed) return NONE;
    this.deps.log.error('The saved index could not be loaded', { failure });
    return { outcome: 'failed', failure };
  }

  private async discard(reason: 'format' | 'model'): Promise<LoadResult> {
    this.deps.log.info('Saved index discarded', { reason });
    await this.drop();
    return { outcome: 'discarded', reason };
  }

  private async corrupt(kind: CorruptKind): Promise<LoadResult> {
    this.deps.memory.clear();
    this.deps.log.warn('The saved index was corrupt', { kind });
    await this.drop();
    return { outcome: 'corrupt', kind };
  }

  private async read(): Promise<LoadResult> {
    const { ids, memory, entry, sha256 } = this.deps;
    if (ids.get() === null) return NONE;
    const opened = await this.open();
    if (!opened.ok) return this.loadFailed(opened.failure);
    const found = await opened.value.readManifest();
    if (this.disposed) return NONE;
    if (!found.ok) return this.loadFailed(found.failure);
    const manifest = found.value;
    if (!manifest) return NONE;
    if (manifest.format !== FORMAT_VERSION) return this.discard('format');
    if (JSON.stringify(manifest.model) !== JSON.stringify(modelFingerprint(entry))) return this.discard('model');
    if (manifest.buckets.length !== manifest.bucketCount) return this.corrupt('counts');

    memory.clear();
    memory.reserve(manifest.sections);
    // One record at a time, so the peak is the array plus the largest bucket.
    for (const [bucket, expected] of manifest.buckets.entries()) {
      // A bucket of notes without sections has no rows and still has to be read.
      if (expected.notes === 0) continue;
      const result = await opened.value.readBucket(bucket);
      if (this.disposed) return NONE;
      if (!result.ok) return this.loadFailed(result.failure);
      const record = result.value;
      if (!record) return this.corrupt('missing-bucket');
      if (record.notes.length !== expected.notes || rowsOf(record) !== expected.rows) return this.corrupt('rows');
      const notes = decodeBucket(record, memory.dimensions);
      if (!notes) return this.corrupt('vectors');
      if (bucketChecksum(record, sha256) !== expected.sha256) return this.corrupt('checksum');
      for (const note of notes) memory.putNote(note.path, note.sections, note.vectors, note.stamp);
    }
    const counts = memory.counts();
    if (counts.notes !== manifest.notes || counts.sections !== manifest.sections) return this.corrupt('counts');

    this.bucketCount = manifest.bucketCount;
    this.cached = manifest.buckets;
    this.dirty.clear();
    this.manifestStale = false;
    this.built = { chunker: manifest.chunker, properties: manifest.properties };
    return { outcome: 'loaded', builtAt: manifest.builtAt };
  }

  /** The records of the wanted buckets at a bucket count, from memory; an empty one has no note. */
  private encode(count: number, wanted: Iterable<number>): BucketRecord[] {
    const { memory } = this.deps;
    const notes = new Map<number, BucketNote[]>([...wanted].map((bucket) => [bucket, []]));
    for (const path of memory.paths()) {
      notes.get(bucketOf(path, count))?.push({
        path,
        stamp: memory.stampOf(path),
        sections: memory.sectionsOf(path),
        vectors: memory.vectorsOf(path),
      });
    }
    return [...notes].map(([bucket, held]) => encodeBucket(bucket, held));
  }

  /** What the next write holds, built from memory at once. */
  private snapshot(): { records: BucketRecord[]; entries: BucketEntry[]; count: number; replaceAll: boolean } {
    const limit = this.deps.bucketLimitBytes ?? BUCKET_LIMIT_BYTES;
    const max = this.deps.maxBuckets ?? MAX_BUCKETS;
    const full = this.cached === null;
    let count = this.bucketCount;
    let records = this.encode(count, full ? range(count) : this.dirty);
    if (largest(records) > limit) {
      let all = full ? records : this.encode(count, range(count));
      let size = largest(all);
      while (size > limit && count * 2 <= max) {
        const doubled = this.encode(count * 2, range(count * 2));
        const doubledSize = largest(doubled);
        // A doubling that does not help is not made.
        if (doubledSize >= size) break;
        count *= 2;
        all = doubled;
        size = doubledSize;
      }
      if (count !== this.bucketCount) records = all;
    }
    const replaceAll = full || count !== this.bucketCount;
    const entries = replaceAll ? range(count).map(() => EMPTY_ENTRY) : [...(this.cached as readonly BucketEntry[])];
    for (const record of records) {
      entries[record.bucket] =
        record.notes.length === 0
          ? EMPTY_ENTRY
          : { notes: record.notes.length, rows: rowsOf(record), sha256: bucketChecksum(record, this.deps.sha256) };
    }
    // After a replace there is nothing to delete.
    if (replaceAll) records = records.filter((record) => record.notes.length > 0);
    return { records, entries, count, replaceAll };
  }

  private async write(): Promise<SaveResult> {
    if (this.dirty.size === 0 && !this.manifestStale) return UNCHANGED;
    const { entry, date, now, log, properties } = this.deps;
    const started = now();
    const taken = [...this.dirty];
    const stale = this.manifestStale;
    let buckets = taken.length;
    let failure: StorageFailure = 'other';
    try {
      const { records, entries, count, replaceAll } = this.snapshot();
      this.dirty.clear();
      this.manifestStale = false;
      buckets = records.length;
      const manifest: Manifest = {
        format: FORMAT_VERSION,
        model: modelFingerprint(entry),
        chunker: this.built?.chunker ?? CHUNKER_VERSION,
        properties: this.built?.properties ?? properties(),
        bucketCount: count,
        builtAt: date().toISOString(),
        notes: entries.reduce((sum, bucket) => sum + bucket.notes, 0),
        sections: entries.reduce((sum, bucket) => sum + bucket.rows, 0),
        buckets: entries,
      };
      const bytes = records.reduce((sum, record) => sum + bucketBytes(record), 0);
      const opened = await this.open();
      if (this.disposed) return UNCHANGED;
      const result = opened.ok ? await opened.value.write({ buckets: records, replaceAll, manifest }) : opened;
      if (result.ok) {
        this.written(entries, count);
        const ms = Math.round(now() - started);
        log.debug('Index saved', { buckets, bytes, ms, replaceAll });
        return { outcome: 'saved', buckets, bytes, ms };
      }
      failure = result.failure;
    } catch {
      // Reported below as `other`.
    }
    for (const bucket of taken) this.dirty.add(bucket);
    this.manifestStale ||= stale;
    // One warning for a run of failures, so a full disk does not warn every few seconds.
    log[this.failedSave ? 'debug' : 'warn']('The index could not be saved', { failure, buckets });
    this.failedSave = true;
    return { outcome: 'failed', failure };
  }

  private written(entries: readonly BucketEntry[], count: number): void {
    // Buckets touched while a doubling was written: each splits into the buckets of the new count.
    if (count !== this.bucketCount) {
      for (const bucket of [...this.dirty]) {
        for (let split = bucket; split < count; split += this.bucketCount) this.dirty.add(split);
      }
      this.bucketCount = count;
    }
    this.cached = entries;
    this.failedSave = false;
  }
}
