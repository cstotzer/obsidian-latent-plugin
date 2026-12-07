// VaultIndex (section-index design D8, D9, D11; index-store design D5 to D9): the one service that
// loads, builds, saves and deletes the index. A build runs only when asked: it asks the index scope
// about each note immediately before reading it, skips a note whose file did not change, embeds only
// the parts it has no vector for, in batches, and stores a note only when all its parts have one and
// it is still in scope. A scope change cancels a build and removes what left scope.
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
import { CHUNKER_VERSION, composeText, splitParts } from './parts';
import { sameBuiltWith, sortedNames, type IndexStore, type SaveResult } from './persistent-store';
import { splitSections, StaleMetadata } from './sections';
import type { BuildResult, IndexErrorCode, IndexStatus, RunSummary } from './status';
import { errorMessage } from './status-message';
import type { StoredSection } from './store';

/** How long a build waits for Obsidian's metadata before it goes on. */
export const METADATA_WAIT_MS = 30_000;
/** Texts per call to the embedder. */
export const BATCH_SIZE = 16;
/** The shortest time between two saves while a build runs. */
export const SAVE_INTERVAL_MS = 5_000;
/** This many failed batches in a row end the build. */
const FAILED_BATCHES_LIMIT = 3;

/** Whether the model is completely stored on the device. */
export interface ModelPresence {
  isReady(): Promise<boolean>;
  /** Calls `listener` whenever that may have changed; the result removes it. */
  subscribe(listener: (ready: boolean) => void): () => void;
}

export interface VaultIndexDeps {
  readonly reader: NoteReader;
  readonly vault: Pick<VaultNotes, 'markdownPaths'>;
  readonly scope: Pick<IndexScope, 'decide' | 'count' | 'properties' | 'subscribe'>;
  readonly model: ModelPresence;
  readonly entry: ModelEntry;
  readonly embedder: Pick<Embedder, 'load' | 'embed'>;
  readonly store: IndexStore;
  readonly sha256: Sha256Factory;
  readonly timers: Timers;
  /** A clock in milliseconds, for durations. */
  readonly now: () => number;
  /** The time of day, for `updatedAt`. */
  readonly date: () => Date;
  readonly log: Log;
}

type CancelledBy = NonNullable<RunSummary['by']>;

/** What can end a metadata wait early. */
interface Waiter {
  wake: (() => void) | null;
}

/** The state of the one running build. */
interface Run extends Waiter {
  cancelled: CancelledBy | null;
  /** The index is being deleted: no save at the end. */
  deleting: boolean;
  /** Every note is split again, because the chunker or the indexed properties changed. */
  resplit: boolean;
  /** When the last save of this run started. */
  lastSave: number;
  readonly saves: Set<Promise<SaveResult>>;
  unchanged: number;
  reused: number;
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
  /** This run has loaded the model, before its first batch (index-sync design D11). */
  modelLoaded: boolean;
}

/** A note whose parts are being embedded. */
interface QueuedNote {
  readonly path: string;
  readonly stamp: NoteStamp;
  readonly sections: StoredSection[];
  readonly vectors: Float32Array;
  /** Parts that have their stored vector. */
  readonly reused: number;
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
  private loadStarted = false;
  private loading: Promise<void> | null = null;
  private deleting: Promise<void> | null = null;
  /** The load has not asked the scope about what it loaded yet; until then nothing is removed or saved elsewhere. */
  private loadPass = false;
  private readonly loadWait: Waiter = { wake: null };
  private readonly endModel: () => void;
  private readonly events: Emitter<IndexEvents>;
  private readonly endScope: () => void;

