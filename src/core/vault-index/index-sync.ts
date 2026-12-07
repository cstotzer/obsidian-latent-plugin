// IndexSync (index-sync design D3, D12; ADR 0007): keeps the index following the vault. Each note
// waits 2 s after its last event (a map of deadlines and one timer, so a storm of 1,000 files is
// one batch); a due batch is applied at once (removals and moves) and what has to be read is synced.
//
// Logging (source `vault-index`): counts only; never a note path or note text.

import type { Log } from '../diagnostics/logger';
import type { Timers } from '../embedding/model-files';
import type { NoteReader } from '../ports/note-reader';
import type { VaultEvent, VaultEvents } from '../ports/vault-events';
import type { VaultIndex } from './vault-index';

/** How long a note rests after its last event before it is synced. */
export const SYNC_DELAY_MS = 2_000;

export interface IndexSyncDeps {
  readonly vaultIndex: Pick<VaultIndex, 'load' | 'status' | 'applyChanges' | 'sync' | 'undecided'>;
  readonly events: VaultEvents;
  readonly reader: Pick<NoteReader, 'onMetadataResolved'>;
  readonly timers: Timers;
  /** A clock in milliseconds. */
  readonly now: () => number;
  readonly log: Log;
  /** A shorter wait for tests. */
  readonly delayMs?: number;
}

export class IndexSync {
  /** The notes that changed, each with the time its wait ends. */
  private readonly due = new Map<string, number>();
  /** The new path of a renamed note among them, with the path the index has it under. */
  private readonly renames = new Map<string, string>();
  private timer: unknown = null;
  private readonly ends: (() => void)[] = [];
  private disposed = false;

  constructor(private readonly deps: IndexSyncDeps) {}

  /** Listens to the vault from now on and loads the saved index. Call once, when the layout is ready. */
  async start(): Promise<void> {
    if (this.disposed) return;
    const { events, reader, vaultIndex } = this.deps;
    this.ends.push(events.subscribe((event) => this.onEvent(event)));
    // Notes the load could not decide are decided once Obsidian has read them.
    this.ends.push(reader.onMetadataResolved(() => this.onMetadataResolved()));
    await vaultIndex.load();
  }

  /** On unload: no listener and no timer remains. */
  dispose(): void {
    this.disposed = true;
    for (const end of this.ends.splice(0)) end();
    this.clearTimer();
    this.due.clear();
    this.renames.clear();
  }

  /** Whether a run may start on its own. */
  private allowed(): boolean {
    return !this.deps.vaultIndex.status().modelMissing;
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
    if (applied.reads.length > 0 && this.allowed()) await vaultIndex.sync(applied.reads, applied);
  }
}
