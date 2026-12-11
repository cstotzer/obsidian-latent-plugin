// The keyword index (hybrid-search design D3, ADR 0008): one minisearch (BM25+) document per
// section, in memory only. Its internal document numbers never leave this file; a side table maps
// them to the note's path, the heading path and the lines. The one place minisearch is imported.
//
// Logging (source `retrieval`): counts and times; never a path, a term or note text.

import MiniSearch, { type Query } from 'minisearch';
import type { Log } from '../diagnostics/logger';
import type { NoteContent, NoteStamp } from '../ports/note-reader';
import { formatPropertyValue } from '../vault-index/embedded-text';
import type { KeywordSink } from '../vault-index/keyword-sink';
import { sameHeadings, type HeadingStep, type Section } from '../vault-index/sections';
import { termWeight, type KeywordEntry } from './relevance';
import { foldTerm, tokenize } from './text';

/** A section as the rankings name it. */
export interface RankedSection {
  readonly path: string;
  readonly headings: readonly HeadingStep[];
  /** 0-based, inclusive, as of indexing. */
  readonly lines: readonly [number, number];
}

export type HeldLines = { readonly held: false } | { readonly held: true; readonly lines: readonly [number, number] | null };

/** What one keyword search answers: the sections, and what the query's terms weigh (see relevance.ts). */
export interface KeywordRanking {
  readonly entries: KeywordEntry[];
  /** The summed weight of all the terms, absent ones included. */
  readonly total: number;
  /** The terms no allowed section holds; each weighs as a term one section holds. */
  readonly absent: number;
}

export interface KeywordSearchOptions {
  /** Whether hits of this note may be returned; asked before the list is cut. */
  readonly allow: (path: string) => boolean;
  readonly candidates: number;
}

export interface KeywordIndexDeps {
  readonly log: Log;
  /** A clock in milliseconds. */
  readonly now: () => number;
  /** "Indexed properties", lower-cased. */
  readonly indexedProperties: () => ReadonlySet<string>;
}

interface Document {
  readonly id: number;
  readonly title: string;
  readonly aliases: string;
  readonly headings: string;
  readonly tags: string;
  readonly properties: string;
  readonly text: string;
}

interface HeldNote {
  readonly ids: number[];
  /** The note has no section; its one document only makes it findable by its metadata. */
  readonly empty: boolean;
  readonly stamp: NoteStamp;
  /** The "Indexed properties" its documents were made with. */
  readonly properties: string;
}

const BOOSTS = { title: 3, aliases: 3, headings: 2, tags: 2, properties: 1, text: 1 };
const FIELDS = Object.keys(BOOSTS);
const PREFIX_LETTERS = 3;
const FUZZY_LETTERS = 5;
/** From this many letters a typo match counts toward the cutoff's half rule (search-cutoff design Q3). */
const TYPO_COUNT_LETTERS = 7;

/** What a swapped spelling weighs against the word as typed (as minisearch weighs a fuzzy match). */
const SWAP_WEIGHT = 0.45;
const SWAPPED_BOOSTS = Object.fromEntries(Object.entries(BOOSTS).map(([field, boost]) => [field, boost * SWAP_WEIGHT]));

/**
 * The spellings with two neighbouring letters swapped, for words long enough for a typo: one typo to
 * the writer, but two edits to minisearch's fuzzy match.
 */
function swapped(terms: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const term of terms) {
    if (term.length < FUZZY_LETTERS) continue;
    for (let i = 0; i + 1 < term.length; i++) {
      if (term[i] !== term[i + 1]) out.set(term.slice(0, i) + term[i + 1] + term[i] + term.slice(i + 2), term);
    }
  }
  for (const term of terms) out.delete(term);
  return out;
}

const signature = (names: ReadonlySet<string>): string => JSON.stringify([...names].sort());

export class KeywordIndex implements KeywordSink {
  private readonly engine: MiniSearch<Document>;
  private readonly sections = new Map<number, RankedSection>();
  private readonly notes = new Map<string, HeldNote>();
  private nextId = 1;
  private started: number;
  private built = false;

  constructor(private readonly deps: KeywordIndexDeps) {
    this.started = deps.now();
    this.engine = new MiniSearch<Document>({
      fields: FIELDS,
      storeFields: [],
      tokenize,
      processTerm: (term) => foldTerm(term) || null,
      logger: (level, message) => {
        if (level === 'warn' || level === 'error') deps.log.warn(`Keyword index: ${message}`);
      },
    });
  }

  /** The time the build is measured from. */
  start(): void {
    this.started = this.deps.now();
  }

  has(path: string): boolean {
    return this.notes.has(path);
  }

  stampOf(path: string): NoteStamp | null {
    const held = this.notes.get(path);
    if (!held || held.properties !== signature(this.deps.indexedProperties())) return null;
    return held.stamp;
  }

  /**
   * The lines held for one section, as of the note's last read; null lines when that copy has no such
   * section (related-and-read design D7).
   */
  heldLines(path: string, headings: readonly HeadingStep[]): HeldLines {
    const held = this.notes.get(path);
    if (!held) return { held: false };
    const section = held.empty
      ? undefined
      : held.ids.map((id) => this.sections.get(id) as RankedSection).find((candidate) => sameHeadings(candidate.headings, headings));
    return { held: true, lines: section?.lines ?? null };
  }