  constructor(private readonly deps: VaultIndexDeps) {
    this.events = new Emitter((error) => deps.log.error('An index listener failed:', error));
    this.current = {
      state: 'idle',
      counts: deps.store.counts(),
      notIndexed: null,
      bytes: deps.store.bytes(),
      modelMissing: false,
      unsaved: false,
    };
    this.endScope = deps.scope.subscribe((change) => this.onScopeChange(change));
    this.endModel = deps.model.subscribe((ready) => this.setModelMissing(!ready));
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

  /** Loads the index saved on this device, once and before any build; reads no note. */
  load(): Promise<void> {
    if (this.disposed || this.loadStarted || this.running || this.deleting) return this.loading ?? Promise.resolve();
    this.loadStarted = true;
    this.loading = this.runLoad().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  /** Builds the index; while a build runs, the running one is joined. */
  build(): Promise<BuildResult> {
    if (this.disposed) return Promise.resolve({ outcome: 'cancelled' });
    if (!this.running) {
      const run: Run = {
        cancelled: null,
        wake: null,
        deleting: false,
        resplit: false,
        lastSave: 0,
        saves: new Set(),
        unchanged: 0,
        reused: 0,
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
        modelLoaded: false,
      };
      this.run = run;
      // What was asked for before this build runs first.
      const earlier = [this.loading, this.deleting].filter((promise) => promise !== null);
      this.running = this.execute(run, earlier).finally(() => {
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

  /** Deletes the index on this device and in memory; a running build is cancelled first. */
  deleteIndex(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (!this.deleting) {
      const earlier = [this.loading, this.running].filter((promise) => promise !== null);
      if (this.run) this.run.deleting = true;
      this.stop('user');
      this.deleting = this.runDelete(earlier).finally(() => {
        this.deleting = null;
      });
    }
    return this.deleting;
  }

  /** One pass over the notes: how many are in scope and not in the index. */
  refreshNotIndexed(): void {
    if (this.disposed) return;
    const notIndexed = this.countNotIndexed();
    if (notIndexed !== this.current.notIndexed) this.set({ notIndexed });
  }

  /** On unload: cancels, stops listening; no save starts and nothing is announced afterwards. */
  dispose(): void {
    this.stop('user');
    this.disposed = true;
    this.loadWait.wake?.();
    this.endScope();
    this.endModel();
    this.deps.store.dispose();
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
    const { store } = this.deps;
    this.current = { ...this.current, ...change, counts: store.counts(), bytes: store.bytes(), unsaved: store.unsaved };
    this.events.emit('status', this.current);
  }

  private setModelMissing(modelMissing: boolean): void {
    if (modelMissing !== this.current.modelMissing) this.set({ modelMissing });
  }

  private async save(): Promise<SaveResult> {
    const result = await this.deps.store.save();
    if (this.current.unsaved !== this.deps.store.unsaved) this.set({});
    return result;
  }

  private indexedProperties(): string[] {
    return sortedNames(this.deps.scope.properties().indexed);
  }

  private async runLoad(): Promise<void> {
    const { deps } = this;
    const { store, log } = deps;
    const started = deps.now();
    this.loadPass = true;
    this.set({ state: 'loading', error: undefined });
    try {
      const result = await store.load();
      if (this.disposed) return;
      if (result.outcome === 'failed') {
        this.set({ state: 'error', error: { code: 'load-failed', message: errorMessage('load-failed') } });
        return;
      }
      if (result.outcome !== 'loaded') {
        // Counted only if it was before: a load that finds nothing does not list the vault.
        this.set({ state: 'idle', notIndexed: this.current.notIndexed === null ? null : this.countNotIndexed() });
        return;
      }
      const { builtWith } = store;
      if (builtWith && !sameBuiltWith(builtWith, { chunker: CHUNKER_VERSION, properties: this.indexedProperties() })) {
        log.info('The index will be re-split at the next build', {
          reason: builtWith.chunker !== CHUNKER_VERSION ? 'chunker' : 'properties',
        });
      }
      let removed = 0;
      if (store.counts().notes > 0) {
        await this.waitForMetadata(this.loadWait);
        if (this.disposed) return;
        removed = this.removeNotInScope();
      }
      this.loadPass = false;
      if (removed > 0) await this.save();
      const ready = await deps.model.isReady();
      if (this.disposed) return;
      const { notes, sections } = store.counts();
      this.set({
        state: notes > 0 ? 'ready' : 'idle',
        modelMissing: !ready,
        updatedAt: result.builtAt,
        notIndexed: this.countNotIndexed(),
      });
      log.info('Index loaded', { notes, sections, bytes: store.bytes(), removed, ms: Math.round(deps.now() - started) });
    } catch (error) {
      log.error('The saved index could not be loaded', { failure: 'other' }, error);
      this.set({ state: 'error', error: { code: 'load-failed', message: errorMessage('load-failed') } });
    } finally {
      this.loadPass = false;
    }
  }

  /** What was saved and is gone from the vault or not in scope now; counted, never named. */
  private removeNotInScope(): number {
    const { scope, store, vault } = this.deps;
    const present = new Set(vault.markdownPaths());
    let removed = 0;
    for (const path of store.paths()) {
      if ((!present.has(path) || !scope.decide(path).inScope) && store.removeNote(path)) removed++;
    }
    return removed;
  }

  private async runDelete(earlier: readonly Promise<unknown>[]): Promise<void> {
    this.loadStarted = true;
    await Promise.all(earlier);
    const result = await this.deps.store.destroy();
    if (this.disposed) return;
    this.set({
      state: 'idle',
      progress: undefined,
      lastRun: undefined,
      updatedAt: undefined,
      error: undefined,
      notIndexed: this.countNotIndexed(),
    });
    // A failed delete is warned about by the store.
    if (result.ok) this.deps.log.info('Index deleted on this device');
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

  private async execute(run: Run, earlier: readonly Promise<void>[]): Promise<BuildResult> {
    const { deps } = this;
    try {
      if (earlier.length > 0) {
        await Promise.all(earlier);
        if (this.stopped(run)) return await this.end(run);
      }
      const ready = await deps.model.isReady();
      if (this.disposed) return { outcome: 'cancelled' };
      this.setModelMissing(!ready);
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
      return await this.end(run);
    } catch (error) {
      // A request that fails because the build was cancelled or the plugin unloaded is no failure.
      if (this.stopped(run)) return this.end(run);
      const failure = error instanceof BuildFailure ? error : new BuildFailure('internal', error);
      return this.fail(run, failure);
    }
  }

  private async indexNotes(run: Run): Promise<void> {
    const { deps } = this;
    if (!this.stopped(run)) await this.waitForMetadata(run);
    if (this.stopped(run)) return;
    run.total = deps.scope.count().inScope;
    this.progress(run);

    const builtNow = { chunker: CHUNKER_VERSION, properties: this.indexedProperties() };
    // An empty store has no older split: what this run stores is split with the current values.
    if (!deps.store.builtWith) deps.store.markBuiltWith(builtNow.chunker, builtNow.properties);
    run.resplit = !sameBuiltWith(deps.store.builtWith, builtNow);
    run.lastSave = deps.now();

    const paths = deps.vault.markdownPaths();
    this.removeGone(run, paths);
    const queue: QueuedText[] = [];
    for (const path of paths) {
      if (this.stopped(run)) return;
      await this.indexNote(run, path, queue);
      while (queue.length >= BATCH_SIZE && !this.stopped(run)) await this.embedBatch(run, queue);
    }
    while (queue.length > 0 && !this.stopped(run)) await this.embedBatch(run, queue);
    // Only a re-split that reached its end has split every note with the new values.
    if (run.resplit && !this.stopped(run)) deps.store.markBuiltWith(builtNow.chunker, builtNow.properties);
  }

  private async waitForMetadata(waiter: Waiter): Promise<void> {
    const { reader, timers, log, now } = this.deps;
    if (reader.metadataReady()) return;
    const started = now();
    await new Promise<void>((resolve) => {
      let stopListening = (): void => {};
      let timer: unknown = null;
      const done = (): void => {
        stopListening();
        timers.clearTimeout(timer);
        waiter.wake = null;
        resolve();
      };
      waiter.wake = done;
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

    const stored = run.resplit ? null : deps.store.stampOf(path);
    if (stored) {
      const stamp = deps.reader.stamp(path);
      if (stamp && stamp.mtime === stored.mtime && stamp.size === stored.size) {
        run.unchanged++;
        run.done++;
        this.progress(run);
        return;
      }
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
      if (read.kind === 'no-metadata') {
        run.skipped.noMetadata++;
        this.readAgain(run, path);
      } else {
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
    const { dimensions } = deps.store;
    const known = this.storedVectors(path);
    const vectors = new Float32Array(parts.length * dimensions);
    const missing: number[] = [];
    parts.forEach(({ section }, index) => {
      const vector = known.get(section.hash);
      if (vector) vectors.set(vector, index * dimensions);
      else missing.push(index);
    });
    const note: QueuedNote = {
      path,
      stamp: read.note.stamp,
      sections: parts.map((part) => part.section),
      vectors,
      reused: parts.length - missing.length,
      remaining: missing.length,
      failed: false,
    };
    if (missing.length === 0) this.storeNote(run, note);
    else queue.push(...missing.map((index) => ({ note, index, text: parts[index].text })));
  }

  /** The vectors this note has now, by the hash of the embedded text. */
  private storedVectors(path: string): Map<string, Float32Array> {
    const { store } = this.deps;
    const vectors = store.vectorsOf(path);
    return new Map(
      store.sectionsOf(path).map((section, index) => [section.hash, vectors.subarray(index * store.dimensions, (index + 1) * store.dimensions)]),
    );
  }

  /**
   * A re-split run that did not split a stored note again: the note stays, without its stamp, so a
   * later build reads it although its file did not change.
   */
  private readAgain(run: Run, path: string): void {
    const { store } = this.deps;
    if (!run.resplit || !store.stampOf(path)) return;
    store.putNote(path, store.sectionsOf(path), store.vectorsOf(path), null);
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

  /** The model is loaded only once a run has a text to embed. */
  private async ensureModel(run: Run): Promise<void> {
    if (run.modelLoaded) return;
    const { deps } = this;
    const loading = deps.now();
    try {
      await deps.embedder.load(deps.entry);
    } catch (error) {
      throw new BuildFailure('model-load-failed', error);
    }
    run.modelLoaded = true;
    deps.log.debug('Model loaded', { ms: Math.round(deps.now() - loading) });
  }

  private async embedBatch(run: Run, queue: QueuedText[]): Promise<void> {
    const { deps } = this;
    await this.ensureModel(run);
    if (this.stopped(run)) return;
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
      this.readAgain(run, note.path);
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
    this.readAgain(run, path);
    this.progress(run);
  }

  /** Puts a whole note into the index, unless it left scope or the vault while it was embedded. */
  private storeNote(run: Run, note: QueuedNote): void {
    // A file removed or renamed meanwhile is not put back under its old path (index-sync design D4).
    if (this.deps.reader.stamp(note.path) === null) {
      run.skipped.missing++;
    } else if (!this.deps.scope.decide(note.path).inScope) {
      run.outOfScope++;
      this.readAgain(run, note.path);
    } else {
      this.deps.store.putNote(note.path, note.sections, note.vectors, note.stamp);
      run.notes++;
      run.sections += note.sections.length;
      run.reused += note.reused;
      const now = this.deps.now();
      if (now - run.lastSave >= SAVE_INTERVAL_MS) {
        run.lastSave = now;
        run.saves.add(this.save());
      }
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
      unchanged: run.unchanged,
      reused: run.reused,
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

  /** The save at the end of every build, and one line for all the saves of the run. */
  private async finishSaves(run: Run): Promise<void> {
    if (!run.deleting) run.saves.add(this.save());
    const results = await Promise.all(run.saves);
    const saved = results.flatMap((result) => (result.outcome === 'saved' ? [result] : []));
    if (saved.length === 0) return;
    const sum = (key: 'buckets' | 'bytes' | 'ms'): number => saved.reduce((total, result) => total + result[key], 0);
    this.deps.log.info('Index saved', { saves: saved.length, buckets: sum('buckets'), bytes: sum('bytes'), ms: sum('ms') });
  }

  /** A run that reached its end or was cancelled. */
  private async end(run: Run): Promise<BuildResult> {
    if (this.disposed) return { outcome: 'cancelled' };
    const outcome = run.cancelled ? 'cancelled' : 'finished';
    await this.finishSaves(run);
    if (this.disposed) return { outcome: 'cancelled' };
    const summary = this.summary(run, outcome);
    if (outcome === 'cancelled') {
      this.deps.log.info('Index build cancelled', { by: summary.by, done: summary.done, total: summary.total });
      this.settle(run, this.deps.store.counts().notes > 0 ? 'ready' : 'idle', summary);
    } else {
      const { notes, sections, unchanged, reused, skipped, failed, cut, ms, sectionsPerSecond } = summary;
      this.deps.log.info('Index build finished', {
        notes,
        sections,
        unchanged,
        reused,
        bytes: this.deps.store.bytes(),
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

  private async fail(run: Run, failure: BuildFailure): Promise<BuildResult> {
    const { code } = failure;
    this.deps.log.error('Index build failed', { code }, failure.reason);
    await this.finishSaves(run);
    this.settle(run, 'error', this.summary(run, 'failed'), { code, message: errorMessage(code) });
    return { outcome: 'failed' };
  }

  /** The scope changed: a running build stops, and what left scope is removed at once. */
  private onScopeChange(change: ScopeChange): void {
    if (this.disposed) return;
    this.stop('scope-change');
    // The load asks the scope about every note itself; saving a half-loaded store would lose the rest.
    if (this.loadPass) return;
    const { scope, store, log, date } = this.deps;
    let removed = 0;
    for (const path of store.paths()) {
      if (!scope.decide(path).inScope && store.removeNote(path)) removed++;
    }
    if (removed > 0) log.info('Notes removed after a scope change', { removed, cause: change.cause });
    this.set({ notIndexed: this.countNotIndexed(), ...(removed > 0 ? { updatedAt: date().toISOString() } : {}) });
    if (removed > 0) void this.save();
  }
}
