// IndexSync (index-sync design D3, D6 to D8, D12; ADR 0007): keeps the index following the vault. Each
// note waits 2 s after its last event (a map of deadlines and one timer, so a storm of 1,000 files
// is one batch); a due batch is applied at once (removals and moves) and what has to be read is
// synced. It also starts a reconcile on its own: after the load, when the model becomes ready, when
// "Index on this device" is switched, after a scope change and every 30 minutes. A failed run starts
// nothing. Notes are read while indexing is not paused, for the keyword index on every device
// (ADR 0008); a run embeds only while "Index on this device" is on and the model is there too.
//
// Logging (source `vault-index`): counts only; never a note path or note text.

import type { Log } from '../diagnostics/logger';
import type { Timers } from '../embedding/model-files';
import type { IndexScope } from '../index-scope/scope';
import type { DeviceIndexing } from '../ports/device-indexing';
import type { NoteReader } from '../ports/note-reader';
import type { VaultEvent, VaultEvents } from '../ports/vault-events';
import type { IndexStatus, RunReason } from './status';
import type { VaultIndex } from './vault-index';

/** How long a note rests after its last event before it is synced. */
export const SYNC_DELAY_MS = 2_000;
/** How often a reconcile runs on its own. */
export const RECONCILE_INTERVAL_MS = 30 * 60_000;

export interface IndexSyncDeps {
  readonly vaultIndex: Pick<
    VaultIndex,
    'load' | 'status' | 'subscribe' | 'applyChanges' | 'sync' | 'reconcile' | 'undecided' | 'stop' | 'setAutomatic'
  >;
  readonly events: VaultEvents;
  readonly reader: Pick<NoteReader, 'onMetadataResolved'>;
  readonly scope: Pick<IndexScope, 'subscribe'>;
  readonly device: DeviceIndexing;
  /** The mobile app (not the mobile layout): "Index on this device" is off there by default. */
  readonly mobileApp: boolean;
  readonly timers: Timers;
  /** A clock in milliseconds. */
  readonly now: () => number;
  readonly log: Log;
  /** Shorter waits for tests. */
  readonly delayMs?: number;
  readonly intervalMs?: number;
}

export class IndexSync {
  /** The notes that changed, each with the time its wait ends. */
  private readonly due = new Map<string, number>();
  /** The new path of a renamed note among them, with the path the index has it under. */
  private readonly renames = new Map<string, string>();
  /** The notes a caller asked to bring in (`hurry`) that have not been taken yet: a later event keeps their deadline. */
  private readonly hurried = new Set<string>();
  private timer: unknown = null;
  private scopeTimer: unknown = null;
  private intervalTimer: unknown = null;
  /** The saved index is loaded: only then does anything start on its own. */
  private loaded = false;
  private modelMissing = false;
  /** Until Resume or a restart; never stored. */
  private paused = false;
  private readonly ends: (() => void)[] = [];
  private disposed = false;

  constructor(private readonly deps: IndexSyncDeps) {}

  /** "Index on this device": the user's choice, else on in the desktop app and off in the mobile app. */
  deviceIndexing(): boolean {
    return this.deps.device.get() ?? !this.deps.mobileApp;
  }

  setDeviceIndexing(on: boolean): void {
    this.deps.device.set(on);
    this.deps.log.info('Index on this device', { on });
    if (!on) {
      this.paused = false;
      this.deps.vaultIndex.stop('device-off');
    }
    this.publish();
    this.updateInterval();
    this.startOnItsOwn(on ? 'device-on' : 'device-off');
  }

  isPaused(): boolean {
    return this.paused;
  }

  /** Stops any run, also a build by hand, until Resume or a restart. */
  pause(): void {
    if (this.paused || !this.deviceIndexing()) return;
    this.paused = true;
    this.deps.vaultIndex.stop('pause');
    this.publish();
    this.updateInterval();
    this.deps.log.info('Indexing paused');
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.publish();
    this.updateInterval();
    this.deps.log.info('Indexing resumed');
    this.startOnItsOwn('resume');
  }

  /** Listens to the vault from now on and loads the saved index. Call once, when the layout is ready. */
  async start(): Promise<void> {
    if (this.disposed) return;
    const { events, reader, scope, vaultIndex } = this.deps;
    this.publish();
    this.modelMissing = vaultIndex.status().modelMissing;
    this.ends.push(vaultIndex.subscribe((status) => this.onStatus(status)));
    // The index has already removed what left scope; the reconcile brings in what entered it.
    this.ends.push(scope.subscribe(() => this.onScopeChange()));
    this.ends.push(events.subscribe((event) => this.onEvent(event)));
    // Notes the load could not decide are decided once Obsidian has read them.
    this.ends.push(reader.onMetadataResolved(() => this.onMetadataResolved()));
    await vaultIndex.load();
    if (this.disposed) return;
    this.loaded = true;
    this.updateInterval();
    this.startOnItsOwn('load');
  }

  /** On unload: no listener and no timer remains. */
  dispose(): void {
    this.disposed = true;
    for (const end of this.ends.splice(0)) end();
    this.clearTimer();
    this.clearScopeTimer();
    this.clearInterval();
    this.due.clear();
    this.renames.clear();
    this.hurried.clear();
  }

  /**
   * Moves the named notes past the 2 s wait (index-settle design Q2): the deadline of a due note becomes
   * now, a note with no deadline yet (its event has not arrived) is queued, and a later event does not
   * push either back until it is taken. The caller passes notes in scope that are behind. Nothing while
   * paused, disposed or before the saved index is loaded (the start reconcile brings them in).
   */
  hurry(paths: readonly string[]): void {
    if (this.disposed || !this.loaded || this.paused) return;
    let moved = 0;
    for (const path of new Set(paths)) {
      this.due.set(path, this.deps.now());
      this.hurried.add(path);
      moved++;
    }
    if (moved === 0) return;
    this.deps.log.debug('Index sync hurried', { notes: moved });
    this.clearTimer();
    this.arm();
  }

