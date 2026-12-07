// The section store (section-index design D7): the contract L6 can persist, and the in-memory
// implementation. Vectors live in one flat Float32Array, one row per section or part; the rows of
// a note are found by its path. A note with no section is stored too, with no rows.

import type { NoteStamp } from '../ports/note-reader';
import type { HeadingStep } from './sections';

export type { HeadingStep };

export interface StoredSection {
  readonly path: string;
  /** Empty for the preamble. */
  readonly headings: readonly HeadingStep[];
  /** Null when the section is one part. */
  readonly part: number | null;
  /** A hint (ADR 0005): 0-based, inclusive, as of indexing. */
  readonly lines: readonly [number, number];
  /** SHA-256 of the embedded text. */
  readonly hash: string;
}

export interface SectionStore {
  readonly modelId: string;
  readonly dimensions: number;
  /**
   * Replaces all sections of one note; `vectors` holds sections.length × dimensions floats, row-major.
   * `stamp` is the file's state the sections were made from.
   */
  putNote(path: string, sections: readonly StoredSection[], vectors: Float32Array, stamp: NoteStamp | null): void;
  /** The stamp stored with a note; null without one. */
  stampOf(path: string): NoteStamp | null;
  removeNote(path: string): boolean;
  /**
   * Moves a note's sections to another path, vectors untouched; the stamp moves with them when
   * `keepStamp`, else it is dropped. A note stored under `to` is replaced. False without `from`.
   */
  moveNote(from: string, to: string, keepStamp: boolean): boolean;
  hasNote(path: string): boolean;
  paths(): string[];
  sectionsOf(path: string): readonly StoredSection[];
  /** A copy of a note's vectors, row-major in the order of `sectionsOf`; empty without the note. */
  vectorsOf(path: string): Float32Array;
  counts(): { readonly notes: number; readonly sections: number };
  /** Every section with a view on its vector (no copy). */
  forEach(visit: (section: StoredSection, vector: Float32Array) => void): void;
  clear(): void;
}

const FIRST_CAPACITY = 1024;

export class MemorySectionStore implements SectionStore {
  private vectors: Float32Array;
  /** The section of each used row; null for a freed row. */
  private rows: (StoredSection | null)[] = [];
  private free: number[] = [];
  private readonly notes = new Map<string, number[]>();
  private readonly stamps = new Map<string, NoteStamp>();

  constructor(
    readonly modelId: string,
    readonly dimensions: number,
  ) {
    this.vectors = new Float32Array(FIRST_CAPACITY * dimensions);
  }

  putNote(path: string, sections: readonly StoredSection[], vectors: Float32Array, stamp: NoteStamp | null): void {
    if (vectors.length !== sections.length * this.dimensions) {
      throw new Error(`Expected ${sections.length * this.dimensions} floats, got ${vectors.length}.`);
    }
    let rows = this.notes.get(path);
    // The same number of sections: the rows are overwritten in place.
    if (!rows || rows.length !== sections.length) {
      if (rows) this.release(rows);
      rows = sections.map(() => this.free.pop() ?? this.append());
      this.notes.set(path, rows);
    }
    if (stamp) this.stamps.set(path, stamp);
    else this.stamps.delete(path);
    rows.forEach((row, index) => {
      this.rows[row] = sections[index];
      this.vectors.set(vectors.subarray(index * this.dimensions, (index + 1) * this.dimensions), row * this.dimensions);
    });
    this.compact();
  }

  removeNote(path: string): boolean {
    const rows = this.notes.get(path);
    if (!rows) return false;
    this.notes.delete(path);
    this.stamps.delete(path);
    this.release(rows);
    this.compact();
    return true;
  }

  moveNote(from: string, to: string, keepStamp: boolean): boolean {
    if (from === to) return this.notes.has(from);
    if (!this.notes.has(from)) return false;
    this.removeNote(to);
    // After the removal, which may have moved the rows down.
    const rows = this.notes.get(from) as number[];
    const stamp = this.stamps.get(from);
    this.notes.delete(from);
    this.stamps.delete(from);
    this.notes.set(to, rows);
    if (keepStamp && stamp) this.stamps.set(to, stamp);
    for (const row of rows) this.rows[row] = { ...(this.rows[row] as StoredSection), path: to };
    return true;
  }

  hasNote(path: string): boolean {
    return this.notes.has(path);
  }

  stampOf(path: string): NoteStamp | null {
    return this.stamps.get(path) ?? null;
  }

  /** Sizes the array for `sections` rows at once, before a load fills it. */
  reserve(sections: number): void {
    if (sections * this.dimensions <= this.vectors.length) return;
    const sized = new Float32Array(sections * this.dimensions);
    sized.set(this.vectors);
    this.vectors = sized;
  }

  paths(): string[] {
    return [...this.notes.keys()];
  }

  sectionsOf(path: string): readonly StoredSection[] {
    return (this.notes.get(path) ?? []).map((row) => this.rows[row] as StoredSection);
  }

  vectorsOf(path: string): Float32Array {
    const rows = this.notes.get(path) ?? [];
    const vectors = new Float32Array(rows.length * this.dimensions);
    rows.forEach((row, index) => {
      vectors.set(this.vectors.subarray(row * this.dimensions, (row + 1) * this.dimensions), index * this.dimensions);
    });
    return vectors;
  }

  counts(): { readonly notes: number; readonly sections: number } {
    return { notes: this.notes.size, sections: this.rows.length - this.free.length };
  }

  forEach(visit: (section: StoredSection, vector: Float32Array) => void): void {
    for (const rows of this.notes.values()) {
      for (const row of rows) {
        visit(this.rows[row] as StoredSection, this.vectors.subarray(row * this.dimensions, (row + 1) * this.dimensions));
      }
    }
  }

  clear(): void {
    this.notes.clear();
    this.stamps.clear();
    this.rows = [];
    this.free = [];
    this.vectors = new Float32Array(FIRST_CAPACITY * this.dimensions);
  }

  /** A new row at the end; the array doubles when it is full. */
  private append(): number {
    const row = this.rows.length;
    if ((row + 1) * this.dimensions > this.vectors.length) {
      const grown = new Float32Array(this.vectors.length * 2);
      grown.set(this.vectors);
      this.vectors = grown;
    }
    this.rows.push(null);
    return row;
  }

  private release(rows: readonly number[]): void {
    for (const row of rows) {
      this.rows[row] = null;
      this.free.push(row);
    }
  }

  /** Moves the rows down once more than a quarter of the used rows are free. */
  private compact(): void {
    if (this.free.length * 4 <= this.rows.length) return;
    const moved: number[] = [];
    const kept: StoredSection[] = [];
    this.rows.forEach((section, row) => {
      if (!section) return;
      const target = kept.length;
      moved[row] = target;
      kept.push(section);
      if (target !== row) {
        this.vectors.copyWithin(target * this.dimensions, row * this.dimensions, (row + 1) * this.dimensions);
      }
    });
    for (const rows of this.notes.values()) {
      for (let i = 0; i < rows.length; i++) rows[i] = moved[rows[i]];
    }
    this.rows = kept;
    this.free = [];
  }
}
