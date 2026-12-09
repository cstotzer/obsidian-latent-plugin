// What the run engine feeds beside the section store (hybrid-search design D4): the keyword index.
// Declared here so `vault-index` imports nothing from `retrieval`. Its contents live in memory only
// (ADR 0008); the engine puts a note only after the scope said yes twice, as for the store.

import type { NoteContent, NoteStamp } from '../ports/note-reader';
import type { Section } from './sections';

export interface KeywordSink {
  /** The stamp of the note as held; null when it has to be read (not held, or held out of date). */
  stampOf(path: string): NoteStamp | null;
  /** Whether anything is held of the note, current or not. */
  has(path: string): boolean;
  /** Replaces what is held of one note. */
  put(note: NoteContent, sections: readonly Section[]): void;
  remove(path: string): void;
  /** With the same file name the note moves; with a new one it is dropped, to be read again. */
  move(from: string, to: string, sameName: boolean): void;
  paths(): string[];
  /** A reconcile read every note it had to for the keyword index: its keyword pass, or the whole run if it does not embed. */
  reconciled(): void;
  /** Whether a reconcile has read the vault for it since the start (read only). */
  isBuilt(): boolean;
}
