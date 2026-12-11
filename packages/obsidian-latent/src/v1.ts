// The contract of `api.v1` (public-api design D1, D3, D5 to D7; ADR 0010). Within version 1 it only
// grows: calls, optional options, optional result fields, features and values of open enums. Results
// are plain JSON data.
//
// Open enums are written `'a' | 'b' | (string & {})`: a later 1.x may add values.

import type { LatentErrorCode } from './errors';

/**
 * A feature of the API, for `supports`. An open enum: ask `supports` before using a feature that is
 * newer than 1.0.
 */
export type Feature = 'search' | 'related' | 'read-section' | 'events' | 'link' | 'settle' | 'scopes' | 'links' | 'find-note' | 'outline' | 'relevance' | (string & {});

/** What a hit stands for: one section of a note, or a whole note. */
export type SearchLevel = 'section' | 'note';

/** How a search ranks: by meaning and keywords, by meaning alone, or by keywords alone. */
export type SearchMode = 'hybrid' | 'semantic' | 'keyword';

/**
 * How hard `search` and `related` drop hits that are not close enough. `all` runs no cutoff and gives
 * everything the ranking holds; `loose`, `normal` and `strict` drop more, in that order.
 */
export type Relevance = 'all' | 'loose' | 'normal' | 'strict';

/**
 * How a hit passed the cutoff. An open enum: a later 1.x may add values, so treat one you do not know
 * like `strong` (it passed; only `weak` asks for care). `strong`: close in meaning. `weak`: a little
 * less close in meaning, and it shares words with the query. `keyword`: it shares the query's rarer
 * words, those that carry most of the query's weight (rarer words weigh more, so one rare word can be
 * enough and a few common words are not).
 */
export type Match = 'strong' | 'weak' | 'keyword' | (string & {});

/** How a property filter compares. */
export type PropertyOperator = 'exists' | 'eq' | 'ne' | 'contains' | 'lt' | 'lte' | 'gt' | 'gte';

/**
 * Which notes may be returned; one kind per object, at most 8 deep and 64 filters in all. A property
 * filter may name only properties the user listed as returnable. `exists` takes no `value`; `lt`,
 * `lte`, `gt` and `gte` compare numbers or ISO dates. `modified` takes ISO dates or date-times.
 */
export type Filter =
  | { readonly all: readonly Filter[] }
  | { readonly any: readonly Filter[] }
  | { readonly not: Filter }
  | { readonly tag: string }
  | { readonly folder: string }
  | { readonly property: string; readonly op: PropertyOperator; readonly value?: string | number | boolean }
  | { readonly modified: { readonly after?: string; readonly before?: string } };

/** The options of `search`. */
export interface SearchOptions {
  /** How many hits at most: 10 by default, 1 to 100. */
  readonly limit?: number;
  /** `section` by default. */
  readonly level?: SearchLevel;
  /** `hybrid` by default; it answers by keyword when search by meaning cannot run. */
  readonly mode?: SearchMode;
  /** Only notes that match. */
  readonly where?: Filter;
  /**
   * The name of one of the user's search scopes (see `scopes()`): only notes that match the scope's
   * filter and `where` both are returned. Matched ignoring case and surrounding spaces. Rejects
   * `invalid-argument` when no scope has this name, when the scope cannot be used (its filter or name
   * needs fixing in Latent's settings) and when it is not a non-empty string. A scope only narrows a
   * search inside what the user allows Latent to index; it is not access control. Check
   * `supports('scopes')` first.
   */
  readonly scope?: string;
  /**
   * How hard to drop hits that are not close enough. Without it the user's setting "Result cutoff"
   * applies; `all` runs no cutoff. A caller may ask for stricter or looser than the setting: the
   * cutoff is about quality, not access control, and never reaches notes the user excluded. Rejects
   * `invalid-argument` for any other value. Check `supports('relevance')` first; without it the option
   * is ignored.
   */
  readonly relevance?: Relevance;
  /** Stops the call, which then rejects with `aborted`. */
  readonly signal?: AbortSignal;
}

