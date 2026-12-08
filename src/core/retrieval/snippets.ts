// The snippet of a hit (hybrid-search design D8), from the note as it is now: its section, found by
// heading texts and ordinals, around the first query word. Only the cleaned body is ever shown: no
// frontmatter, no comment, no embed. Nothing here is logged.

import type { NoteContent } from '../ports/note-reader';
import { cleanBody } from '../vault-index/embedded-text';
import { sameHeadings, splitSections, type Section } from '../vault-index/sections';
import type { RankedSection } from './keyword-index';
import { foldTerm } from './text';

export const SNIPPET_LENGTH = 200;
/** How much of the window stands before the matching word. */
const LEAD = 60;

const WORD = /[\p{L}\p{N}\p{M}]+/gu;
/** Heading, quote, list and task markers at the start of a line, however many. */
const LINE_MARKERS = /^[ \t]*(?:(?:#{1,6}|[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?|>[ \t]*)+/gm;
const INLINE_MARKERS = /\*\*|__|~~|==|`/g;

const plain = (text: string): string => text.replace(LINE_MARKERS, '').replace(INLINE_MARKERS, '').replace(/\s+/g, ' ').trim();

const FRONTMATTER_OPEN = /^---[ \t]*\r?\n/;

/** Where closed frontmatter ends in this text, whatever the metadata cache says; 0 without it. */
export function closedFrontmatterEnd(text: string): number {
  if (!FRONTMATTER_OPEN.test(text)) return 0;
  const close = /\r?\n---[ \t]*(?=\r?\n|$)/.exec(text);
  return close ? close.index + close[0].length : 0;
}

/** As `closedFrontmatterEnd`, but frontmatter that is never closed takes the whole text. */
function frontmatterEnd(text: string): number {
  return closedFrontmatterEnd(text) || (FRONTMATTER_OPEN.test(text) ? text.length : 0);
}

/** The cleaned start of the body, for a note whose metadata does not match its text. */
function staleStart(text: string): string {
  const body = text.slice(frontmatterEnd(text));
  return cleanBody(body, [{ type: 'paragraph', startOffset: 0, endOffset: body.length }]);
}

/** The sections, or null when the metadata cache does not match the text. */
function sectionsOf(note: NoteContent): Section[] | null {
  const body = frontmatterEnd(note.text);
  if (note.blocks.some((block) => block.startOffset < body)) return null;
  try {
    return splitSections(note);
  } catch {
    return null;
  }
}

/** Where the first word that is a query word, or starts with the last one, begins; -1 without one. */
function firstMatch(text: string, terms: readonly string[]): number {
  const wanted = new Set(terms);
  const last = terms[terms.length - 1] ?? '';
  for (const word of text.matchAll(WORD)) {
    const folded = foldTerm(word[0]);
    if (wanted.has(folded) || (last.length >= 3 && folded.startsWith(last))) return word.index;
  }
  return -1;
}

function snippetOf(text: string, terms: readonly string[]): string {
  const match = firstMatch(text, terms);
  let start = Math.max(0, match - LEAD);
  // To the start of a word.
  if (start > 0 && text[start - 1] !== ' ') {
    const space = text.indexOf(' ', start);
    start = space >= 0 && space < match ? space + 1 : match;
  }
  let end = Math.min(text.length, start + SNIPPET_LENGTH);
  if (end < text.length && text[end] !== ' ') {
    const space = text.lastIndexOf(' ', end);
    if (space > start) end = space;
  }
  // Never half a surrogate pair.
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end--;
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

/**
 * The snippet and the lines of a hit. A section no longer in the note: the snippet comes from the
 * note's start and the lines stay as indexed.
 */
export function locateAndSnip(
  note: NoteContent,
  indexed: RankedSection,
  terms: readonly string[],
): { snippet: string; lines: readonly [number, number] } {
  const sections = sectionsOf(note);
  const found = sections?.find((section) => sameHeadings(section.headings, indexed.headings));
  const shown = found ?? sections?.[0];
  const text = sections === null ? staleStart(note.text) : (shown?.blocks.map((block) => block.text).join('\n') ?? '');
  return { snippet: snippetOf(plain(text), found ? terms : []), lines: found?.lines ?? indexed.lines };
}
