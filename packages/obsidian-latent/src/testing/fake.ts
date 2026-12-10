// A fake of `api.v1` for callers' tests (api-conformance design D2). In memory, no timer, no I/O,
// no dependency, and it never logs.

import { createLatentError, type LatentError, type LatentErrorCode, type NotReadyReason } from '../errors';
import type {
  Filter,
  FindNoteResponse,
  Hit,
  IndexChange,
  IndexStatus,
  LatentApi,
  LatentV1,
  LinkHit,
  LinksResponse,
  Locator,
  Match,
  NoteMatch,
  OutlineEntry,
  Relevance,
  SearchResponse,
  SearchScope,
  SectionText,
  SettleResult,
  Unsubscribe,
} from '../v1';
import { prepareName } from './names';
import { filled, parseNote, tokenize, type HeadingStep, type Lines, type ParsedNote, type Section } from './markdown';
import {
  checkFindNote,
  checkLinks,
  checkReadSection,
  checkRelated,
  checkSearch,
  checkSettle,
  compileFilter,
  isUsableFilter,
  MAX_SCOPE_NAME_LENGTH,
  throwIfAborted,
  type FindNoteRequest,
  type LinksRequest,
  type RankedRequest,
  type ReadRequest,
  type RelatedRequest,
  type SearchRequest,
  type SettleRequest,
} from './requests';

/** A note of the fake: its Markdown, or the Markdown with the time it was last modified. */
export type FakeNote =
  | string
  | {
      /** The whole file, frontmatter included. */
      readonly markdown: string;
      /** An ISO date-time; without it a `modified` filter never matches the note. */
      readonly modified?: string;
    };

/** A search scope of the fake: a name and the filter behind it (a real Latent keeps the filter as JSON text). */
export interface FakeScope {
  /** The name a caller passes as `scope`; 1 to 40 characters after trimming. */
  readonly name: string;
  /** Which notes the scope holds, checked as a caller's `where` is. */
  readonly where: Filter;
}

/**
 * The links of the fake, by source note: `out` holds the targets the note links, each with how often
 * (a target that is not a held `.md` note is left out, as an attachment is), and `unresolved` the link
 * texts that resolve to no file. Backlinks are the other way round. The fake does not read links from
 * the Markdown.
 */
export type FakeLinks = Readonly<
  Record<string, { readonly out?: Readonly<Record<string, number>>; readonly unresolved?: Readonly<Record<string, number>> }>
>;

/** The options of `createFakeLatent`. */
export interface FakeLatentOptions {
  /** The notes by vault path; only `.md` paths are notes. */
  readonly notes: Readonly<Record<string, FakeNote>>;
  /** Note paths, or folders written with a trailing `/`, that are never returned or named. */
  readonly excluded?: readonly string[];
  /** The properties a filter may name, without regard to case. */
  readonly returnableProperties?: readonly string[];
  /** Merged over the default status. */
  readonly status?: Partial<IndexStatus>;
  /** Whether search by meaning works; true by default. */
  readonly semantic?: boolean;
  /**
   * The user's search scopes, in order. A scope is usable when its name is 1 to 40 characters after trimming, is not
   * taken by a scope above (ignoring case) and its `where` is a valid filter naming returnable properties only.
   */
  readonly scopes?: readonly FakeScope[];
  /** The links between the notes, answered by `links`; none by default. */
  readonly links?: FakeLinks;
  /**
   * The cutoff level a `search` or `related` uses when it names none, as the user's "Result cutoff"
   * is in Latent. `all` by default, so that no hit is cut (Latent's own default is `normal`).
   */
  readonly relevance?: Relevance;
}

/** Drives the fake from a test. */
export interface FakeControl {
  /** Merges into the status and calls the status listeners at once. */
  setStatus(status: Partial<IndexStatus>): void;
  /** Adds or changes a note, or removes it with null; calls the index listeners unless it is excluded. */
  setNote(path: string, note: FakeNote | null): void;
  /** Holds these paths: `settle` names them in `pending` until they are released, whatever its `timeoutMs`; excluded paths are never named. */
  holdSettle(paths: readonly string[]): void;
  /** Releases held paths; `setNote` releases its path too. */
  releaseSettle(paths: readonly string[]): void;
  /** Replaces the search scopes: the next `scopes()`, and the next `search` or `related` with a `scope`, see the new ones. */
  setScopes(scopes: readonly FakeScope[]): void;
  /** Replaces the links: the next `links` call sees the new ones. */
  setLinks(links: FakeLinks): void;
  /** Makes the next `search`, `related`, `readSection`, `settle`, `scopes`, `links` or `findNote` reject with this code, once. */
  failNext(code: LatentErrorCode, reason?: NotReadyReason): void;
  /** As when Latent is disabled: every later call rejects `not-ready`, reason `unloaded`. */
  unload(): void;
}