/** The options of `related`. */
export interface RelatedOptions {
  /** How many hits at most: 10 by default, 1 to 100. */
  readonly limit?: number;
  /** `note` by default. */
  readonly level?: SearchLevel;
  /** Only notes that match. */
  readonly where?: Filter;
  /**
   * The name of one of the user's search scopes (see `scopes()`): only notes that match the scope's
   * filter and `where` both are returned. Matched ignoring case and surrounding spaces. Rejects
   * `invalid-argument` when no scope has this name, when the scope cannot be used (its filter or name
   * needs fixing in Latent's settings) and when it is not a non-empty string. A scope only narrows a
   * search inside what the user allows Latent to index; it is not access control. Check
   * `supports('scopes')` first.
   */
  readonly scope?: string;
  /**
   * How hard to drop hits that are not close enough. Without it the user's setting "Result cutoff"
   * applies; `all` runs no cutoff. A caller may ask for stricter or looser than the setting: the
   * cutoff is about quality, not access control, and never reaches notes the user excluded. Rejects
   * `invalid-argument` for any other value. Check `supports('relevance')` first; without it the option
   * is ignored.
   */
  readonly relevance?: Relevance;
  /** Stops the call, which then rejects with `aborted`. */
  readonly signal?: AbortSignal;
}

/** The options of `readSection`. */
export interface ReadSectionOptions {
  /** How long the text may be: 20,000 by default, 1 to 100,000. */
  readonly maxChars?: number;
  /**
   * Also answer the headings of the whole note as `outline`: every heading, in document order, also
   * when the locator names one section. Not cut by `maxChars`. Check `supports('outline')` first;
   * without it the option is ignored. `false` by default.
   */
  readonly outline?: boolean;
  /** Stops the call, which then rejects with `aborted`. */
  readonly signal?: AbortSignal;
}

/** The options of `findNote`. */
export interface FindNoteOptions {
  /** How many notes at most: 10 by default, 1 to 50. */
  readonly limit?: number;
  /** Stops the call, which then rejects with `aborted`. */
  readonly signal?: AbortSignal;
}

/**
 * Which name of a note matched a `findNote` query. An open enum: a later 1.x may add values, so treat
 * one you do not know like `path`.
 */
export type MatchedOn = 'title' | 'alias' | 'path' | (string & {});

/** One note `findNote` found. */
export interface NoteMatch {
  /** The vault path of the note; `readSection({ path })` reads it. */
  readonly path: string;
  /** The note's name without `.md`. */
  readonly title: string;
  /** Link text that opens the note, written as `[[link]]` in any note of the vault. */
  readonly link: string;
  /** Which name matched. */
  readonly matchedOn: MatchedOn;
  /**
   * The alias that matched, as the note writes it; present only when `matchedOn` is `alias`. Shown
   * whatever "Returnable properties" says: aliases are names of the note, not properties to filter on.
   */
  readonly alias?: string;
}

/** The answer of `findNote`. */
export interface FindNoteResponse {
  /** Best match first; each note at most once. */
  readonly results: readonly NoteMatch[];
}

/** One of the user's named search scopes, as `scopes()` lists it. */
export interface SearchScope {
  /** The name to pass as `scope`: trimmed, as the user typed it. */
  readonly name: string;
  /** False when its filter or name needs fixing in Latent's settings; naming it rejects `invalid-argument`. */
  readonly usable: boolean;
}

/** The options of `settle`. */
export interface SettleOptions {
  /** How long to wait at most, in milliseconds: 10,000 by default, 0 to 60,000. At 0 it looks once and answers at once. */
  readonly timeoutMs?: number;
  /** Stops the call, which then rejects with `aborted`. */
  readonly signal?: AbortSignal;
}

/** The answer of `settle`. */
export interface SettleResult {
  /** True exactly when `pending` is empty. */
  readonly settled: boolean;
  /**
   * The named notes that are not indexed as they are now yet, each once, in the order you named them;
   * empty when `settled`. A note the user excluded, and a path that is no note, is never in it.
   */
  readonly pending: readonly string[];
}

