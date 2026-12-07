// VaultIndex (section-index design D8, D9, D11): the one service that builds the index. A build runs
// only when asked: it asks the index scope about each note immediately before reading it, embeds the
// parts in batches and stores a note only when all its parts are embedded and it is still in scope.
// A scope change cancels a build and removes what left scope.
//
// Logging (source `vault-index`): counts and failure kinds at info and warn; a note's path only at
// debug and only while the note is in scope; never note text or embedded text.

import type { Log } from '../diagnostics/logger';
import type { ModelEntry } from '../embedding/catalog';
import type { Timers } from '../embedding/model-files';
import { Emitter } from '../events/emitter';
import type { IndexScope, ScopeChange } from '../index-scope/scope';
import type { Embedder } from '../ports/embedder';
import type { NoteContent, NoteRead, NoteReader, NoteStamp } from '../ports/note-reader';
import type { Sha256Factory } from '../ports/sha256';
import type { VaultNotes } from '../ports/vault-notes';
import { composeHeader } from './embedded-text';
import { textHash } from './hash';
import { composeText, splitParts } from './parts';
import { splitSections, StaleMetadata } from './sections';
import type { BuildResult, IndexErrorCode, IndexStatus, RunSummary } from './status';
import { errorMessage } from './status-message';
import type { SectionStore, StoredSection } from './store';

/** How long a build waits for Obsidian's metadata before it goes on. */
export const METADATA_WAIT_MS = 30_000;
/** Texts per call to the embedder. */
export const BATCH_SIZE = 16;
/** This many failed batches in a row end the build. */
const FAILED_BATCHES_LIMIT = 3;

/** Whether the model is completely stored on the device. */
export interface ModelPresence {
  isReady(): Promise<boolean>;
}

export interface VaultIndexDeps {
  readonly reader: NoteReader;
  readonly vault: Pick<VaultNotes, 'markdownPaths'>;
  readonly scope: Pick<IndexScope, 'decide' | 'count' | 'properties' | 'subscribe'>;
  readonly model: ModelPresence;
  readonly entry: ModelEntry;
  readonly embedder: Pick<Embedder, 'load' | 'embed'>;
  readonly store: SectionStore;
  readonly sha256: Sha256Factory;
  readonly timers: Timers;
  /** A clock in milliseconds, for durations. */
  readonly now: () => number;
  /** The time of day, for `updatedAt`. */
  readonly date: () => Date;
  readonly log: Log;
}

type CancelledBy = NonNullable<RunSummary['by']>;

/** The state of the one running build. */
interface Run {
  cancelled: CancelledBy | null;
  /** Ends the metadata wait. */
  wake: (() => void) | null;
  readonly started: number;
  /** Known once the metadata wait is over. */
  total: number | null;
  done: number;
  notes: number;
  sections: number;
  removed: number;
  readonly skipped: { pending: number; noMetadata: number; missing: number };
  failed: number;
  cut: number;
  outOfScope: number;
  failedInARow: number;
}

/** A note whose parts are being embedded. */
interface QueuedNote {
  readonly path: string;
  readonly stamp: NoteStamp;
  readonly sections: StoredSection[];
  readonly vectors: Float32Array;
  remaining: number;
  failed: boolean;
}

interface QueuedText {
  readonly note: QueuedNote;
  readonly index: number;
  readonly text: string;
}

/** Ends a build with one of the status's error codes. */
class BuildFailure extends Error {
  constructor(
    readonly code: IndexErrorCode,
    readonly reason: unknown,
  ) {
    super(code);
  }
}

type IndexEvents = { status: IndexStatus };

export class VaultIndex {
  private current: IndexStatus;
  private run: Run | null = null;
  private running: Promise<BuildResult> | null = null;
  private disposed = false;
  private readonly events: Emitter<IndexEvents>;
  private readonly endScope: () => void;

  constructor(private readonly deps: VaultIndexDeps) {
    this.events = new Emitter((error) => deps.log.error('An index listener failed:', error));
    this.current = { state: 'idle', counts: deps.store.counts(), notIndexed: null };
    this.endScope = deps.scope.subscribe((change) => this.onScopeChange(change));
  }

  status(): IndexStatus {
    return this.current;
  }

  /** Calls `listener` with every new status; the result removes it. */
  subscribe(listener: (status: IndexStatus) => void): () => void {
    return this.events.subscribe('status', listener);
  }

