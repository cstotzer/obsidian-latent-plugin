// IndexScope (index-scope design D1, D6, D9, ADR 0004): the one service every surface that keeps or
// serves notes asks "is this note in scope?". It holds the compiled rules, recompiles when the
// section is saved, counts, exposes the property allowlists and announces changes. Logging: counts
// and kinds at info and warn, rule values only at debug, never a decision or a path.

import type { Log } from '../diagnostics/logger';
import { Emitter } from '../events/emitter';
import type { ExcludedFiles } from '../ports/excluded-files';
import type { VaultNotes } from '../ports/vault-notes';
import { compileScope, decide, decideGone, type CompiledScope, type Decision, type NoteFacts } from './decide';
import { issuesOfStored, type RuleLineIssue, type StoredRuleLine } from './rules';
import type { IndexScopeSettings } from './settings';

/** What the service needs of the settings store, for the one section. */
export interface ScopeSettingsSource {
  get(): IndexScopeSettings;
  /** Listens to saved changes; `changed` names the fields that differ. The result stops listening. */
  subscribe(listener: (event: { readonly changed: readonly string[] }) => void): () => void;
}

export interface IndexScopeDeps {
  readonly settings: ScopeSettingsSource;
  readonly vault: VaultNotes;
  readonly excluded: ExcludedFiles;
  readonly log: Log;
  /** A clock in milliseconds, for the debug line of a count. */
  readonly now: () => number;
}

/** Why the scope may have changed; never a value. */
export type ScopeChangeCause = 'rules' | 'obsidian-excluded-files' | 'properties';
export interface ScopeChange {
  readonly cause: ScopeChangeCause;
}

export interface ScopeCount {
  readonly inScope: number;
  readonly total: number;
  /** Notes whose answer depends on metadata Obsidian has not read yet; never in scope. */
  readonly pending: number;
}

export interface ScopeProperties {
  /** Lower-cased names. */
  readonly indexed: ReadonlySet<string>;
  readonly returnable: ReadonlySet<string>;
}

type ScopeEvents = { changed: ScopeChange };

const RULE_FIELDS = ['useObsidianExcludedFiles', 'includeRules', 'excludeRules'];
const PROPERTY_FIELDS = ['indexedProperties', 'returnableProperties'];

/** The number of lines per kind in one list, for the info line. */
function countKinds(lines: readonly StoredRuleLine[]): Record<'folder' | 'glob' | 'tag' | 'property' | 'invalid', number> {
  const counts = { folder: 0, glob: 0, tag: 0, property: 0, invalid: 0 };
  for (const line of lines) counts[line.kind]++;
  return counts;
}

const lowerSet = (names: readonly string[]): ReadonlySet<string> => new Set(names.map((name) => name.toLowerCase()));

export class IndexScope {
  private compiled: CompiledScope;
  private readonly events: Emitter<ScopeEvents>;
  private readonly ends: (() => void)[] = [];
  private warnedUnavailable = false;

  constructor(private readonly deps: IndexScopeDeps) {
    this.events = new Emitter((error) => deps.log.error('A scope listener failed:', error));
    const settings = deps.settings.get();
    this.compiled = this.compile(settings);
    this.warnInvalid('include', settings.includeRules);
    this.warnInvalid('exclude', settings.excludeRules);
    this.ends.push(deps.settings.subscribe((event) => this.onSaved(event.changed)));
    this.ends.push(deps.excluded.onChange(() => this.onObsidianChanged()));
  }

  /** Stops listening to the settings and to Obsidian. */
  dispose(): void {
    for (const end of this.ends.splice(0)) end();
  }

  /** Whether this note is in scope; the metadata comes from the vault port. */
  decide(path: string): Decision {
    const facts = this.compiled.usesMetadata ? this.deps.vault.facts(path) : null;
    return decide(path, facts, this.compiled, this.askObsidian(path));
  }

  /** As `decide` for a note in the vault; a note that is gone is decided by its path alone. */
  decideGone(path: string): Decision {
    if (this.deps.vault.exists(path)) return this.decide(path);
    return decideGone(path, this.compiled, this.askObsidian(path));
  }

  /** The same decision for a caller that already holds the note's facts. */
  decideFacts(facts: NoteFacts): Decision {
    return decide(facts.path, facts, this.compiled, this.askObsidian(facts.path));
  }