/** Which links `links` answers: the note's own (`out`), the notes that link to it (`in`), or both. */
export type LinkDirection = 'out' | 'in' | 'both';

/** The options of `links`. */
export interface LinksOptions {
  /**
   * 1 to 1,000 characters. It only orders the neighbours, never adds or drops one or changes a total:
   * the ones it finds come first (ranked as a search at note level ranks notes, by meaning and keywords
   * where the device can, else by keywords), then the others by `mentions`; hubs stay last. It loads
   * the model as a search does; leave it out to touch no model.
   */
  readonly query?: string;
  /** `both` by default. */
  readonly direction?: LinkDirection;
  /** How many hits at most in each direction, and how many `unresolved` texts: 20 by default, 1 to 100. */
  readonly limit?: number;
  /** Only neighbours that match, as in a search. The same rules and rejections. */
  readonly where?: Filter;
  /** The name of one of the user's search scopes, as in a search; it only narrows the neighbours. */
  readonly scope?: string;
  /** Stops the call, which then rejects with `aborted`. */
  readonly signal?: AbortSignal;
}

/** A note that the asked note links to, or that links to it. */
export interface LinkHit {
  /** The vault path of the note. */
  readonly path: string;
  /** The note's name without `.md`. */
  readonly title: string;
  /** Link text that opens the note, written as `[[link]]` in any note of the vault. */
  readonly link: string;
  /** How often the asked note links it, or it links the asked note; embeds count. */
  readonly mentions: number;
  /** How many distinct notes it is linked with (it links or they link it), counting only notes Latent may index. */
  readonly degree: number;
  /** True from 30 neighbours: hubs, such as index notes, come after every other neighbour. */
  readonly hub: boolean;
  /** In (0, 1]; present only when a `query` ranked this neighbour. Orders one response only. */
  readonly score?: number;
}

/** A link text in the asked note that resolves to no file. */
export interface UnresolvedLink {
  /** The link text as written, without `[[` and `]]`. */
  readonly text: string;
  /** How often it is written in the note. */
  readonly mentions: number;
}

/** The answer of `links`. */
export interface LinksResponse {
  /** The notes the asked note links to, most mentioned first, hubs last. Empty when `direction` is `in`. */
  readonly outgoing: readonly LinkHit[];
  /** The notes that link to the asked note, in the same order. Empty when `direction` is `out`. */
  readonly backlinks: readonly LinkHit[];
  /** How many neighbours each list has before `limit`, after `where` and `scope`; never counting a note the user excluded. */
  readonly totals: { readonly outgoing: number; readonly backlinks: number; readonly unresolved: number };
  /** Link texts of the asked note that resolve to no file, most written first; not narrowed by `where` or `scope`. Empty when `direction` is `in`. */
  readonly unresolved: readonly UnresolvedLink[];
  /** True while Obsidian has not read the metadata of every note yet, so the graph may be incomplete. */
  readonly partial: boolean;
  /** Which ranking ran; present only when a `query` was given. */
  readonly mode?: SearchMode;
}

/**
 * What `related` compares with: a note (by vault path), a section (by locator) or a free text of at
 * most 10,000 characters. Exactly one of the three.
 */
export type RelatedTarget = { readonly path: string } | { readonly locator: Locator } | { readonly text: string };

/** Where a note or a section is. */
export interface Locator {
  /** The vault path of the note. */
  readonly path: string;
  /** The heading path of the section; absent for a whole note, empty for the text before the first heading. */
  readonly headings?: readonly string[];
  /** Which occurrence each heading is, from 1; present only when some heading is not the first of its name. */
  readonly headingOrdinals?: readonly number[];
  /** First and last line, from 0; absent for a whole note. */
  readonly lines?: readonly [number, number];
}