  isBuilding(): boolean {
    return this.running !== null;
  }

  /** Builds the index; while a build runs, the running one is joined. */
  build(): Promise<BuildResult> {
    if (this.disposed) return Promise.resolve({ outcome: 'cancelled' });
    if (!this.running) {
      const run: Run = {
        cancelled: null,
        wake: null,
        started: this.deps.now(),
        total: null,
        done: 0,
        notes: 0,
        sections: 0,
        removed: 0,
        skipped: { pending: 0, noMetadata: 0, missing: 0 },
        failed: 0,
        cut: 0,
        outOfScope: 0,
        failedInARow: 0,
      };
      this.run = run;
      this.running = this.execute(run).finally(() => {
        this.run = null;
        this.running = null;
      });
    }
    return this.running;
  }

  /** Stops the running build after the batch in flight. */
  cancel(): void {
    this.stop('user');
  }

  /** One pass over the notes: how many are in scope and not in the index. */
  refreshNotIndexed(): void {
    if (this.disposed) return;
    const notIndexed = this.countNotIndexed();
    if (notIndexed !== this.current.notIndexed) this.set({ notIndexed });
  }

  /** On unload: cancels, stops listening; nothing is written or announced afterwards. */
  dispose(): void {
    this.stop('user');
    this.disposed = true;
    this.endScope();
  }

  private stop(by: CancelledBy): void {
    const run = this.run;
    if (!run || run.cancelled) return;
    run.cancelled = by;
    run.wake?.();
  }

  private stopped(run: Run): boolean {
    return this.disposed || run.cancelled !== null;
  }

  private set(change: Partial<IndexStatus>): void {
    if (this.disposed) return;
    this.current = { ...this.current, ...change, counts: this.deps.store.counts() };
    this.events.emit('status', this.current);
  }

  private countNotIndexed(): number {
    let missing = 0;
    for (const path of this.deps.vault.markdownPaths()) {
      if (this.deps.scope.decide(path).inScope && !this.deps.store.hasNote(path)) missing++;
    }
    return missing;
  }

  /** A debug line that names a note, written only while the note is in scope. */
  private debugNote(path: string, message: string, details: object): void {
    if (this.deps.scope.decide(path).inScope) this.deps.log.debug(message, { path, ...details });
  }

  private async execute(run: Run): Promise<BuildResult> {
    const { deps } = this;
    try {
      const ready = await deps.model.isReady();
      if (this.disposed) return { outcome: 'cancelled' };
      if (!ready) {
        deps.log.info('Index build refused', { reason: 'model-missing' });
        return { outcome: 'refused', reason: 'model-missing' };
      }
      this.set({ state: 'indexing', progress: undefined, error: undefined, lastRun: undefined });
      deps.log.info('Index build started', {
        inScope: deps.scope.count().inScope,
        model: deps.entry.id,
        dimensions: deps.entry.dimensions,
      });
      await this.indexNotes(run);
      return this.end(run);
    } catch (error) {
      // A request that fails because the build was cancelled or the plugin unloaded is no failure.
      if (this.stopped(run)) return this.end(run);
      const failure = error instanceof BuildFailure ? error : new BuildFailure('internal', error);
      return this.fail(run, failure);
    }
  }

  private async indexNotes(run: Run): Promise<void> {
    const { deps } = this;
    await this.waitForMetadata(run);
    if (this.stopped(run)) return;
    run.total = deps.scope.count().inScope;
    this.progress(run);

    const loading = deps.now();
    try {
      await deps.embedder.load(deps.entry);
    } catch (error) {
      throw new BuildFailure('model-load-failed', error);
    }
    deps.log.debug('Model loaded', { ms: Math.round(deps.now() - loading) });

    const paths = deps.vault.markdownPaths();
    this.removeGone(run, paths);
    const queue: QueuedText[] = [];
    for (const path of paths) {
      if (this.stopped(run)) return;
      await this.indexNote(run, path, queue);
      while (queue.length >= BATCH_SIZE && !this.stopped(run)) await this.embedBatch(run, queue);
    }
    while (queue.length > 0 && !this.stopped(run)) await this.embedBatch(run, queue);
  }

