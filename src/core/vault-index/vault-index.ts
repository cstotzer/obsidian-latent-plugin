// VaultIndex (section-index design D8, D9, D11; index-store design D5 to D9; index-sync design D2,
// D4, D11, D12): the one service that loads, builds, syncs, saves and deletes the index. Two kinds
// of run share one pipeline, one run at a time: a reconcile over every note (`build` by hand,
// `reconcile` on its own) and a `sync` of the notes that changed. A run asks the index scope about
// each note immediately before reading it, skips a note whose file did not change, embeds only the
// parts it has no vector for, in batches, and stores a note only when all its parts have one and it
// is still in scope. Removals and moves (`applyChanges`) never wait for a run. A scope change cancels
// a run and removes what left scope.
//
// The same runs feed the keyword index (hybrid-search design D4, ADR 0008). A run embeds or not: one
// that does not reads for keywords only, and composes, embeds and saves nothing. One that does first
// puts the notes the keyword index lacks into it, then embeds. A removal goes to both.
//
// What changed is announced to `subscribeChanges` (public-api design D7): the paths of notes put,
// removed or moved in either index, once per run, batch of removals and moves, and intermediate save.
//
// Logging (source `vault-index`): counts and failure kinds at info and warn; a note's path only at
// debug and only while the note is in scope; never note text or embedded text. Syncs log at debug.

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
import type { KeywordSink } from './keyword-sink';
import { CHUNKER_VERSION, composeText, splitParts } from './parts';
import { sameBuiltWith, sortedNames, type IndexStore, type SaveResult } from './persistent-store';
import { splitSections, StaleMetadata, type Section } from './sections';
import type { BuildResult, IndexErrorCode, IndexStatus, RunKind, RunReason, RunSummary } from './status';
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
  readonly keywords: KeywordSink;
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

/** What a run is asked to do. */
interface RunSpec {
  readonly kind: RunKind;
  readonly reason: RunReason;
  /** Whether it embeds; else it keeps only the keyword index current. */
  readonly embed: boolean;
  /** A sync's notes. */
  readonly paths: readonly string[];
  /** What `applyChanges` did before this sync, for its log line. */
  readonly applied: Applied;
}

/** Removals and moves made before a run. */
export interface Applied {
  readonly removed: number;
  readonly moved: number;
}

/** The notes whose wait ended. */
export interface Changes {
  readonly paths: readonly string[];
  /** The new path of each renamed note among them, with the path it had before. */
  readonly renames: ReadonlyMap<string, string>;
}

export interface ChangesResult extends Applied {
  /** The notes that have to be read. */
  readonly reads: string[];
}

const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

const sameStamp = (held: NoteStamp | null, now: NoteStamp | null): boolean =>
  held !== null && now !== null && held.mtime === now.mtime && held.size === now.size;

/** A note read and split, for the embedding pass to take over from the keyword pass. */
interface SplitNote {
  readonly note: NoteContent;
  readonly sections: readonly Section[];
}

interface Deferred {
  readonly promise: Promise<BuildResult>;
  resolve(result: BuildResult): void;
}