/** What `createFakeLatent` returns. */
export interface FakeLatent {
  /** What the Latent plugin instance holds as `api`, for `getAPI` on a fake `app`. */
  readonly api: LatentApi;
  /** The fake `api.v1`. */
  readonly v1: LatentV1;
  /** Drives the fake. */
  readonly control: FakeControl;
}

const FEATURES: readonly string[] = ['search', 'related', 'read-section', 'events', 'link', 'settle', 'scopes', 'links', 'find-note', 'outline', 'relevance'];
const SNIPPET_LENGTH = 160;
/** The share of the best candidate's words a neighbour of a note or section needs, per level. */
const NEIGHBOUR_SHARE: Readonly<Record<Exclude<Relevance, 'all'>, number>> = { strict: 3 / 4, normal: 1 / 2, loose: 0 };

/** How a candidate passed at a level, or null when it is cut. `share` is of the query's words it holds. */
function matchOf(share: number, best: number, level: Exclude<Relevance, 'all'>, neighbour: boolean, byMeaning: boolean): Match | null {
  if (neighbour) return share >= best * NEIGHBOUR_SHARE[level] ? (byMeaning ? 'strong' : 'keyword') : null;
  if (level === 'strict' ? share < 1 : level === 'normal' && share < 1 / 2) return null;
  if (!byMeaning) return 'keyword';
  return share >= 1 / 2 ? 'strong' : 'weak';
}
/** A note with this many neighbours or more is a hub. */
const HUB_DEGREE = 30;

interface HeldNote {
  readonly parsed: ParsedNote;
  readonly modified: number | null;
}

const isMarkdown = (path: string): boolean => path.toLowerCase().endsWith('.md');
const titleOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');

const sameHeadings = (a: readonly HeadingStep[], b: readonly HeadingStep[]): boolean =>
  a.length === b.length && a.every((step, i) => step.text === b[i].text && step.ordinal === b[i].ordinal);

const sameLines = (a: Lines, b: Lines | null): boolean => b !== null && a[0] === b[0] && a[1] === b[1];

function locatorOf(path: string, headings: readonly HeadingStep[] | null, lines?: Lines): Locator {
  return {
    path,
    ...(headings ? { headings: headings.map((step) => step.text) } : {}),
    ...(headings?.some((step) => step.ordinal > 1) ? { headingOrdinals: headings.map((step) => step.ordinal) } : {}),
    ...(lines ? { lines: [lines[0], lines[1]] as const } : {}),
  };
}

/** The path without `.md`, and the last heading. Latent uses Obsidian's shortest unique name instead. */
function linkOf(path: string, headings: readonly HeadingStep[] | null): string {
  const note = path.replace(/\.md$/i, '');
  const heading = headings?.[headings.length - 1]?.text.replace(/[#|^:[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
  return heading ? `${note}#${heading}` : note;
}

/** The words of a section: its heading path, the note's name and its text. */
const wordsOf = (path: string, section: Section): string[] =>
  tokenize([titleOf(path), ...section.headings.map((step) => step.text), section.text].join('\n'));

/** Whole lines while they fit; a longer first line is cut, never through a surrogate pair. */
function cutAt(text: string, maxChars: number): string {
  const lineBreak = text.lastIndexOf('\n', maxChars);
  if (lineBreak > 0) return text.slice(0, lineBreak).trimEnd();
  const code = text.charCodeAt(maxChars - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? maxChars - 1 : maxChars);
}

/** Without the keys set to undefined, so that the status stays plain data. */
const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, held]) => held !== undefined)) as T;

/** Listeners of one event; one that throws does not stop the next. */
function listenerSet<E>(): { add(listener: (event: E) => void): Unsubscribe; emit(event: () => E): void; clear(): void } {
  const listeners = new Set<(event: E) => void>();
  return {
    add(listener) {
      const held = (event: E): void => listener(event);
      listeners.add(held);
      return () => {
        listeners.delete(held);
      };
    },
    emit(event) {
      for (const listener of [...listeners]) {
        try {
          listener(event());
        } catch {
          // The fake has no logger, and a caller's test must see its own assertions only.
        }
      }
    },
    clear: () => listeners.clear(),
  };
}

