// The saved index's records (index-store design D3, ADR 0006): a manifest and buckets of notes,
// keyed by a hash of the note path. Vectors are the Float32Array's own bytes: a record never leaves
// the device that wrote it, and every device Obsidian runs on is little-endian.

import type { ModelEntry } from '../embedding/catalog';
import type { NoteStamp } from '../ports/note-reader';
import type { Sha256Factory } from '../ports/sha256';
import type { HeadingStep } from './sections';
import type { StoredSection } from './store';

/** Raised when the shapes below change; a saved index of another version is discarded. */
export const FORMAT_VERSION = 1;
export const FIRST_BUCKETS = 16;
/** A bucket over this size doubles the bucket count; it keeps writes small and is no hard cap. */
export const BUCKET_LIMIT_BYTES = 4 * 1024 * 1024;
export const MAX_BUCKETS = 1024;

export interface ModelFingerprint {
  readonly id: string;
  readonly revision: string;
  readonly dtype: string;
  readonly dimensions: number;
  readonly pooling: string;
  readonly normalize: boolean;
}

export interface Manifest {
  readonly format: number;
  readonly model: ModelFingerprint;
  /** The chunker version the whole index was split with. */
  readonly chunker: number;
  /** The "Indexed properties" the whole index was built with, lower-cased and sorted. */
  readonly properties: readonly string[];
  /** A power of two. */
  readonly bucketCount: number;
  /** ISO time of this save. */
  readonly builtAt: string;
  readonly notes: number;
  readonly sections: number;
  /** Index = bucket number. */
  readonly buckets: readonly { readonly notes: number; readonly rows: number; readonly sha256: string }[];
}

export interface NoteRecord {
  readonly path: string;
  readonly mtime: number;
  readonly size: number;
  readonly sections: readonly {
    readonly headings: readonly HeadingStep[];
    readonly part: number | null;
    readonly lines: readonly [number, number];
    readonly hash: string;
  }[];
}

export interface BucketRecord {
  readonly bucket: number;
  /** Sorted by path. */
  readonly notes: readonly NoteRecord[];
  /** rows × dimensions Float32, rows in notes order, then sections order. */
  readonly vectors: ArrayBuffer;
}

/** One note as the store holds it. */
export interface BucketNote {
  readonly path: string;
  readonly stamp: NoteStamp | null;
  readonly sections: readonly StoredSection[];
  /** sections.length × dimensions floats, row-major. */
  readonly vectors: Float32Array;
}

/** Never equal to a file's stamp, so such a note is read again. */
const NO_STAMP: NoteStamp = { mtime: -1, size: -1 };

const utf8 = new TextEncoder();

/** FNV-1a, 32 bit, over the UTF-8 bytes. Fixed for ever: it says where a saved note is. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of utf8.encode(text)) hash = Math.imul(hash ^ byte, 0x01000193);
  return hash >>> 0;
}

/** The bucket of a note; `count` is a power of two. */
export const bucketOf = (path: string, count: number): number => (fnv1a(path) & (count - 1)) >>> 0;

export function encodeBucket(bucket: number, notes: readonly BucketNote[]): BucketRecord {
  const sorted = [...notes].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const vectors = new Float32Array(sorted.reduce((sum, note) => sum + note.vectors.length, 0));
  let at = 0;
  for (const note of sorted) {
    vectors.set(note.vectors, at);
    at += note.vectors.length;
  }
  return {
    bucket,
    // A fixed key order, so the same contents give the same checksum.
    notes: sorted.map((note) => {
      const { mtime, size } = note.stamp ?? NO_STAMP;
      return {
        path: note.path,
        mtime,
        size,
        sections: note.sections.map((section) => ({
          headings: section.headings.map((step) => ({ text: step.text, ordinal: step.ordinal })),
          part: section.part,
          lines: [section.lines[0], section.lines[1]] as const,
          hash: section.hash,
        })),
      };
    }),
    vectors: vectors.buffer,
  };
}

export const rowsOf = (record: BucketRecord): number => record.notes.reduce((sum, note) => sum + note.sections.length, 0);

/** The notes of a record; null when the vectors are not rows × dimensions × 4 bytes. */
export function decodeBucket(record: BucketRecord, dimensions: number): BucketNote[] | null {
  if (record.vectors.byteLength !== rowsOf(record) * dimensions * 4) return null;
  const vectors = new Float32Array(record.vectors);
  let at = 0;
  return record.notes.map((note) => {
    const end = at + note.sections.length * dimensions;
    const decoded: BucketNote = {
      path: note.path,
      stamp: { mtime: note.mtime, size: note.size },
      sections: note.sections.map((section) => ({ path: note.path, ...section })),
      vectors: vectors.subarray(at, end),
    };
    at = end;
    return decoded;
  });
}

/** The bytes of a record's notes as JSON. */
const notesBytes = (record: BucketRecord): Uint8Array => utf8.encode(JSON.stringify(record.notes));

/** What a record weighs against `BUCKET_LIMIT_BYTES`. */
export const bucketBytes = (record: BucketRecord): number => record.vectors.byteLength + notesBytes(record).byteLength;

export function bucketChecksum(record: BucketRecord, factory: Sha256Factory): string {
  const hash = factory.create();
  hash.update(notesBytes(record));
  hash.update(new Uint8Array(record.vectors));
  return hash.hex();
}

export function modelFingerprint(entry: ModelEntry): ModelFingerprint {
  const { id, revision, dtype, dimensions, pooling, normalize } = entry;
  return { id, revision, dtype, dimensions, pooling, normalize };
}
