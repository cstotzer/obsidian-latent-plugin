// The settings store: one in-memory copy of the stored data, shared by every
// reader, with typed change events per section (ADR 0002) and versioned,
// serialised writes.

import type { Log } from '../diagnostics/logger';
import { Emitter } from '../events/emitter';
import type { SettingsStorage } from '../ports/settings-storage';
import { isRecord, type SettingsSection } from './section';
import { SETTINGS_VERSION, migrate, readVersion } from './migrations';

/** Why the session is read-only: nothing is written until the plugin loads again. */
export type SettingsIssue =
  | { kind: 'newer-version'; found: number; supported: number }
  | { kind: 'unreadable'; reason: string };

export type SettingsChanged<V, K extends keyof V> = {
  section: K;
  value: V[K];
  /** The section's top-level fields that differ from the last save or load. */
  changed: readonly (keyof V[K] & string)[];
};

export type SectionList<V> = { readonly [K in keyof V]: SettingsSection<V[K] & object> };

/** What loading the storage gave: its data, or the error it rejected with. */
export type LoadResult = { data: unknown } | { error: unknown };

export interface SettingsStoreOptions {
  /** The `plugin-settings` log: warnings and errors of the store go here. */
  log: Log;
}

/** Reading and saving some of the store's sections; what a UI group needs. */
export interface SettingsAccess<V> {
  get<K extends keyof V>(id: K): V[K];
  save<K extends keyof V>(id: K): Promise<void>;
  /** Why the session is read-only (saves are not written), or null. */
  readonly issue: SettingsIssue | null;
  /** Listens for a session becoming read-only after loading; the returned function stops listening. */
  onIssue(listener: (issue: SettingsIssue) => void): () => void;
}

type Snapshot = Record<string, string | undefined>;
type ChangeEvents<V> = { [K in keyof V]: SettingsChanged<V, K> };
type IssueEvents = { issue: SettingsIssue };