  /** Whether a run may start on its own and read notes. */
  private readAllowed(): boolean {
    return !this.paused;
  }

  /** Whether a run that starts now embeds: "Index on this device" on, not paused, the model there. */
  embeds(): boolean {
    return this.deviceIndexing() && !this.paused && !this.deps.vaultIndex.status().modelMissing;
  }

  /** Puts the toggle and the pause into the status. */
  private publish(): void {
    this.deps.vaultIndex.setAutomatic({ paused: this.paused, deviceOff: !this.deviceIndexing() });
  }

  private startOnItsOwn(reason: RunReason): void {
    if (this.disposed || !this.loaded || !this.readAllowed()) return;
    void this.deps.vaultIndex.reconcile(reason, this.embeds());
  }

  private onStatus(status: IndexStatus): void {
    if (status.modelMissing === this.modelMissing) return;
    this.modelMissing = status.modelMissing;
    if (!status.modelMissing) this.startOnItsOwn('model-ready');
  }

  private onScopeChange(): void {
    this.clearScopeTimer();
    this.scopeTimer = this.deps.timers.setTimeout(() => {
      this.scopeTimer = null;
      this.startOnItsOwn('scope-change');
    }, this.deps.delayMs ?? SYNC_DELAY_MS);
  }

  private clearScopeTimer(): void {
    if (this.scopeTimer !== null) this.deps.timers.clearTimeout(this.scopeTimer);
    this.scopeTimer = null;
  }

  private minutes(): number {
    return (this.deps.intervalMs ?? RECONCILE_INTERVAL_MS) / 60_000;
  }

  /** The reconcile timer runs only while a run may start on its own. */
  private updateInterval(): void {
    if (this.disposed || !this.loaded || !this.readAllowed()) this.clearInterval();
    else if (this.intervalTimer === null) this.armInterval();
  }

  private armInterval(): void {
    this.deps.log.debug('Index reconcile scheduled', { minutes: this.minutes() });
    this.intervalTimer = this.deps.timers.setTimeout(() => {
      this.intervalTimer = null;
      this.startOnItsOwn('interval');
      this.updateInterval();
    }, this.deps.intervalMs ?? RECONCILE_INTERVAL_MS);
  }

  private clearInterval(): void {
    if (this.intervalTimer === null) return;
    this.deps.timers.clearTimeout(this.intervalTimer);
    this.intervalTimer = null;
    this.deps.log.debug('Index reconcile timer cleared', { minutes: this.minutes() });
  }

  private onEvent(event: VaultEvent): void {
    if (this.disposed) return;
    if (event.kind === 'renamed') this.onRename(event.oldPath, event.path);
    this.wait(event.path);
  }

  private onRename(oldPath: string, path: string): void {
    // The path the index still has it under, when it is renamed again before it was applied.
    const origin = this.renames.get(oldPath) ?? oldPath;
    this.renames.delete(oldPath);
    this.due.delete(oldPath);
    this.hurried.delete(oldPath);
    // A rename that was waiting for this path leaves its old note behind: look at that one.
    const replaced = this.renames.get(path);
    if (replaced !== undefined && replaced !== origin) this.wait(replaced);
    if (origin === path) this.renames.delete(path);
    else this.renames.set(path, origin);
  }

  private onMetadataResolved(): void {
    if (this.disposed) return;
    for (const path of this.deps.vaultIndex.undecided()) {
      if (!this.due.has(path)) this.wait(path);
    }
  }

  /** Starts the note's wait anew. */
  private wait(path: string): void {
    if (this.hurried.has(path) && this.due.has(path)) return;
    this.due.set(path, this.deps.now() + (this.deps.delayMs ?? SYNC_DELAY_MS));
    this.arm();
  }

  /** One timer, for the earliest wait; a wait that was pushed back is found when it fires. */
  private arm(): void {
    if (this.timer !== null || this.due.size === 0) return;
    let earliest = Infinity;
    for (const deadline of this.due.values()) earliest = Math.min(earliest, deadline);
    this.timer = this.deps.timers.setTimeout(
      () => {
        this.timer = null;
        this.takeDue();
      },
      Math.max(0, earliest - this.deps.now()),
    );
  }

  private clearTimer(): void {
    if (this.timer !== null) this.deps.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  private takeDue(): void {
    const now = this.deps.now();
    const paths: string[] = [];
    const renames = new Map<string, string>();
    for (const [path, deadline] of this.due) {
      if (deadline > now) continue;
      paths.push(path);
      const from = this.renames.get(path);
      if (from !== undefined) renames.set(path, from);
    }
    for (const path of paths) {
      this.due.delete(path);
      this.renames.delete(path);
      this.hurried.delete(path);
    }
    this.arm();
    if (paths.length > 0) void this.apply(paths, renames);
  }

  private async apply(paths: readonly string[], renames: ReadonlyMap<string, string>): Promise<void> {
    const { vaultIndex, log } = this.deps;
    const applied = await vaultIndex.applyChanges({ paths, renames });
    if (this.disposed) return;
    log.debug('Index sync due', { notes: paths.length, reads: applied.reads.length });
    // Not allowed to read now: nothing is queued, the next reconcile finds them by their stamps.
    if (applied.reads.length > 0 && this.readAllowed()) await vaultIndex.sync(applied.reads, applied, this.embeds());
  }
}
