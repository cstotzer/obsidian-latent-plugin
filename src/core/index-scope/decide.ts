// The scope decision (index-scope design D4, ADR 0004): pure, over a note's path and facts, the
// compiled rules and Obsidian's answer. Every surface that keeps or serves notes asks this, through
// `IndexScope`; nothing else re-implements it. Exclusion wins, and an unknown never leaks in.

import { compileGlob } from './glob';
import { checkRule, validRules, type Rule, type StoredRuleLine } from './rules';

/** What the rules may read of a note; `tags` as Obsidian's `getAllTags` gives them (with `#`). */
export interface NoteFacts {
  readonly path: string;
  readonly tags: readonly string[];
  readonly frontmatter: Readonly<Record<string, unknown>> | null;
}

export type OutReason =
  | 'not-markdown'
  | 'not-included'
  | 'excluded'
  | 'excluded-by-obsidian'
  | 'obsidian-unavailable'
  | 'pending';

/** `reason` is for L5/L6 and tests; it is never logged per note. */
export type Decision = { readonly inScope: true } | { readonly inScope: false; readonly reason: OutReason };

/** Obsidian's answer for a path: excluded, not, or not readable. */
export type ExcludedAnswer = boolean | 'unavailable';

export interface ScopeRules {
  readonly useObsidianExcludedFiles: boolean;
  readonly includeRules: readonly StoredRuleLine[];
  readonly excludeRules: readonly StoredRuleLine[];
}

type PathMatcher = (path: string) => boolean;
type MetaMatcher = (facts: NoteFacts) => boolean;

export interface CompiledScope {
  readonly useObsidianExcludedFiles: boolean;
  /** At least one valid include rule. */
  readonly hasInclude: boolean;
  /** At least one tag or property rule in either list: only then does a decision read metadata. */
  readonly usesMetadata: boolean;
  readonly includePaths: readonly PathMatcher[];
  readonly includeMeta: readonly MetaMatcher[];
  readonly excludePaths: readonly PathMatcher[];
  readonly excludeMeta: readonly MetaMatcher[];
}

const lower = (text: string): string => text.toLowerCase();
const bareTag = (tag: string): string => lower(tag.startsWith('#') ? tag.slice(1) : tag);

function tagMatcher(value: string): MetaMatcher {
  const wanted = bareTag(value);
  const nested = `${wanted}/`;
  return (facts) =>
    facts.tags.some((tag) => {
      const have = bareTag(tag);
      return have === wanted || have.startsWith(nested);
    });
}

/** Whether one stored value equals the rule's value (design D4, "Property equals"). */
function valueEquals(stored: unknown, wanted: string): boolean {
  const text = lower(wanted.trim());
  const number = text === '' ? NaN : Number(text);
  if (Array.isArray(stored)) return stored.some((element) => !Array.isArray(element) && valueEquals(element, wanted));
  if (typeof stored === 'string') return lower(stored.trim()) === text;
  if (typeof stored === 'boolean') return String(stored) === text;
  if (typeof stored === 'number') return Number.isFinite(number) ? stored === number : lower(String(stored)) === text;
  return false;
}

function propertyMatcher(name: string, value: string | undefined): MetaMatcher {
  const wantedName = lower(name);
  return (facts) => {
    const frontmatter = facts.frontmatter;
    if (!frontmatter) return false;
    for (const key of Object.keys(frontmatter)) {
      if (lower(key) !== wantedName) continue;
      if (value === undefined || valueEquals(frontmatter[key], value)) return true;
    }
    return false;
  };
}

interface Compiled {
  readonly paths: PathMatcher[];
  readonly meta: MetaMatcher[];
}

function compileList(lines: readonly StoredRuleLine[]): Compiled {
  const compiled: Compiled = { paths: [], meta: [] };
  for (const rule of validRules(lines)) {
    if (checkRule(rule) !== null) continue;
    addRule(rule, compiled);
  }
  return compiled;
}

function addRule(rule: Rule, into: Compiled): void {
  switch (rule.kind) {
    case 'folder': {
      const prefix = `${rule.value}/`;
      into.paths.push((path) => path.startsWith(prefix));
      return;
    }
    case 'glob': {
      const glob = compileGlob(rule.value);
      if (glob.kind === 'ok') into.paths.push(glob.matches);
      return;
    }
    case 'tag':
      into.meta.push(tagMatcher(rule.value));
      return;
    case 'property':
      into.meta.push(propertyMatcher(rule.name, rule.value));
      return;
  }
}

/** Compiles the two lists once (globs included); invalid lines are left out. */
export function compileScope(rules: ScopeRules): CompiledScope {
  const include = compileList(rules.includeRules);
  const exclude = compileList(rules.excludeRules);
  return {
    useObsidianExcludedFiles: rules.useObsidianExcludedFiles,
    hasInclude: include.paths.length + include.meta.length > 0,
    usesMetadata: include.meta.length + exclude.meta.length > 0,
    includePaths: include.paths,
    includeMeta: include.meta,
    excludePaths: exclude.paths,
    excludeMeta: exclude.meta,
  };
}

const out = (reason: OutReason): Decision => ({ inScope: false, reason });
const IN: Decision = { inScope: true };

/**
 * Decides one note. `facts` is null while Obsidian has not read the note's metadata.
 * Steps, in this order: not Markdown; Obsidian's list; path exclude; not included when no path
 * include rule matches and no tag or property include rule exists; pending when the answer needs
 * metadata that is not there; tag or property exclude; not included.
 */
export function decide(path: string, facts: NoteFacts | null, scope: CompiledScope, excluded: ExcludedAnswer): Decision {
  if (!lower(path).endsWith('.md')) return out('not-markdown');
  if (scope.useObsidianExcludedFiles) {
    if (excluded === 'unavailable') return out('obsidian-unavailable');
    if (excluded) return out('excluded-by-obsidian');
  }
  if (scope.excludePaths.some((matches) => matches(path))) return out('excluded');
  const pathIncluded = scope.includePaths.some((matches) => matches(path));
  if (scope.hasInclude && !pathIncluded && scope.includeMeta.length === 0) return out('not-included');
  if (facts === null && scope.usesMetadata) return out('pending');
  if (facts !== null && scope.excludeMeta.some((matches) => matches(facts))) return out('excluded');
  if (scope.hasInclude && !pathIncluded && !(facts !== null && scope.includeMeta.some((matches) => matches(facts)))) {
    return out('not-included');
  }
  return IN;
}

/**
 * Decides a note that is no longer in the vault (public-api design D7). Its tags and properties can
 * never be read again, so a tag or property exclude rule cannot apply, a tag or property include rule
 * counts as met, and the path rules and Obsidian's list decide alone. Only for a note the index held,
 * which was in scope when it was indexed.
 */
export function decideGone(path: string, scope: CompiledScope, excluded: ExcludedAnswer): Decision {
  const pathsOnly: CompiledScope = {
    ...scope,
    usesMetadata: false,
    // With a tag or property include rule, no path include rule has to match.
    hasInclude: scope.hasInclude && scope.includeMeta.length === 0,
    includeMeta: [],
    excludeMeta: [],
  };
  return decide(path, null, pathsOnly, excluded);
}
