// The status of the index (section-index design D10, index-store design D9), shaped like the API sketch's `IndexStatus`.

export type IndexState = 'idle' | 'loading' | 'indexing' | 'ready' | 'error';
export type IndexErrorCode = 'model-load-failed' | 'embedding-failed' | 'internal' | 'load-failed';

/** Why a run started: `user` is "Build index"; `events` is a sync of changed notes. */
export type RunReason =
  | 'user'
  | 'load'
  | 'model-ready'
  | 'device-on'
  | 'device-off'
  | 'resume'
  | 'scope-change'
  | 'interval'
  | 'events';
/** `reconcile` walks every note; `sync` only the notes that changed (index-sync design D2). */
export type RunKind = 'reconcile' | 'sync';

export interface SkippedCounts {
  /** Scope not decided yet. */
  readonly pending: number;
  readonly noMetadata: number;
  readonly missing: number;
}

export interface RunSummary {
  readonly outcome: 'finished' | 'cancelled' | 'failed';
  readonly reason: RunReason;
  /** Who cancelled it. */
  readonly by?: 'user' | 'scope-change' | 'pause' | 'device-off';
  /** Notes stored, skipped or failed, of the notes in scope when the run began. */
  readonly done: number;
  readonly total: number;
  /** Notes and sections stored by this run. */
  readonly notes: number;
  readonly sections: number;
  /** Notes not read because their file did not change. */
  readonly unchanged: number;
  /** Sections stored by this run with the vector they already had. */
  readonly reused: number;
  readonly skipped: SkippedCounts;
  readonly failed: number;
  /** Embedded texts cut at the model's token limit. */
  readonly cut: number;
  readonly ms: number;
  readonly sectionsPerSecond: number;
}

export interface IndexStatus {
  readonly state: IndexState;
  /** While indexing, after the metadata wait; counts notes. */
  readonly progress?: { readonly done: number; readonly total: number };
  /** What the index holds. */
  readonly counts: { readonly notes: number; readonly sections: number };
  /** Notes in scope that the index lacks; null until first counted. */
  readonly notIndexed: number | null;
  /** Notes in scope that the keyword index lacks; null until first counted after a start. */
  readonly keywordNotIndexed: number | null;
  /** ISO time of the last change of the index's contents. */
  readonly updatedAt?: string;
  readonly error?: { readonly code: IndexErrorCode; readonly message: string };
  readonly lastRun?: RunSummary;
  /** The bytes of the vectors held in memory. */
  readonly bytes: number;
  /** The model is not completely stored on this device. */
  readonly modelMissing: boolean;
  /** Changes in memory that the last save could not write. */
  readonly unsaved: boolean;
  /** Indexing is paused until Obsidian restarts. */
  readonly paused: boolean;
  /** "Index on this device" is off. */
  readonly deviceOff: boolean;
  /** The run in progress; only while `state` is `indexing`. `notice`: it shows the progress notice. */
  readonly running?: { readonly kind: RunKind; readonly reason: RunReason; readonly notice: boolean };
}

export type BuildResult =
  | { readonly outcome: 'finished' | 'cancelled' | 'failed' }
  | { readonly outcome: 'refused'; readonly reason: 'model-missing' };