  /** One pass over the Markdown notes: how many are in scope, in all, and not decided yet. */
  count(): ScopeCount {
    const started = this.deps.now();
    const paths = this.deps.vault.markdownPaths();
    let inScope = 0;
    let pending = 0;
    for (const path of paths) {
      const decision = this.decide(path);
      if (decision.inScope) inScope++;
      else if (decision.reason === 'pending') pending++;
    }
    const counted = { inScope, total: paths.length, pending };
    this.deps.log.debug('Index scope counted', { ...counted, ms: Math.round(this.deps.now() - started) });
    return counted;
  }

  /** The two property allowlists, lower-cased and independent of each other and of the scope. */
  properties(): ScopeProperties {
    const settings = this.deps.settings.get();
    return { indexed: lowerSet(settings.indexedProperties), returnable: lowerSet(settings.returnableProperties) };
  }

  isIndexed(name: string): boolean {
    return this.properties().indexed.has(name.toLowerCase());
  }

  isReturnable(name: string): boolean {
    return this.properties().returnable.has(name.toLowerCase());
  }

  /** Whether this Obsidian lets Latent read its excluded files (the group shows a line when it does not). */
  obsidianExcludedFilesAvailable(): boolean {
    return this.deps.excluded.available();
  }

  /** The issues of the stored lines of one list, as the box shows them again. */
  issues(list: 'include' | 'exclude'): RuleLineIssue[] {
    const settings = this.deps.settings.get();
    return issuesOfStored(list === 'include' ? settings.includeRules : settings.excludeRules);
  }

  /** Calls `listener` for each change that may move notes in or out of scope; the result removes it. */
  subscribe(listener: (change: ScopeChange) => void): () => void {
    return this.events.subscribe('changed', listener);
  }

  private compile(settings: IndexScopeSettings): CompiledScope {
    return compileScope(settings);
  }

  /** Obsidian's answer, asked only while the toggle is on; the unreadable list is warned about once. */
  private askObsidian(path: string): boolean | 'unavailable' {
    if (!this.compiled.useObsidianExcludedFiles) return false;
    const answer = this.deps.excluded.check(path);
    if (answer === 'unavailable' && !this.warnedUnavailable) {
      this.warnedUnavailable = true;
      this.deps.log.warn("Obsidian's excluded files cannot be read; no note is in scope while Use Obsidian's excluded files is on", {
        useObsidianExcludedFiles: true,
      });
    }
    return answer;
  }

  private warnInvalid(list: 'include' | 'exclude', lines: readonly StoredRuleLine[]): void {
    for (const issue of issuesOfStored(lines)) {
      this.deps.log.warn('Invalid scope rule', { list, line: issue.line, reason: issue.reason });
    }
  }

  private onSaved(changed: readonly string[]): void {
    const settings = this.deps.settings.get();
    const rulesChanged = changed.some((field) => RULE_FIELDS.includes(field));
    const propertiesChanged = changed.some((field) => PROPERTY_FIELDS.includes(field));
    if (rulesChanged) this.compiled = this.compile(settings);
    if (changed.includes('includeRules')) this.warnInvalid('include', settings.includeRules);
    if (changed.includes('excludeRules')) this.warnInvalid('exclude', settings.excludeRules);
    const count = this.count();
    this.deps.log.info('Index scope changed', {
      include: countKinds(settings.includeRules),
      exclude: countKinds(settings.excludeRules),
      useObsidianExcludedFiles: settings.useObsidianExcludedFiles,
      ...count,
      indexedProperties: settings.indexedProperties.length,
      returnableProperties: settings.returnableProperties.length,
    });
    // The values go to the log at debug only.
    this.deps.log.debug('Index scope rules', {
      includeRules: settings.includeRules,
      excludeRules: settings.excludeRules,
      indexedProperties: settings.indexedProperties,
      returnableProperties: settings.returnableProperties,
    });
    if (rulesChanged) this.emit('rules');
    if (propertiesChanged) this.emit('properties');
  }

  /** Obsidian reports a change of its excluded files; it only matters while the toggle is on. */
  private onObsidianChanged(): void {
    if (!this.compiled.useObsidianExcludedFiles) return;
    this.emit('obsidian-excluded-files');
  }

  private emit(cause: ScopeChangeCause): void {
    this.deps.log.debug('Index scope event', { cause });
    this.events.emit('changed', { cause });
  }
}