/**
 * A fake of Latent's API over a few Markdown notes, for the tests of a caller's plugin. It ranks by
 * the query's words in every mode, deterministically; it does not imitate Latent's ranking, snippets
 * or Obsidian's link names.
 *
 * @param options - see `FakeLatentOptions`.
 */
export function createFakeLatent(options: FakeLatentOptions): FakeLatent {
  const { excluded = [], semantic = true } = options;
  const returnable = new Set((options.returnableProperties ?? []).map((name) => name.toLowerCase()));
  const isReturnable = (name: string): boolean => returnable.has(name.toLowerCase());
  const isExcluded = (path: string): boolean => excluded.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry));

  const notes = new Map<string, HeldNote>();
  const hold = (path: string, note: FakeNote): void => {
    const { markdown, modified } = typeof note === 'string' ? { markdown: note, modified: undefined } : note;
    const time = modified === undefined ? Number.NaN : Date.parse(modified);
    notes.set(path, { parsed: parseNote(markdown), modified: Number.isNaN(time) ? null : time });
  };
  for (const [path, note] of Object.entries(options.notes)) {
    if (isMarkdown(path)) hold(path, note);
  }
  /** What a search can return, in path order. */
  const inScope = (): [string, HeldNote][] =>
    [...notes].filter(([path]) => !isExcluded(path)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  let scopes: FakeScope[] = (options.scopes ?? []).map(({ name, where }) => ({ name, where: structuredClone(where) }));
  const keyOf = (name: string): string => name.trim().toLowerCase();
  /** Each scope with whether it is usable now: the first of two equal names is the one that counts. */
  const scopeStates = (): { scope: FakeScope; usable: boolean }[] => {
    const seen = new Set<string>();
    return scopes.map((scope) => {
      const name = scope.name.trim();
      const taken = seen.has(keyOf(name));
      seen.add(keyOf(name));
      const usable = name !== '' && name.length <= MAX_SCOPE_NAME_LENGTH && !taken && isUsableFilter(scope.where, isReturnable);
      return { scope, usable };
    });
  };
  /** The filter of the usable scope with this name; anything else is `invalid-argument`. */
  const scopeFilter = (name: unknown): Filter => {
    if (typeof name !== 'string' || name.trim() === '') throw createLatentError('invalid-argument');
    const found = scopeStates().find(({ scope }) => keyOf(scope.name) === keyOf(name));
    if (!found?.usable) throw createLatentError('invalid-argument');
    return found.scope.where;
  };

  let links: FakeLinks = structuredClone(options.links ?? {});

  let unloaded = false;
  /** The paths `settle` keeps pending. */
  const held = new Set<string>();
  let overrides: Partial<IndexStatus> = { ...options.status };
  let failure: LatentError | null = null;
  const statusListeners = listenerSet<IndexStatus>();
  const indexListeners = listenerSet<IndexChange>();

  const status = (): IndexStatus => {
    if (unloaded) return { state: 'starting', counts: { notes: 0, sections: 0 }, semantic: false };
    const held = inScope();
    const counts = { notes: held.length, sections: held.reduce((sum, [, note]) => sum + note.parsed.sections.length, 0) };
    return structuredClone(defined<IndexStatus>({ state: 'ready', counts, semantic, ...overrides }));
  };

  /**
   * The sections that hold any of the words, best first, then by path and line, with the cutoff on
   * them; `cut` is absent when none ran. A `neighbour` ranking (of a note or section) is judged
   * against its best candidate.
   */
  function rank(
    terms: readonly string[],
    { level, limit, where, relevance }: RankedRequest,
    { neighbour = false, byMeaning = semantic, skip = () => false }: { neighbour?: boolean; byMeaning?: boolean; skip?: (path: string, section: Section) => boolean } = {},
  ): { hits: Hit[]; cut?: number } {
    const wanted = [...new Set(terms)];
    const matches = where ? compileFilter(where) : null;
    const scored: { path: string; section: Section; score: number }[] = [];
    for (const [path, { parsed, modified }] of inScope()) {
      if (matches && !matches({ path, tags: parsed.tags, properties: parsed.properties, modified })) continue;
      for (const section of parsed.sections) {
        if (skip(path, section)) continue;
        const words = new Set(wordsOf(path, section));
        const found = wanted.filter((term) => words.has(term)).length;
        if (found > 0) scored.push({ path, section, score: found / wanted.length });
      }
    }
    // The sort keeps the order of path and line among equal scores.
    scored.sort((a, b) => b.score - a.score);
    const seen = new Set<string>();
    const candidates = level === 'note' ? scored.filter(({ path }) => !seen.has(path) && seen.add(path)) : scored;
    const cutoff = relevance ?? options.relevance ?? 'all';
    const best = candidates[0]?.score ?? 0;
    const passed = candidates.flatMap((candidate): (typeof candidate & { match?: Match })[] => {
      if (cutoff === 'all') return [candidate];
      const match = matchOf(candidate.score, best, cutoff, neighbour, byMeaning);
      return match ? [{ ...candidate, match }] : [];
    });
    const hits = passed.slice(0, limit).map(({ path, section, score, match }): Hit => {
      const headings = level === 'note' ? null : section.headings;
      return {
        locator: locatorOf(path, headings, level === 'note' ? undefined : section.lines),
        title: titleOf(path),
        link: linkOf(path, headings),
        snippet: section.text.slice(0, SNIPPET_LENGTH),
        score,
        ...(match ? { match } : {}),
      };
    });
    return { hits, ...(cutoff === 'all' ? {} : { cut: candidates.length - passed.length }) };
  }

  /** A ranking as a response; `cut` only when a cutoff ran. */
  const responseOf = ({ hits, cut }: { hits: Hit[]; cut?: number }, mode: SearchResponse['mode']): SearchResponse => ({
    results: hits,
    partial: partial(),
    mode,
    ...(cut === undefined ? {} : { cut }),
  });

  const partial = (): boolean => status().state !== 'ready';

  function search(request: SearchRequest): SearchResponse {
    const { mode } = request;
    if (mode === 'semantic' && !semantic) throw createLatentError('not-ready', 'model-missing');
    return responseOf(rank(tokenize(request.query), request, { byMeaning: semantic && mode !== 'keyword' }), semantic ? mode : 'keyword');
  }

  /** The note, after the exclusion was asked: an excluded one is never looked at. */
  function noteAt(path: string): HeldNote {
    if (!isMarkdown(path)) throw createLatentError('not-found');
    if (isExcluded(path)) throw createLatentError('excluded');
    const note = notes.get(path);
    if (!note) throw createLatentError('not-found');
    return note;
  }

  function related(request: RelatedRequest): SearchResponse {
    const { target, level } = request;
    if (target.kind === 'text') {
      if (!semantic) throw createLatentError('not-ready', 'model-missing');
      return responseOf(rank(tokenize(target.text), request), 'semantic');
    }
    const { parsed } = noteAt(target.path);
    if (!semantic) throw createLatentError('not-ready', 'no-vectors');
    const sources =
      target.kind === 'path' ? parsed.sections : parsed.sections.filter((section) => sameHeadings(section.headings, target.headings));
    if (target.kind === 'section' && sources.length === 0) throw createLatentError('not-found');
    const ranked = rank(sources.flatMap((section) => wordsOf(target.path, section)), request, {
      neighbour: true,
      skip: (path, section) =>
        path === target.path && (level === 'note' || target.kind === 'path' || sameHeadings(section.headings, target.headings)),
    });
    return responseOf(ranked, 'semantic');
  }

  function readSection({ path, headings, lines: given, maxChars, outline }: ReadRequest): SectionText {
    const { parsed } = noteAt(path);
    const { lines, bodyStart } = parsed;
    let extent: Lines;
    let own: Lines | null = null;
    if (!headings) {
      const start = Math.min(bodyStart, lines.length - 1);
      extent = filled(lines, bodyStart, lines.length) ?? [start, start];
    } else if (headings.length === 0) {
      const preamble = parsed.sections.find((section) => section.headings.length === 0);
      if (!preamble) throw createLatentError('not-found');
      extent = preamble.lines;
    } else {
      const heading = parsed.headings.find((candidate) => sameHeadings(candidate.path, headings));
      if (!heading) throw createLatentError('not-found');
      ({ extent, own } = heading);
    }
    const markdown = lines.slice(extent[0], extent[1] + 1).join('\n').trimEnd();
    const truncated = markdown.length > maxChars;
    return {
      locator: locatorOf(path, headings, extent),
      link: linkOf(path, headings),
      text: truncated ? cutAt(markdown, maxChars) : markdown,
      // A hit holds the section's own lines, a read the lines of everything under the heading.
      stale: given !== null && !sameLines(given, extent) && !sameLines(given, own),
      ...(truncated ? { truncated: true as const } : {}),
      ...(outline ? { outline: outlineOf(path, parsed) } : {}),
    };
  }

  /** One entry per heading, in document order; each locator is the one a read of that section returns. */
  function outlineOf(path: string, parsed: ParsedNote): OutlineEntry[] {
    return parsed.headings.map(
      (heading): OutlineEntry => ({
        level: heading.level,
        heading: heading.path[heading.path.length - 1].text,
        line: heading.line,
        locator: locatorOf(path, heading.path, heading.extent),
      }),
    );
  }

  /** The notes a note links to (`out`) or that link to it (`in`) with their counts: held, not excluded, never the note itself. */
  function neighboursOf(path: string, way: 'out' | 'in'): Map<string, number> {
    const found = new Map<string, number>();
    const take = (other: string, count: number): void => {
      if (other !== path && count > 0 && isMarkdown(other) && notes.has(other) && !isExcluded(other)) found.set(other, count);
    };
    if (way === 'out') {
      for (const [target, count] of Object.entries(links[path]?.out ?? {})) take(target, count);
    } else {
      for (const [source, entry] of Object.entries(links)) {
        if (entry.out && Object.prototype.hasOwnProperty.call(entry.out, path)) take(source, entry.out[path]);
      }
    }
    return found;
  }

  /** The distinct notes a note is linked with, either way, that a search could return. */
  const degreeOf = (path: string): number => new Set([...neighboursOf(path, 'out').keys(), ...neighboursOf(path, 'in').keys()]).size;

  /** The words of a whole note, for a query. */
  const noteWords = (path: string, parsed: ParsedNote): Set<string> => new Set(parsed.sections.flatMap((section) => wordsOf(path, section)));

  function linksOf({ path, query, direction, limit, where }: LinksRequest): LinksResponse {
    noteAt(path);
    const matches = where ? compileFilter(where) : null;
    const wanted = query === null ? [] : [...new Set(tokenize(query))];
    const order = (way: 'out' | 'in'): { hits: LinkHit[]; total: number } => {
      const candidates = [...neighboursOf(path, way)].filter(([other]) => {
        const held = notes.get(other);
        return !matches || (held !== undefined && matches({ path: other, tags: held.parsed.tags, properties: held.parsed.properties, modified: held.modified }));
      });
      const ranked = candidates.map(([other, mentions]) => {
        const words = noteWords(other, (notes.get(other) as HeldNote).parsed);
        const found = wanted.filter((term) => words.has(term)).length;
        const degree = degreeOf(other);
        return { path: other, mentions, degree, hub: degree >= HUB_DEGREE, score: found > 0 ? found / wanted.length : undefined };
      });
      const compare = (a: (typeof ranked)[number], b: (typeof ranked)[number]): number => {
        if ((a.score !== undefined) !== (b.score !== undefined)) return a.score === undefined ? 1 : -1;
        return (b.score ?? 0) - (a.score ?? 0) || b.mentions - a.mentions || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      };
      ranked.sort((a, b) => Number(a.hub) - Number(b.hub) || compare(a, b));
      const hits = ranked.slice(0, limit).map(({ path: other, mentions, degree, hub, score }): LinkHit => ({
        path: other,
        title: titleOf(other),
        link: linkOf(other, null),
        mentions,
        degree,
        hub,
        ...(score === undefined ? {} : { score }),
      }));
      return { hits, total: candidates.length };
    };
    const out = direction === 'in' ? { hits: [], total: 0 } : order('out');
    const back = direction === 'out' ? { hits: [], total: 0 } : order('in');
    const gaps = direction === 'in' ? [] : Object.entries(links[path]?.unresolved ?? {}).filter(([, count]) => count > 0);
    gaps.sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0));
    return {
      outgoing: out.hits,
      backlinks: back.hits,
      totals: { outgoing: out.total, backlinks: back.total, unresolved: gaps.length },
      unresolved: gaps.slice(0, limit).map(([text, mentions]) => ({ text, mentions })),
      partial: partial(),
      ...(query === null ? {} : { mode: semantic ? ('hybrid' as const) : ('keyword' as const) }),
    };
  }

  /** Notes by the best of their title, aliases and path (without `.md`); never an excluded one. */
  function findNote({ query, limit }: FindNoteRequest): FindNoteResponse {
    const score = prepareName(query);
    const kinds = { title: 0, alias: 1, path: 2 };
    const found: { match: NoteMatch; score: number }[] = [];
    for (const [path, { parsed }] of inScope()) {
      const title = titleOf(path);
      const best: { current: { match: NoteMatch; score: number } | null } = { current: null };
      const consider = (name: string, matchedOn: 'title' | 'alias' | 'path'): void => {
        const value = score(name);
        // A strict comparison keeps the first of equal scores: title, then aliases in order, then path.
        if (value === null || (best.current !== null && value <= best.current.score)) return;
        best.current = { score: value, match: { path, title, link: linkOf(path, null), matchedOn, ...(matchedOn === 'alias' ? { alias: name } : {}) } };
      };
      consider(title, 'title');
      for (const alias of parsed.aliases) consider(alias, 'alias');
      consider(path.replace(/\.md$/i, ''), 'path');
      if (best.current !== null) found.push(best.current);
    }
    found.sort((a, b) => b.score - a.score || kinds[a.match.matchedOn as 'title'] - kinds[b.match.matchedOn as 'title'] || (a.match.path < b.match.path ? -1 : a.match.path > b.match.path ? 1 : 0));
    return { results: found.slice(0, limit).map(({ match }) => match) };
  }

  /** The named paths that are held and not excluded: each once, in the caller's order. */
  function settle({ paths }: SettleRequest): SettleResult {
    const pending = [...new Set(paths)].filter((path) => held.has(path) && !isExcluded(path));
    return { settled: pending.length === 0, pending };
  }

  const checkLoaded = (): void => {
    if (unloaded) throw createLatentError('not-ready', 'unloaded');
  };

  /** One call, in the order Latent refuses in: unloaded, a failure asked for, the request, the signal. */
  async function answer<R extends { readonly signal: AbortSignal | undefined }, T>(check: () => R, work: (request: R) => T): Promise<T> {
    checkLoaded();
    const asked = failure;
    failure = null;
    if (asked) throw asked;
    const request = check();
    throwIfAborted(request.signal);
    return work(request);
  }

  const v1: LatentV1 = {
    apiVersion: '1.0.0',
    supports: (feature) => FEATURES.includes(feature),
    status,
    search: (query, searchOptions) => answer(() => checkSearch(query, searchOptions, isReturnable, scopeFilter), search),
    related: (target, relatedOptions) => answer(() => checkRelated(target, relatedOptions, isReturnable, scopeFilter), related),
    readSection: (locator, readOptions) => answer(() => checkReadSection(locator, readOptions), readSection),
    settle: (paths, settleOptions) => answer(() => checkSettle(paths, settleOptions), settle),
    links: (path, linksOptions) => answer(() => checkLinks(path, linksOptions, isReturnable, scopeFilter), linksOf),
    findNote: (query, findOptions) => answer(() => checkFindNote(query, findOptions), findNote),
    scopes: () =>
      answer(
        () => ({ signal: undefined }),
        (): SearchScope[] => scopeStates().map(({ scope, usable }) => ({ name: scope.name.trim(), usable })),
      ),
    onStatusChange: (listener) => (unloaded ? () => {} : statusListeners.add(listener)),
    onIndexChange: (listener) => (unloaded ? () => {} : indexListeners.add(listener)),
  };

  const control: FakeControl = {
    setStatus(next) {
      overrides = { ...overrides, ...next };
      statusListeners.emit(status);
    },
    setScopes(next) {
      scopes = next.map(({ name, where }) => ({ name, where: structuredClone(where) }));
    },
    setLinks(next) {
      links = structuredClone(next);
    },
    holdSettle(paths) {
      for (const path of paths) held.add(path);
    },
    releaseSettle(paths) {
      for (const path of paths) held.delete(path);
    },
    setNote(path, note) {
      if (!isMarkdown(path)) return;
      held.delete(path);
      if (note !== null) hold(path, note);
      else if (!notes.delete(path)) return;
      if (!isExcluded(path)) indexListeners.emit(() => ({ paths: [path] }));
    },
    failNext(code, reason) {
      failure = createLatentError(code, reason);
    },
    unload() {
      unloaded = true;
      statusListeners.clear();
      indexListeners.clear();
    },
  };

  return { api: { versions: [1], v1 }, v1, control };
}
