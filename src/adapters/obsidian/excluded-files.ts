// ExcludedFiles over Obsidian's "Excluded files" (index-scope design D5). Obsidian has no public
// call for it, so three undocumented names are used, each checked before use and each with a
// fallback; re-check them after every Obsidian update (AGENTS.md "Index scope"):
//   1. `metadataCache.isUserIgnored(path)`: Obsidian's own answer;
//   2. else `vault.getConfig('userIgnoreFilters')`, evaluated here as Obsidian does;
//   3. else 'unavailable' (the scope fails closed).
// `vault.on('config-changed', key)` reports a change of the list (key `userIgnoreFilters`).

import type { EventRef } from 'obsidian';
import type { Log } from '../../core/diagnostics/logger';
import type { ExcludedFiles } from '../../core/ports/excluded-files';

/** The parts of the app this adapter reads, typed defensively: every member may be missing. */
export interface ExcludedFilesApp {
  readonly metadataCache?: { readonly isUserIgnored?: unknown };
  readonly vault?: { readonly getConfig?: unknown; readonly on?: unknown };
}

export interface ExcludedFilesOptions {
  /** Obsidian's `App`; read only through `ExcludedFilesApp`'s defensive view. */
  readonly app: object;
  /** Registers the change event so that it ends on unload (`plugin.registerEvent`). */
  readonly register: (ref: EventRef) => void;
  readonly log: Log;
}

const FILTERS_KEY = 'userIgnoreFilters';

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export class ObsidianExcludedFiles implements ExcludedFiles {
  private readonly listeners = new Set<() => void>();
  private compiledKey: string | null = null;
  private compiled: RegExp[] = [];

  private readonly app: ExcludedFilesApp;

  constructor(private readonly options: ExcludedFilesOptions) {
    this.app = options.app;
    this.subscribeToObsidian();
  }

  available(): boolean {
    return this.isUserIgnored() !== null || this.getConfig() !== null;
  }

  check(path: string): boolean | 'unavailable' {
    const ignored = this.isUserIgnored();
    if (ignored !== null) {
      try {
        return Boolean(ignored(path));
      } catch {
        return 'unavailable';
      }
    }
    const getConfig = this.getConfig();
    if (getConfig === null) return 'unavailable';
    let filters: unknown;
    try {
      filters = getConfig(FILTERS_KEY);
    } catch {
      return 'unavailable';
    }
    return this.patternsFor(filters).some((pattern) => pattern.test(path));
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private isUserIgnored(): ((path: string) => unknown) | null {
    const cache = this.app.metadataCache;
    if (!cache || typeof cache.isUserIgnored !== 'function') return null;
    return (path) => (cache.isUserIgnored as (path: string) => unknown).call(cache, path);
  }

  private getConfig(): ((key: string) => unknown) | null {
    const vault = this.app.vault;
    if (!vault || typeof vault.getConfig !== 'function') return null;
    return (key) => (vault.getConfig as (key: string) => unknown).call(vault, key);
  }

  /** Obsidian's matching: a trimmed entry `/…/` is a regular expression, any other a prefix; both ignore case. */
  private patternsFor(filters: unknown): RegExp[] {
    const entries = Array.isArray(filters) ? filters.filter((entry): entry is string => typeof entry === 'string') : [];
    const key = JSON.stringify(entries);
    if (key === this.compiledKey) return this.compiled;
    const patterns: RegExp[] = [];
    entries.forEach((raw, index) => {
      const entry = raw.trim();
      if (entry === '') return;
      try {
        const source = entry.length > 2 && entry.startsWith('/') && entry.endsWith('/') ? entry.slice(1, -1) : `^${escapeRegExp(entry)}`;
        patterns.push(new RegExp(source, 'i'));
      } catch {
        // Never the entry's text: only its place in the list.
        this.options.log.warn('An Obsidian excluded-files entry is not a valid regular expression', { index });
      }
    });
    this.compiledKey = key;
    this.compiled = patterns;
    return patterns;
  }

  private subscribeToObsidian(): void {
    const vault = this.app.vault;
    if (!vault || typeof vault.on !== 'function') return;
    const on = vault.on as (name: string, callback: (key?: unknown) => void) => EventRef;
    const ref = on.call(vault, 'config-changed', (key) => {
      if (key !== FILTERS_KEY) return;
      for (const listener of [...this.listeners]) listener();
    });
    this.options.register(ref);
  }
}