  private async waitForMetadata(run: Run): Promise<void> {
    const { reader, timers, log, now } = this.deps;
    if (this.stopped(run) || reader.metadataReady()) return;
    const started = now();
    await new Promise<void>((resolve) => {
      let stopListening = (): void => {};
      let timer: unknown = null;
      const done = (): void => {
        stopListening();
        timers.clearTimeout(timer);
        run.wake = null;
        resolve();
      };
      run.wake = done;
      timer = timers.setTimeout(done, METADATA_WAIT_MS);
      stopListening = reader.onMetadataResolved(done);
    });
    log.debug("Waiting for Obsidian's metadata", { ms: Math.round(now() - started) });
  }

  /** Notes an earlier build stored whose files are gone (deleted or renamed since). */
  private removeGone(run: Run, paths: readonly string[]): void {
    const present = new Set(paths);
    for (const path of this.deps.store.paths()) {
      if (!present.has(path) && this.deps.store.removeNote(path)) run.removed++;
    }
  }

  /** Reads one note, if the scope allows it, and queues its parts. */
  private async indexNote(run: Run, path: string, queue: QueuedText[]): Promise<void> {
    const { deps } = this;
    const decision = deps.scope.decide(path);
    if (!decision.inScope) {
      if (decision.reason === 'pending') run.skipped.pending++;
      else run.outOfScope++;
      // What is out of scope now is not kept from an earlier build.
      if (deps.store.removeNote(path)) run.removed++;
      return;
    }

    let read: NoteRead;
    try {
      read = await deps.reader.read(path);
    } catch {
      if (!this.stopped(run)) this.noteFailed(run, path, 'read-failed');
      return;
    }
    if (this.stopped(run)) return;
    if (read.kind !== 'note') {
      if (read.kind === 'no-metadata') run.skipped.noMetadata++;
      else {
        run.skipped.missing++;
        if (deps.store.removeNote(path)) run.removed++;
      }
      run.done++;
      this.progress(run);
      return;
    }

    let parts: { section: StoredSection; text: string }[];
    try {
      parts = this.compose(read.note);
    } catch (error) {
      this.noteFailed(run, path, error instanceof StaleMetadata ? 'stale-metadata' : 'split-failed');
      return;
    }
    const note: QueuedNote = {
      path,
      stamp: read.note.stamp,
      sections: parts.map((part) => part.section),
      vectors: new Float32Array(parts.length * deps.store.dimensions),
      remaining: parts.length,
      failed: false,
    };
    if (parts.length === 0) this.storeNote(run, note);
    else queue.push(...parts.map((part, index) => ({ note, index, text: part.text })));
  }

  /** The sections and parts of a note with their embedded texts. */
  private compose(note: NoteContent): { section: StoredSection; text: string }[] {
    const indexed = this.deps.scope.properties().indexed;
    return splitSections(note).flatMap((section) => {
      const header = composeHeader(note, section.headings, indexed);
      return splitParts(section, header).map((part) => {
        const text = composeText(header, part.body);
        const hash = textHash(text, this.deps.sha256);
        return { section: { path: note.path, headings: section.headings, part: part.part, lines: part.lines, hash }, text };
      });
    });
  }

  private async embedBatch(run: Run, queue: QueuedText[]): Promise<void> {
    const { deps } = this;
    const batch = queue.splice(0, BATCH_SIZE);
    let result;
    try {
      result = await deps.embedder.embed(
        batch.map((item) => item.text),
        { maxTokens: deps.entry.maxTokens },
      );
    } catch (error) {
      if (!this.stopped(run)) this.batchFailed(run, batch, queue, error);
      return;
    }
    if (this.disposed) return;
    run.failedInARow = 0;
    batch.forEach(({ note, index }, i) => {
      note.vectors.set(result.vectors[i], index * deps.store.dimensions);
      if (result.tokens[i] >= deps.entry.maxTokens) {
        run.cut++;
        this.debugNote(note.path, 'Text cut at the token limit', { part: note.sections[index].part, inputLength: result.tokens[i] });
      }
      if (--note.remaining === 0) this.storeNote(run, note);
    });
  }