  put(note: NoteContent, sections: readonly Section[]): void {
    this.remove(note.path);
    const indexed = this.deps.indexedProperties();
    const properties: string[] = [];
    for (const [name, value] of Object.entries(note.frontmatter ?? {})) {
      if (!indexed.has(name.toLowerCase())) continue;
      const formatted = formatPropertyValue(value);
      if (formatted !== null) properties.push(`${name} ${formatted}`);
    }
    const common = {
      title: note.title,
      aliases: note.aliases.join('\n'),
      tags: note.tags.join('\n'),
      properties: properties.join('\n'),
    };
    // A note with no section is still found by its title, aliases, tags and properties.
    const held: readonly Section[] = sections.length > 0 ? sections : [{ headings: [], lines: [0, 0], blocks: [] }];
    const ids = held.map((section) => {
      const id = this.nextId++;
      this.sections.set(id, { path: note.path, headings: section.headings, lines: section.lines });
      this.engine.add({
        id,
        ...common,
        headings: section.headings.map((step) => step.text).join('\n'),
        text: section.blocks.map((block) => block.text).join('\n'),
      });
      return id;
    });
    this.notes.set(note.path, { ids, empty: sections.length === 0, stamp: note.stamp, properties: signature(indexed) });
  }

  remove(path: string): void {
    const held = this.notes.get(path);
    if (!held) return;
    this.notes.delete(path);
    for (const id of held.ids) {
      this.sections.delete(id);
      this.engine.discard(id);
    }
  }

  move(from: string, to: string, sameName: boolean): void {
    if (from === to) return;
    const held = this.notes.get(from);
    if (!held) return;
    // The title is the file name: a new one is read again.
    if (!sameName) {
      this.remove(from);
      return;
    }
    this.remove(to);
    this.notes.delete(from);
    this.notes.set(to, held);
    for (const id of held.ids) this.sections.set(id, { ...(this.sections.get(id) as RankedSection), path: to });
  }

  paths(): string[] {
    return [...this.notes.keys()];
  }

  reconciled(): void {
    if (this.built) return;
    this.built = true;
    this.deps.log.info('Keyword index built', { ...this.stats(), ms: Math.round(this.deps.now() - this.started) });
  }

  /** Whether the whole vault has been read once. */
  isBuilt(): boolean {
    return this.built;
  }

  stats(): { readonly notes: number; readonly sections: number } {
    return { notes: this.notes.size, sections: this.sections.size };
  }

  /**
   * The sections that match any term, best first (BM25+), each with how many of the terms it matches and
   * what they weigh. A short term counts only as typed (or as the last word's prefix): matched by a typo,
   * its section is found but the term is not counted.
   *
   * A term weighs by its rarity among the sections of the allowed notes, as counted here, over every
   * result and not only the candidates returned.
   */
  search(terms: readonly string[], options: KeywordSearchOptions): KeywordRanking {
    if (terms.length === 0) return { entries: [], total: 0, absent: 0 };
    // A property no longer in "Indexed properties" must not match while its note waits to be read again.
    const current = signature(this.deps.indexedProperties());
    const outdated = [...this.notes.values()].some((note) => note.properties !== current);
    const swaps = swapped(terms);
    const typed = terms.join(' ');
    const query: Query =
      swaps.size === 0
        ? typed
        : { combineWith: 'OR', queries: [typed, { queries: [[...swaps.keys()].join(' ')], prefix: false, fuzzy: false, boost: SWAPPED_BOOSTS }] };
    const results = this.engine.search(query, {
      fields: outdated ? FIELDS.filter((field) => field !== 'properties') : FIELDS,
      boost: BOOSTS,
      combineWith: 'OR',
      prefix: (term, index, all) => index === all.length - 1 && term.length >= PREFIX_LETTERS,
      fuzzy: (term) => (term.length >= FUZZY_LETTERS ? 1 : false),
      filter: (result) => options.allow((this.sections.get(result.id as number) as RankedSection).path),
    });
    const last = terms[terms.length - 1];
    const frequencies = new Map<string, number>();
    const matches = results.map((result) => {
      // A swapped spelling counts as the term it was made from.
      const reported = new Set(result.queryTerms.map((term) => swaps.get(term) ?? term));
      const asTyped = (term: string): boolean =>
        result.terms.some((found) => found === term || (term === last && term.length >= PREFIX_LETTERS && found.startsWith(term)));
      const counted = [...reported].filter((term) => term.length >= TYPO_COUNT_LETTERS || asTyped(term));
      for (const term of counted) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
      return { id: result.id as number, counted };
    });
    let documents = 0;
    for (const [path, note] of this.notes) if (options.allow(path)) documents += note.ids.length;
    // A word no allowed section holds weighs as a word in one section; with no section at all, of one.
    const weigh = (term: string): number => {
      const frequency = frequencies.get(term);
      return frequency === undefined ? termWeight(Math.max(documents, 1), 1) : termWeight(documents, frequency);
    };
    const weights = new Map(terms.map((term) => [term, weigh(term)]));
    return {
      entries: matches.slice(0, options.candidates).map(({ id, counted }) => ({
        section: this.sections.get(id) as RankedSection,
        matched: counted.length,
        weight: counted.reduce((sum, term) => sum + (weights.get(term) ?? 0), 0),
      })),
      total: [...weights.values()].reduce((sum, weight) => sum + weight, 0),
      absent: terms.filter((term) => !frequencies.has(term)).length,
    };
  }
}