/** One result of a search or a related call. */
export interface Hit {
  /** Where it is. */
  readonly locator: Locator;
  /** The note's name without `.md`. */
  readonly title: string;
  /**
   * Link text that opens the note, and the section if there is one, written as `[[link]]` in any note
   * of the vault.
   */
  readonly link: string;
  /** A piece of the text; may be empty. */
  readonly snippet: string;
  /** In (0, 1]. Scores rank the hits within one response only; do not compare them across responses. */
  readonly score: number;
  /**
   * How the hit passed the cutoff; absent when no cutoff ran (`relevance: 'all'`, or the user turned
   * "Result cutoff" off and the call named no level).
   */
  readonly match?: Match;
}

/** The answer of `search` and `related`. */
export interface SearchResponse {
  /** Best first. */
  readonly results: readonly Hit[];
  /** True when the index does not yet hold every note it should. */
  readonly partial: boolean;
  /** What ran, which may differ from what was asked. */
  readonly mode: SearchMode;
  /**
   * How many candidates the cutoff dropped, `0` included; absent when no cutoff ran. Hits left out only
   * because of `limit` do not count. Read it as a flag, not a measure: it depends on `limit`. `results`
   * empty with `cut` above 0 means nothing in the vault is close enough.
   */
  readonly cut?: number;
}

/** The answer of `readSection`: a heading with everything under it, as the note is now. */
export interface SectionText {
  /** With the current lines of the whole section. */
  readonly locator: Locator;
  /** The same link as a hit of this section has. */
  readonly link: string;
  /** The Markdown as written, without frontmatter and comments. */
  readonly text: string;
  /** The lines moved since the caller or the index saw them. */
  readonly stale: boolean;
  /** Present only when the text was cut at `maxChars`. */
  readonly truncated?: true;
  /** Present only when `outline: true` was asked (check `supports('outline')` first). */
  readonly outline?: readonly OutlineEntry[];
}

/** One heading of a note, as `readSection` lists it with `outline: true`. */
export interface OutlineEntry {
  /** The heading's level, 1 to 6. */
  readonly level: number;
  /** The heading's own text. */
  readonly heading: string;
  /** The line of the heading, from 0. */
  readonly line: number;
  /** The section under this heading, ready to pass to `readSection` as it is. */
  readonly locator: Locator;
}

/**
 * What the index is doing. An open enum: a caller treats a value it does not know as not ready.
 * `starting`: Latent has not started yet or is loading its saved index (calls may answer by keyword
 * then).
 */
export type IndexState = 'starting' | 'indexing' | 'ready' | 'error' | (string & {});

/** The answer of `status`. */
export interface IndexStatus {
  /** What the index is doing. */
  readonly state: IndexState;
  /** While indexing, in notes. */
  readonly progress?: { readonly done: number; readonly total: number };
  /** What a search can return on this device. */
  readonly counts: { readonly notes: number; readonly sections: number };
  /** ISO time of the last change of the index. */
  readonly updatedAt?: string;
  /** After a failed load or run. */
  readonly error?: { readonly code: LatentErrorCode; readonly message: string };
  /** Whether a search by meaning can run now. */
  readonly semantic: boolean;
}

/** What `onIndexChange` reports. */
export interface IndexChange {
  /** Notes whose search results changed: added, edited, removed or moved (both paths). */
  readonly paths: readonly string[];
}

/** Removes a listener. Pass it to your plugin's `register`. */
export type Unsubscribe = () => void;

/**
 * Version 1 of Latent's API. Every rejection is a `LatentError`. When Latent is disabled or reloaded,
 * a kept object rejects every call with `not-ready`, reason `unloaded`, and calls no listener again.
 */
export interface LatentV1 {
  /** The version of this contract (semver), independent of the plugin's version. */
  readonly apiVersion: string;

  /**
   * Whether a feature is there; false for any name this version does not know.
   *
   * @param feature - the feature's name.
   */
  supports(feature: Feature): boolean;

  /** What works on this device now. */
  status(): IndexStatus;