function deferred(): Deferred {
  let resolve!: (result: BuildResult) => void;
  const promise = new Promise<BuildResult>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const NOTHING_APPLIED: Applied = { removed: 0, moved: 0 };
const CANCELLED: BuildResult = { outcome: 'cancelled' };

/** The state of the one running run. */
interface Run extends Waiter {
  readonly kind: RunKind;
  /** A build by hand that joins an automatic reconcile makes it `user`. */
  reason: RunReason;
  notice: boolean;
  /** Off for a run on its own while the model is missing, too. */
  embed: boolean;
  /** An error from before, which a run that does not embed leaves standing. */
  error: IndexStatus['error'];
  /** What the keyword pass read and the embedding pass needs too; a few notes at most. */
  readonly carried: Map<string, SplitNote>;
  readonly paths: readonly string[];
  readonly applied: Applied;
  /** Notes read from the vault. */
  read: number;
  cancelled: CancelledBy | null;
  /** A user cancel of a reconcile lets the keyword index finish reading the vault first (D12). */
  finishKeywords: boolean;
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

type IndexEvents = { status: IndexStatus; changed: readonly string[] };

export class VaultIndex {
  private current: IndexStatus;
  private run: Run | null = null;
  private running: Promise<BuildResult> | null = null;
  /** Asked for while a run ran: a reconcile goes first and covers the paths queued before it. */
  private nextReconcile: (Deferred & { reason: RunReason; embed: boolean }) | null = null;
  private nextSync: (Deferred & { readonly paths: Set<string>; applied: Applied; embed: boolean }) | null = null;
  /** Stored notes kept although the scope cannot decide them yet (design D12). */
  private readonly kept = new Set<string>();
  /** Notes put, removed or moved since the last announcement. */
  private readonly changed = new Set<string>();
  /** The one notice of a run on its own into an empty index was given (until Obsidian restarts). */
  private emptyBuildNoticeShown = false;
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
      keywordNotIndexed: null,
      bytes: deps.store.bytes(),
      modelMissing: false,
      unsaved: false,
      paused: false,
      deviceOff: false,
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

  /** Calls `listener` with the paths of changed notes, sorted; the result removes it. */
  subscribeChanges(listener: (paths: readonly string[]) => void): () => void {
    return this.events.subscribe('changed', listener);
  }

  isBuilding(): boolean {
    return this.running !== null;
  }

  /** A build the user asked for is running. */
  isHandBuild(): boolean {
    return this.run?.reason === 'user';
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

  /** Builds the index by hand: a reconcile with its notice. */
  build(): Promise<BuildResult> {
    return this.reconcile('user');
  }

  /**
   * Walks every note. A running reconcile is joined (a build by hand turns it into one) unless this
   * one must embed and the running one does not; behind that, a sync, or a run that is already
   * stopping, it waits and runs next.
   */
  reconcile(reason: RunReason, embed = true): Promise<BuildResult> {
    if (this.disposed) return Promise.resolve(CANCELLED);
    if (!this.running) return this.start({ kind: 'reconcile', reason, embed, paths: [], applied: NOTHING_APPLIED });
    const run = this.run;
    if (run && run.kind === 'reconcile' && !run.cancelled && (run.embed || !embed)) {
      if (reason === 'user') this.makeHandBuild(run);
      return this.running;
    }
    const next = this.nextReconcile;
    if (!next) {
      this.nextReconcile = { ...deferred(), reason, embed };
      return this.nextReconcile.promise;
    }
    // The reason of the request that makes it embed; a build by hand always.
    if (reason === 'user' || (embed && !next.embed && next.reason !== 'user')) next.reason = reason;
    next.embed ||= embed;
    return next.promise;
  }

  /** Indexes the notes that changed; during a run they are queued and synced after it. */
  sync(paths: readonly string[], applied: Applied = NOTHING_APPLIED, embed = true): Promise<BuildResult> {
    if (this.disposed) return Promise.resolve(CANCELLED);
    if (paths.length === 0) return Promise.resolve({ outcome: 'finished' });
    if (!this.running) return this.start({ kind: 'sync', reason: 'events', embed, paths: [...new Set(paths)], applied });
    const next = (this.nextSync ??= { ...deferred(), paths: new Set<string>(), applied: NOTHING_APPLIED, embed: false });
    for (const path of paths) next.paths.add(path);
    next.applied = { removed: next.applied.removed + applied.removed, moved: next.applied.moved + applied.moved };
    next.embed ||= embed;
    return next.promise;
  }

  /** Stops the running run after the batch in flight, whoever started it, and drops what is queued. */
  cancel(): void {
    this.stop('user', true);
  }

  /**
   * `user` and `pause` stop any run and drop what is queued; `device-off` only what runs on its own;
   * `scope-change` stops the running run and keeps what is queued. A cancel of a reconcile while the
   * keyword index has not read the vault since the start (`readKeywords`, from `cancel()` only) lets
   * that read finish; any other stop that comes meanwhile ends it at once.
   */
  stop(by: CancelledBy, readKeywords = false): void {
    if (by === 'user' || by === 'pause') {
      this.dropSync();
      this.dropReconcile();
    } else if (by === 'device-off') {
      this.dropSync();
      if (this.nextReconcile?.reason !== 'user') this.dropReconcile();
    }
    const run = this.run;
    if (!run) return;
    if (run.cancelled) {
      if (run.finishKeywords && !readKeywords && !(by === 'device-off' && run.reason === 'user')) {
        run.finishKeywords = false;
        if (by !== 'user') run.cancelled = by;
        run.wake?.();
      }
      return;
    }
    if (by === 'device-off' && run.reason === 'user') return;
    run.cancelled = by;
    run.finishKeywords = readKeywords && by === 'user' && run.kind === 'reconcile' && !this.deps.keywords.isBuilt();
    // A run that finishes the keyword read still waits for Obsidian's metadata (bounded) before it reads.
    if (!run.finishKeywords) run.wake?.();
  }

  private dropReconcile(): void {
    this.nextReconcile?.resolve(CANCELLED);
    this.nextReconcile = null;
  }

  private dropSync(): void {
    this.nextSync?.resolve(CANCELLED);
    this.nextSync = null;
  }

  private makeHandBuild(run: Run): void {
    if (run.reason === 'user') return;
    run.reason = 'user';
    run.notice = true;
    if (this.current.state === 'indexing') this.set({ running: this.runningOf(run) });
  }

  private runningOf(run: Run): NonNullable<IndexStatus['running']> {
    return { kind: run.kind, reason: run.reason, notice: run.notice };
  }

  private start(spec: RunSpec): Promise<BuildResult> {
    const run: Run = {
      kind: spec.kind,
      reason: spec.reason,
      notice: spec.reason === 'user',
      embed: spec.embed,
      error: undefined,
      carried: new Map(),
      paths: spec.paths,
      applied: spec.applied,
      read: 0,
      cancelled: null,
      finishKeywords: false,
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
    // What was asked for before this run goes first.
    const earlier = [this.loading, this.deleting].filter((promise) => promise !== null);
    const running = this.execute(run, earlier).finally(() => {
      this.run = null;
      this.running = null;
      this.startNext();
    });
    this.running = running;
    return running;
  }

  private startNext(): void {
    if (this.disposed) return;
    const reconcile = this.nextReconcile;
    const sync = this.nextSync;
    this.nextSync = null;
    if (reconcile) {
      this.nextReconcile = null;
      const embed = reconcile.embed || (sync?.embed ?? false);
      void this.start({ kind: 'reconcile', reason: reconcile.reason, embed, paths: [], applied: NOTHING_APPLIED }).then((result) => {
        reconcile.resolve(result);
        sync?.resolve(result);
      });
    } else if (sync) {
      void this.start({ kind: 'sync', reason: 'events', embed: sync.embed, paths: [...sync.paths], applied: sync.applied }).then((result) => {
        sync.resolve(result);
      });
    }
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

  /**
   * Decides every changed note at once, in every state: moves and removes what it can without the
   * model and without reading a note, saves, and answers which notes have to be read (design D4).
   */
  async applyChanges(changes: Changes): Promise<ChangesResult> {
    while (this.loading || this.deleting) await (this.loading ?? this.deleting);
    const reads: string[] = [];
    if (this.disposed) return { reads, removed: 0, moved: 0 };
    const { scope, store, reader, keywords } = this.deps;
    let removed = 0;
    let moved = 0;
    let undecided = 0;
    const remove = (path: string): void => {
      this.kept.delete(path);
      if (this.dropNote(path)) removed++;
    };
    // Renames first, so a new note under an old path does not take the old one's place.
    for (const [path, oldPath] of changes.renames) {
      const decision = scope.decide(path);
      if (!decision.inScope && decision.reason !== 'pending') remove(oldPath);
      else {
        // The title is part of every embedded text and keyword document: a new file name is read again.
        const sameName = fileName(oldPath) === fileName(path);
        if (this.searchable(oldPath)) this.changed.add(oldPath).add(path);
        keywords.move(oldPath, path, sameName);
        if (store.moveNote(oldPath, path, sameName)) {
          this.kept.delete(oldPath);
          moved++;
        }
      }
    }
    for (const path of changes.paths) {
      const stamp = reader.stamp(path);
      const decision = scope.decide(path);
      if (!stamp) remove(path);
      else if (decision.inScope) {
        this.kept.delete(path);
        if (!sameStamp(store.stampOf(path), stamp) || !sameStamp(keywords.stampOf(path), stamp)) reads.push(path);
      } else if (decision.reason === 'pending') {
        undecided++;
        this.keep(path);
      } else remove(path);
    }
    if (removed > 0 || moved > 0) {
      this.deps.log.debug('Index changes applied', { removed, moved, undecided });
      this.set({ ...this.countNotIndexed(), updatedAt: this.deps.date().toISOString() });
      await this.save();
    } else if (reads.length > 0 || changes.renames.size > 0) {
      // A new or renamed note may be missing now, also when nothing reads it (paused).
      this.set(this.countNotIndexed());
    }
    this.announceChanges();
    return { reads, removed, moved };
  }

  /**
   * Whether the note is indexed as it is now (index-settle design Q1): its current file stamp equals the
   * keyword index's and, with `withVectors`, the stored index's. A note that is gone counts once neither
   * index holds it. Reads the stamp only, never the note's text.
   */
  holdsAsNow(path: string, withVectors: boolean): boolean {
    const { store, keywords, reader } = this.deps;
    const stamp = reader.stamp(path);
    if (!stamp) return !this.holds(path);
    return sameStamp(keywords.stampOf(path), stamp) && (!withVectors || sameStamp(store.stampOf(path), stamp));
  }

  /** The held notes that wait for Obsidian's metadata. */
  undecided(): string[] {
    return [...this.kept].filter((path) => this.holds(path));
  }

  private holds(path: string): boolean {
    return this.deps.store.hasNote(path) || this.deps.keywords.stampOf(path) !== null;
  }

  /** Whether a search can return the note: also a keyword copy that is out of date. */
  private searchable(path: string): boolean {
    return this.deps.store.hasNote(path) || this.deps.keywords.has(path);
  }

  /** Tells the listeners what changed since the last time, if anything. */
  private announceChanges(): void {
    if (this.disposed || this.changed.size === 0) return;
    const paths = [...this.changed].sort();
    this.changed.clear();
    this.events.emit('changed', paths);
  }

  private keep(path: string): void {
    if (this.holds(path)) this.kept.add(path);
  }

  /** Takes a note out of the index and the keyword index; true when the index had it. */
  private dropNote(path: string): boolean {
    if (this.searchable(path)) this.changed.add(path);
    this.deps.keywords.remove(path);
    return this.deps.store.removeNote(path);
  }

  /** The notes the index or the keyword index holds. */
  private heldPaths(): Set<string> {
    return new Set([...this.deps.store.paths(), ...this.deps.keywords.paths()]);
  }

  /** The pause and "Index on this device", for the status (`IndexSync` decides them). */
  setAutomatic(flags: { readonly paused: boolean; readonly deviceOff: boolean }): void {
    if (flags.paused !== this.current.paused || flags.deviceOff !== this.current.deviceOff) this.set(flags);
  }

  /** One pass over the notes: how many are in scope and not in the index. */
  refreshNotIndexed(): void {
    if (this.disposed) return;
    const counted = this.countNotIndexed();
    if (counted.notIndexed !== this.current.notIndexed || counted.keywordNotIndexed !== this.current.keywordNotIndexed) this.set(counted);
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

  private stopped(run: Run): boolean {
    return this.disposed || run.cancelled !== null;
  }

  /** Like `stopped`, but a user cancel that is letting the keyword index read the vault does not count. */
  private halted(run: Run): boolean {
    return this.disposed || (run.cancelled !== null && !run.finishKeywords);
  }

  /** Where a note is read: a run that embeds stops at once, one that only reads keywords finishes its read. */
  private cutOff(run: Run): boolean {
    return run.embed ? this.stopped(run) : this.halted(run);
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
    this.set({ state: 'loading', error: undefined, keywordNotIndexed: null });
    try {
      const result = await store.load();
      if (this.disposed) return;
      if (result.outcome === 'failed') {
        this.set({ state: 'error', error: { code: 'load-failed', message: errorMessage('load-failed') } });
        return;
      }
      if (result.outcome !== 'loaded') {
        // Counted only if it was before: a load that finds nothing does not list the vault.
        this.set({ state: 'idle', ...(this.current.notIndexed === null ? {} : this.countNotIndexed()) });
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
      this.announceChanges();
      if (removed > 0) await this.save();
      const ready = await deps.model.isReady();
      if (this.disposed) return;
      const { notes, sections } = store.counts();
      this.set({
        state: notes > 0 ? 'ready' : 'idle',
        modelMissing: !ready,
        updatedAt: result.builtAt,
        ...this.countNotIndexed(),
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
    const present = new Set(this.deps.vault.markdownPaths());
    let removed = 0;
    for (const path of this.heldPaths()) {
      if (!present.has(path)) {
        if (this.dropNote(path)) removed++;
      } else if (this.leftScope(path) && this.dropNote(path)) removed++;
    }
    return removed;
  }

  /** Out of scope for certain; a note not decided yet is kept and remembered. */
  private leftScope(path: string): boolean {
    const decision = this.deps.scope.decide(path);
    if (decision.inScope) return false;
    if (decision.reason !== 'pending') return true;
    this.keep(path);
    return false;
  }

  private async runDelete(earlier: readonly Promise<unknown>[]): Promise<void> {
    this.loadStarted = true;
    await Promise.all(earlier);
    const stored = this.deps.store.paths();
    const result = await this.deps.store.destroy();
    this.kept.clear();
    for (const path of stored) if (!this.deps.store.hasNote(path)) this.changed.add(path);
    if (this.disposed) return;
    this.set({
      state: 'idle',
      progress: undefined,
      running: undefined,
      lastRun: undefined,
      updatedAt: undefined,
      error: undefined,
      ...this.countNotIndexed(),
    });
    this.announceChanges();
    // A failed delete is warned about by the store.
    if (result.ok) this.deps.log.info('Index deleted on this device');
  }

  /** One pass: the notes in scope that the index lacks, and those the keyword index lacks. */
  private countNotIndexed(): { readonly notIndexed: number; readonly keywordNotIndexed: number } {
    const { vault, scope, store, keywords } = this.deps;
    let notIndexed = 0;
    let keywordNotIndexed = 0;
    for (const path of vault.markdownPaths()) {
      if (!scope.decide(path).inScope) continue;
      if (!store.hasNote(path)) notIndexed++;
      if (keywords.stampOf(path) === null) keywordNotIndexed++;
    }
    return { notIndexed, keywordNotIndexed };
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
        if (this.halted(run)) return await this.end(run);
      }
      const ready = await deps.model.isReady();
      if (this.disposed) return { outcome: 'cancelled' };
      this.setModelMissing(!ready);
      if (!ready) {
        if (run.reason === 'user') {
          deps.log.info('Index build refused', { reason: 'model-missing' });
          return { outcome: 'refused', reason: 'model-missing' };
        }
        // A run on its own still keeps the keyword index current.
        run.embed = false;
      }
      run.error = run.embed ? undefined : this.current.error;
      this.set({
        state: 'indexing',
        progress: undefined,
        error: run.error,
        running: this.runningOf(run),
        ...(run.kind === 'reconcile' && run.embed ? { lastRun: undefined } : {}),
      });
      if (run.kind === 'reconcile') {
        deps.log.info('Index build started', {
          inScope: deps.scope.count().inScope,
          model: deps.entry.id,
          dimensions: deps.entry.dimensions,
          reason: run.reason,
          embed: run.embed,
        });
      }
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
    const reconcile = run.kind === 'reconcile';
    // A sync takes each note as it is: one without metadata is read at its `changed` event.
    // A cancel that lets the keyword index finish its read keeps this wait; any other stop ends it.
    if (reconcile && !this.halted(run)) await this.waitForMetadata(run);
    if (this.halted(run)) return;
    run.total = reconcile ? deps.scope.count().inScope : run.paths.length;
    if (reconcile && run.embed && !this.stopped(run)) this.noticeIfFirstBuild(run, run.total);
    this.progress(run);

    const builtNow = { chunker: CHUNKER_VERSION, properties: this.indexedProperties() };
    if (run.embed) {
      // An empty store has no older split: what this run stores is split with the current values.
      if (!deps.store.builtWith) deps.store.markBuiltWith(builtNow.chunker, builtNow.properties);
      run.resplit = !sameBuiltWith(deps.store.builtWith, builtNow);
    }
    run.lastSave = deps.now();

    const paths = reconcile ? deps.vault.markdownPaths() : run.paths;
    if (reconcile) this.removeGone(run, paths);
    if (run.embed) {
      await this.keywordPass(run, paths);
      // The keyword index has read every note now: reported before the embedding, not after it.
      if (reconcile && !this.halted(run)) deps.keywords.reconciled();
    }
    const queue: QueuedText[] = [];
    for (const path of paths) {
      if (this.cutOff(run)) return;
      await this.indexNote(run, path, queue);
      while (queue.length >= BATCH_SIZE && !this.stopped(run)) await this.embedBatch(run, queue);
    }
    while (queue.length > 0 && !this.stopped(run)) await this.embedBatch(run, queue);
    if (!reconcile || this.cutOff(run)) return;
    // Only a re-split that reached its end has split every note with the new values.
    if (run.resplit) deps.store.markBuiltWith(builtNow.chunker, builtNow.properties);
    if (!run.embed) deps.keywords.reconciled();
  }

  /**
   * Before anything is embedded: puts the notes in scope that the keyword index lacks or holds older
   * into it, so keyword search is complete whatever the embedding takes. Counts nothing and reports
   * nothing; the pass that follows does both.
   */
  private async keywordPass(run: Run, paths: readonly string[]): Promise<void> {
    const { scope, reader, keywords, store } = this.deps;
    let put = 0;
    for (const path of paths) {
      if (this.halted(run)) return;
      if (!scope.decide(path).inScope) continue;
      const stamp = reader.stamp(path);
      if (sameStamp(keywords.stampOf(path), stamp)) continue;
      let split: SplitNote;
      try {
        const read = await reader.read(path);
        if (read.kind !== 'note') continue;
        split = { note: read.note, sections: splitSections(read.note) };
      } catch {
        continue;
      }
      if (this.halted(run)) return;
      if (!this.putKeywords(path, split)) continue;
      put++;
      if (run.carried.size < BATCH_SIZE && (run.resplit || !sameStamp(store.stampOf(path), stamp))) run.carried.set(path, split);
    }
    // For the search's `partial`; no listener shows it, so nothing is announced.
    if (put > 0) this.current = { ...this.current, keywordNotIndexed: this.countNotIndexed().keywordNotIndexed };
  }

  /** Puts a note that was just read into the keyword index, unless it left scope or the vault meanwhile. */
  private putKeywords(path: string, { note, sections }: SplitNote): boolean {
    if (this.deps.reader.stamp(path) === null || !this.deps.scope.decide(path).inScope) return false;
    this.deps.keywords.put(note, sections);
    this.changed.add(path);
    return true;
  }

  /** A run on its own that fills an empty index shows its notice, once (design D10). */
  private noticeIfFirstBuild(run: Run, inScope: number): void {
    if (run.notice || this.emptyBuildNoticeShown || inScope === 0 || this.deps.store.counts().notes > 0) return;
    this.emptyBuildNoticeShown = true;
    run.notice = true;
    this.set({ running: this.runningOf(run) });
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
    for (const path of this.heldPaths()) {
      if (!present.has(path) && this.dropNote(path)) run.removed++;
    }
  }

  /**
   * Reads one note, if the scope allows it and the index or the keyword index is behind, puts it into
   * the keyword index and, in a run that embeds, queues its parts.
   */
  private async indexNote(run: Run, path: string, queue: QueuedText[]): Promise<void> {
    const { deps } = this;
    const decision = deps.scope.decide(path);
    if (!decision.inScope) {
      if (decision.reason === 'pending') {
        // Not read, and what an earlier build stored is kept until the metadata decides it.
        run.skipped.pending++;
        this.keep(path);
      } else {
        run.outOfScope++;
        // What is out of scope now is not kept from an earlier build.
        if (this.dropNote(path)) run.removed++;
      }
      this.passed(run);
      return;
    }
    this.kept.delete(path);

    const stamp = deps.reader.stamp(path);
    const vectorStale = run.embed && (run.resplit || !sameStamp(deps.store.stampOf(path), stamp));
    const keywordStale = !sameStamp(deps.keywords.stampOf(path), stamp);
    if (!vectorStale && !keywordStale) {
      run.unchanged++;
      run.done++;
      this.progress(run);
      return;
    }

    let split = run.carried.get(path);
    run.carried.delete(path);
    if (!split || !sameStamp(split.note.stamp, stamp)) {
      let read: NoteRead;
      run.read++;
      try {
        read = await deps.reader.read(path);
      } catch {
        if (!this.cutOff(run)) this.noteFailed(run, path, 'read-failed');
        return;
      }
      if (this.cutOff(run)) return;
      if (read.kind !== 'note') {
        if (read.kind === 'no-metadata') {
          run.skipped.noMetadata++;
          this.readAgain(run, path);
        } else {
          run.skipped.missing++;
          if (this.dropNote(path)) run.removed++;
        }
        run.done++;
        this.progress(run);
        return;
      }
      try {
        split = { note: read.note, sections: splitSections(read.note) };
      } catch (error) {
        this.noteFailed(run, path, error instanceof StaleMetadata ? 'stale-metadata' : 'split-failed');
        return;
      }
      // What the keyword pass has put is not put again, unless the file changed since.
      if (keywordStale) this.putKeywords(path, split);
    } else {
      run.read++;
    }
    if (!vectorStale) {
      // Read for the keyword index only.
      if (run.embed) run.unchanged++;
      run.done++;
      this.progress(run);
      return;
    }

    let parts: { section: StoredSection; text: string }[];
    try {
      parts = this.compose(split);
    } catch {
      this.noteFailed(run, path, 'split-failed');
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
      stamp: split.note.stamp,
      sections: parts.map((part) => part.section),
      vectors,
      reused: parts.length - missing.length,
      remaining: missing.length,
      failed: false,
    };
    if (missing.length === 0) this.storeNote(run, note);
    else queue.push(...missing.map((index) => ({ note, index, text: parts[index].text })));
  }

  /** A sync counts every one of its notes; a reconcile only those in scope. */
  private passed(run: Run): void {
    if (run.kind !== 'sync') return;
    run.done++;
    this.progress(run);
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
  private compose({ note, sections }: SplitNote): { section: StoredSection; text: string }[] {
    const indexed = this.deps.scope.properties().indexed;
    return sections.flatMap((section) => {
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
      this.changed.add(note.path);
      run.notes++;
      run.sections += note.sections.length;
      run.reused += note.reused;
      const now = this.deps.now();
      if (now - run.lastSave >= SAVE_INTERVAL_MS) {
        run.lastSave = now;
        run.saves.add(this.save());
        this.announceChanges();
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
      reason: run.reason,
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

  /** The new status after a run, whatever its outcome; only a reconcile is the "last run". */
  private settle(run: Run, state: IndexStatus['state'], lastRun: RunSummary, error?: IndexStatus['error']): void {
    const changed = run.notes > 0 || run.removed > 0;
    // A run that did not embed has no say about a failure from before, nor about the last run.
    const failed = error ?? run.error;
    this.set({
      state: failed ? 'error' : state,
      progress: undefined,
      running: undefined,
      ...(run.kind === 'reconcile' && run.embed ? { lastRun } : {}),
      error: failed,
      ...this.countNotIndexed(),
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
    const line = { saves: saved.length, buckets: sum('buckets'), bytes: sum('bytes'), ms: sum('ms') };
    this.deps.log[run.kind === 'sync' ? 'debug' : 'info']('Index saved', line);
  }

  /** A run that reached its end or was cancelled. */
  private async end(run: Run): Promise<BuildResult> {
    if (this.disposed) return { outcome: 'cancelled' };
    const outcome = run.cancelled ? 'cancelled' : 'finished';
    await this.finishSaves(run);
    if (this.disposed) return { outcome: 'cancelled' };
    const summary = this.summary(run, outcome);
    const stored = this.deps.store.counts().notes > 0 ? 'ready' : 'idle';
    if (run.kind === 'sync') {
      this.logSync(run, summary);
      this.settle(run, stored, summary);
    } else if (outcome === 'cancelled') {
      this.deps.log.info('Index build cancelled', { by: summary.by, done: summary.done, total: summary.total });
      this.settle(run, stored, summary);
    } else {
      const { notes, sections, unchanged, reused, skipped, failed, cut, ms, sectionsPerSecond } = summary;
      // A run on its own that changed nothing is no news.
      const news = run.reason === 'user' || notes > 0 || run.removed > 0;
      this.deps.log[news ? 'info' : 'debug']('Index build finished', {
        notes,
        sections,
        unchanged,
        reused,
        removed: run.removed,
        moved: 0,
        bytes: this.deps.store.bytes(),
        skipped,
        failed,
        cut,
        outOfScope: run.outOfScope,
        ms,
        sectionsPerSecond,
        reason: run.reason,
        embed: run.embed,
      });
      this.settle(run, run.embed ? 'ready' : stored, summary);
    }
    this.announceChanges();
    return { outcome };
  }

  private logSync(run: Run, summary: RunSummary): void {
    this.deps.log.debug('Index sync', {
      notes: run.paths.length,
      read: run.read,
      sections: summary.sections - summary.reused,
      reused: summary.reused,
      removed: run.removed + run.applied.removed,
      moved: run.applied.moved,
      failed: summary.failed,
      ms: summary.ms,
    });
  }

  private async fail(run: Run, failure: BuildFailure): Promise<BuildResult> {
    const { code } = failure;
    this.deps.log.error('Index build failed', { code, reason: run.reason }, failure.reason);
    await this.finishSaves(run);
    this.settle(run, 'error', this.summary(run, 'failed'), { code, message: errorMessage(code) });
    this.announceChanges();
    return { outcome: 'failed' };
  }

  /** The scope changed: a running build stops, and what left scope is removed at once. */
  private onScopeChange(change: ScopeChange): void {
    if (this.disposed) return;
    this.stop('scope-change');
    // The load asks the scope about every note itself; saving a half-loaded store would lose the rest.
    if (this.loadPass) return;
    const { log, date } = this.deps;
    let removed = 0;
    for (const path of this.heldPaths()) {
      if (this.leftScope(path) && this.dropNote(path)) removed++;
    }
    if (removed > 0) log.info('Notes removed after a scope change', { removed, cause: change.cause });
    this.set({ ...this.countNotIndexed(), ...(removed > 0 ? { updatedAt: date().toISOString() } : {}) });
    this.announceChanges();
    if (removed > 0) void this.save();
  }
}