function snapshot(value: object): Snapshot {
  const result: Snapshot = {};
  for (const [key, field] of Object.entries(value)) result[key] = JSON.stringify(field);
  return result;
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class SettingsStore<V extends { [K in keyof V]: object }> {
  private readonly values = {} as V;
  private readonly snapshots = {} as Record<keyof V, Snapshot>;
  private readonly changes: Emitter<ChangeEvents<V>>;
  private readonly issues: Emitter<IssueEvents>;
  private readonly log: Log;
  private writes: Promise<void> = Promise.resolve();
  private currentIssue: SettingsIssue | null = null;

  /** Loads the storage and builds every section from it. Writes nothing. */
  static async open<V extends { [K in keyof V]: object }>(
    storage: SettingsStorage,
    sections: SectionList<V>,
    options: SettingsStoreOptions,
  ): Promise<SettingsStore<V>> {
    let loaded: LoadResult;
    try {
      loaded = { data: await storage.load() };
    } catch (error) {
      loaded = { error };
    }
    return new SettingsStore(storage, sections, loaded, options);
  }

  constructor(
    private readonly storage: SettingsStorage,
    private readonly sections: SectionList<V>,
    loaded: LoadResult,
    options: SettingsStoreOptions,
  ) {
    this.log = options.log;
    const onListenerError = (error: unknown) => this.log.error('A settings listener failed:', error);
    this.changes = new Emitter(onListenerError);
    this.issues = new Emitter(onListenerError);

    let data: Record<string, unknown> = {};
    if ('error' in loaded) {
      this.currentIssue = { kind: 'unreadable', reason: reasonOf(loaded.error) };
      this.log.warn('Saved settings could not be read; changes will not be saved:', this.currentIssue.reason);
    } else if (isRecord(loaded.data)) {
      const version = readVersion(loaded.data);
      if (version > SETTINGS_VERSION) {
        this.currentIssue = { kind: 'newer-version', found: version, supported: SETTINGS_VERSION };
        this.logNewer(version);
        data = loaded.data;
      } else {
        data = migrate(loaded.data, version);
        if (version < SETTINGS_VERSION) this.log.info(`Settings migrated from version ${version} to ${SETTINGS_VERSION}`);
      }
    }
    for (const id of Object.keys(sections) as (keyof V)[]) {
      const read = sections[id].read(data);
      this.values[id] = read.value;
      this.snapshots[id] = snapshot(read.value);
      for (const field of read.fellBack) this.log.warn(`Setting fell back to its default: ${field}`);
    }
  }

  /** Why the session is read-only, or null when saves are written. */
  get issue(): SettingsIssue | null {
    return this.currentIssue;
  }

  /** The one live value of a section. Change it in place, then call save(). */
  get<K extends keyof V>(id: K): V[K] {
    return this.values[id];
  }

  /**
   * Saves a section after its value was changed in place. Listeners are told
   * about changed fields at once; the write follows, after earlier writes.
   * Rejects only for this caller when the write itself fails. When the fresh
   * read finds a newer version or an unreadable file, nothing is written, the
   * session becomes read-only and the save resolves.
   */
  save<K extends keyof V>(id: K): Promise<void> {
    const value = this.values[id];
    const before = this.snapshots[id];
    const after = snapshot(value);
    this.snapshots[id] = after;
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((key) => before[key] !== after[key]) as (keyof V[K] & string)[];
    if (changed.length > 0) {
      this.changes.emit(id, { section: id, value, changed });
    }
    return this.enqueue(() => this.write(id));
  }

  /** Changes a section with `change` and saves it. */
  update<K extends keyof V>(id: K, change: (value: V[K]) => void): Promise<void> {
    change(this.values[id]);
    return this.save(id);
  }

  /** Listens to changes of one section; the returned function stops listening. */
  subscribe<K extends keyof V>(id: K, listener: (event: SettingsChanged<V, K>) => void): () => void {
    return this.changes.subscribe(id, listener);
  }

  /** Listens for a session becoming read-only after loading (a write found a newer version or an unreadable file). */
  onIssue(listener: (issue: SettingsIssue) => void): () => void {
    return this.issues.subscribe('issue', listener);
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    const run = this.writes.then(job);
    this.writes = run.catch(() => { /* the caller gets the error; later writes still run */ });
    return run;
  }

  /** Reads the storage again and writes this section's keys on top of it. */
  private async write<K extends keyof V>(id: K): Promise<void> {
    if (this.currentIssue) return;
    let stored: unknown;
    try {
      stored = await this.storage.load();
    } catch (error) {
      // The file became unreadable since the load: never write over it.
      this.becomeReadOnly({ kind: 'unreadable', reason: reasonOf(error) });
      return;
    }
    const base = isRecord(stored) ? stored : {};
    const version = readVersion(base);
    if (version > SETTINGS_VERSION) {
      this.becomeReadOnly({ kind: 'newer-version', found: version, supported: SETTINGS_VERSION });
      return;
    }
    // The section's keys go on top of the fresh data; every key the store does not know stays.
    const patch = this.sections[id].write(this.values[id]);
    const data = { ...migrate(base, version), ...patch, settingsVersion: SETTINGS_VERSION };
    try {
      await this.storage.save(data);
    } catch (error) {
      this.log.error('Saving the settings failed:', reasonOf(error));
      throw error;
    }
  }

  private becomeReadOnly(issue: SettingsIssue): void {
    this.currentIssue = issue;
    if (issue.kind === 'newer-version') this.logNewer(issue.found);
    else this.log.warn('Saved settings could not be read; changes will not be saved:', issue.reason);
    this.issues.emit('issue', issue);
  }

  private logNewer(found: number): void {
    this.log.warn(
      `Saved settings are from a newer version (found ${found}, this version reads up to ${SETTINGS_VERSION}); changes will not be saved`,
    );
  }
}