  private batchFailed(run: Run, batch: QueuedText[], queue: QueuedText[], error: unknown): void {
    const notes = new Set(batch.map((item) => item.note));
    run.failedInARow++;
    this.deps.log.warn('An embedding batch failed', {
      texts: batch.length,
      notes: notes.size,
      kind: error instanceof Error ? error.name : typeof error,
      inARow: run.failedInARow,
    });
    for (const note of notes) {
      note.failed = true;
      run.failed++;
      run.done++;
      this.debugNote(note.path, 'Note not indexed', { kind: 'embedding-failed' });
    }
    // The other parts of those notes are dropped.
    queue.splice(0, queue.length, ...queue.filter((item) => !item.note.failed));
    this.progress(run);
    if (run.failedInARow >= FAILED_BATCHES_LIMIT) throw new BuildFailure('embedding-failed', error);
  }

  private noteFailed(run: Run, path: string, kind: 'read-failed' | 'stale-metadata' | 'split-failed'): void {
    run.failed++;
    run.done++;
    this.deps.log.warn('A note could not be indexed', { kind });
    this.debugNote(path, 'Note not indexed', { kind });
    this.progress(run);
  }

  /** Puts a whole note into the index, unless it left scope while it was embedded. */
  private storeNote(run: Run, note: QueuedNote): void {
    if (!this.deps.scope.decide(note.path).inScope) {
      run.outOfScope++;
    } else {
      this.deps.store.putNote(note.path, note.sections, note.vectors, note.stamp);
      run.notes++;
      run.sections += note.sections.length;
    }
    run.done++;
    this.progress(run);
  }

  private progress(run: Run): void {
    if (run.total === null) return;
    this.set({ progress: { done: Math.min(run.done, run.total), total: run.total } });
  }

  private summary(run: Run, outcome: RunSummary['outcome']): RunSummary {
    const ms = Math.round(this.deps.now() - run.started);
    const total = run.total ?? this.deps.scope.count().inScope;
    return {
      outcome,
      ...(outcome === 'cancelled' && run.cancelled ? { by: run.cancelled } : {}),
      done: Math.min(run.done, total),
      total,
      notes: run.notes,
      sections: run.sections,
      skipped: { ...run.skipped },
      failed: run.failed,
      cut: run.cut,
      ms,
      sectionsPerSecond: ms > 0 ? Math.round((run.sections * 10_000) / ms) / 10 : 0,
    };
  }

  /** The new status after a run, whatever its outcome. */
  private settle(run: Run, state: IndexStatus['state'], lastRun: RunSummary, error?: IndexStatus['error']): void {
    const changed = run.notes > 0 || run.removed > 0;
    this.set({
      state,
      progress: undefined,
      lastRun,
      error,
      notIndexed: this.countNotIndexed(),
      ...(changed ? { updatedAt: this.deps.date().toISOString() } : {}),
    });
  }

  /** A run that reached its end or was cancelled. */
  private end(run: Run): BuildResult {
    if (this.disposed) return { outcome: 'cancelled' };
    const outcome = run.cancelled ? 'cancelled' : 'finished';
    const summary = this.summary(run, outcome);
    if (outcome === 'cancelled') {
      this.deps.log.info('Index build cancelled', { by: summary.by, done: summary.done, total: summary.total });
      this.settle(run, this.deps.store.counts().notes > 0 ? 'ready' : 'idle', summary);
    } else {
      const { notes, sections, skipped, failed, cut, ms, sectionsPerSecond } = summary;
      this.deps.log.info('Index build finished', {
        notes,
        sections,
        skipped,
        failed,
        cut,
        outOfScope: run.outOfScope,
        ms,
        sectionsPerSecond,
      });
      this.settle(run, 'ready', summary);
    }
    return { outcome };
  }

  private fail(run: Run, failure: BuildFailure): BuildResult {
    const { code } = failure;
    this.deps.log.error('Index build failed', { code }, failure.reason);
    this.settle(run, 'error', this.summary(run, 'failed'), { code, message: errorMessage(code) });
    return { outcome: 'failed' };
  }

  /** The scope changed: a running build stops, and what left scope is removed at once. */
  private onScopeChange(change: ScopeChange): void {
    if (this.disposed) return;
    this.stop('scope-change');
    const { scope, store, log, date } = this.deps;
    let removed = 0;
    for (const path of store.paths()) {
      if (!scope.decide(path).inScope && store.removeNote(path)) removed++;
    }
    if (removed > 0) log.info('Notes removed after a scope change', { removed, cause: change.cause });
    this.set({ notIndexed: this.countNotIndexed(), ...(removed > 0 ? { updatedAt: date().toISOString() } : {}) });
  }
}