  /**
   * Searches the index.
   *
   * @param query - 1 to 1,000 characters.
   * @param options - see `SearchOptions`.
   */
  search(query: string, options?: SearchOptions): Promise<SearchResponse>;

  /**
   * Notes or sections close in meaning to a target.
   *
   * @param target - a note, a section or a text.
   * @param options - see `RelatedOptions`.
   */
  related(target: RelatedTarget, options?: RelatedOptions): Promise<SearchResponse>;

  /**
   * Reads one section, or a whole note when the locator has no headings.
   *
   * @param locator - found by heading texts and ordinals, never by lines.
   * @param options - see `ReadSectionOptions`.
   */
  readSection(locator: Locator, options?: ReadSectionOptions): Promise<SectionText>;

  /**
   * A note's links, ranked: the notes it links to and the notes that link to it, as Obsidian's link
   * graph holds them, and its link texts that resolve to no file. Check `supports('links')` first.
   * It works while the index is still building and on every device. A note the user excluded is in no
   * hit and no count; rejects `excluded` when the asked note itself is excluded or not yet decided, and
   * `not-found` for a path that is no Markdown note. It answers a different question than `related`
   * (what is linked, not what is about the same thing).
   *
   * @param path - the vault path of a Markdown note.
   * @param options - see `LinksOptions`.
   */
  links(path: string, options?: LinksOptions): Promise<LinksResponse>;

  /**
   * Finds notes by a half-remembered name: the title (file name without `.md`), an alias or the path,
   * matched the way Obsidian's quick switcher matches, so a typo or an abbreviation still finds the
   * note. Check `supports('find-note')` first. Each note appears once, with the name that matched
   * best; best first, on a tie title before alias before path, then by path. There is no score. It
   * works while the index is still building, without the model and on every device. Aliases are
   * always searched and shown, whatever "Returnable properties" says. A note the user excluded is
   * never found; nothing found answers an empty list, not an error.
   *
   * @param query - 1 to 1,000 characters.
   * @param options - see `FindNoteOptions`.
   */
  findNote(query: string, options?: FindNoteOptions): Promise<FindNoteResponse>;

  /**
   * The search scopes the user defined in Latent's settings, in the order of the settings. Check
   * `supports('scopes')` first. Each has a `name` to pass as the `scope` option of `search` and
   * `related`, and says whether it is `usable` now. The filter behind a scope is never shown. There is
   * no change event: ask again when you need the list. A scope only narrows a search; it is not access
   * control.
   */
  scopes(): Promise<readonly SearchScope[]>;

  /**
   * Waits until the notes you name are indexed as they are now, so a search finds what you just wrote.
   * Check `supports('settle')` first. It brings those notes in without waiting the two seconds Latent
   * gives every note after its last change, and resolves once all are in or the timeout passes (then
   * with `settled: false` and the notes still behind; it does not reject). While indexing is paused it
   * answers at once. A path that is excluded, not yet decided or no note at all answers as settled,
   * all alike. Pass only notes you wrote: it does not prove that a note exists.
   *
   * @param paths - up to 1,000 vault paths, each 1 to 4,096 characters; an empty list resolves at once.
   * @param options - see `SettleOptions`.
   */
  settle(paths: readonly string[], options?: SettleOptions): Promise<SettleResult>;

  /**
   * Calls `listener` when the status changes, at most once a second, always with the latest at the end.
   *
   * @param listener - gets the new status.
   * @returns removes the listener.
   */
  onStatusChange(listener: (status: IndexStatus) => void): Unsubscribe;

  /**
   * Calls `listener` after notes changed in the index. Notes outside the user's rules are never named.
   *
   * @param listener - gets the paths.
   * @returns removes the listener.
   */
  onIndexChange(listener: (change: IndexChange) => void): Unsubscribe;
}

/** The `api` field of the Latent plugin instance; use `getAPI` to reach it. */
export interface LatentApi {
  /** The major versions served. */
  readonly versions: readonly number[];
  /** Version 1. */
  readonly v1: LatentV1;
}
