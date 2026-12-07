// The embedded text (section-index design D4): a short header with the note's metadata, and the
// light cleanup of the body. The cleanup only ever deletes ranges: comments and embeds whole,
// the brackets and targets around a link's display text. Code is kept as written. Nothing here
// is logged.

import type { NoteContent } from '../ports/note-reader';
import { HEADER_CAP } from './parts';

export interface Range {
  readonly start: number;
  readonly end: number;
}

/** The ranges of one cleanup pass over a text: what to delete, and where code is. */
export interface Cleanup {
  readonly removed: readonly Range[];
  readonly code: readonly Range[];
}

const FENCE_OPEN = /^[ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_CLOSE = /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,})[ \t]*$/;

const lineEnd = (text: string, from: number): number => {
  const at = text.indexOf('\n', from);
  return at < 0 ? text.length : at;
};
const lineAt = (text: string, from: number): string => text.slice(from, lineEnd(text, from)).replace(/\r$/, '');

/** The end of the fenced code block that opens on the line at `from`, or null when none opens there. */
function fenceEnd(text: string, from: number): number | null {
  const open = FENCE_OPEN.exec(lineAt(text, from))?.[1];
  if (!open) return null;
  let at = lineEnd(text, from) + 1;
  while (at < text.length) {
    const close = FENCE_CLOSE.exec(lineAt(text, at))?.[1];
    if (close && close[0] === open[0] && close.length >= open.length) return lineEnd(text, at);
    at = lineEnd(text, at) + 1;
  }
  return text.length;
}

/** The end of the inline code span opening at `from` (a run of backticks), within its paragraph. */
function inlineCodeEnd(text: string, from: number, ticks: number): number | null {
  const paragraph = /\r?\n[ \t]*\r?\n/g;
  paragraph.lastIndex = from;
  const limit = paragraph.exec(text)?.index ?? text.length;
  const runs = /`+/g;
  runs.lastIndex = from + ticks;
  for (let run = runs.exec(text); run && run.index < limit; run = runs.exec(text)) {
    if (run[0].length === ticks) return run.index + ticks;
  }
  return null;
}

/** The index of the bracket that closes the one at `from`, on the same line. */
function closing(text: string, from: number, open: string, close: string): number | null {
  let depth = 0;
  for (let at = from; at < text.length && text[at] !== '\n'; at++) {
    if (text[at] === '\\') at++;
    else if (text[at] === open) depth++;
    else if (text[at] === close && --depth === 0) return at;
  }
  return null;
}

/** `[text](url)` starting at the `[` at `from`: where the text ends and where the link ends. */
function markdownLink(text: string, from: number): { textEnd: number; end: number } | null {
  const textEnd = closing(text, from, '[', ']');
  if (textEnd === null || text[textEnd + 1] !== '(') return null;
  const urlEnd = closing(text, textEnd + 1, '(', ')');
  return urlEnd === null ? null : { textEnd, end: urlEnd + 1 };
}

/** `[[…]]` starting at `from`, on one line: the index of the closing `]]`. */
function wikiLinkEnd(text: string, from: number): number | null {
  const at = text.indexOf(']]', from + 2);
  return at < 0 || at > lineEnd(text, from) ? null : at;
}

/**
 * Finds what the cleanup deletes between `from` and the end of `text`. `codeBlocks` are the code
 * blocks Obsidian found (indented ones have no fence), sorted by start; they are kept untouched.
 */
export function findCleanup(text: string, from = 0, codeBlocks: readonly Range[] = []): Cleanup {
  const removed: Range[] = [];
  const code: Range[] = [];
  const blocks = new Map(codeBlocks.map((block) => [block.start, block.end]));
  // The closing brackets of links already seen: deleted when the scan reaches them.
  const later = new Map<number, number>();
  const remove = (start: number, end: number): void => {
    removed.push({ start, end });
  };
  let at = from;
  while (at < text.length) {
    const skipTo = later.get(at);
    if (skipTo !== undefined) {
      remove(at, skipTo);
      at = skipTo;
      continue;
    }
    const blockEnd = blocks.get(at) ?? (at === from || text[at - 1] === '\n' ? fenceEnd(text, at) : null);
    if (blockEnd !== null && blockEnd > at) {
      code.push({ start: at, end: blockEnd });
      at = blockEnd;
      continue;
    }
    const char = text[at];
    if (char === '\\') {
      at += 2;
    } else if (char === '`') {
      let ticks = 1;
      while (text[at + ticks] === '`') ticks++;
      const end = inlineCodeEnd(text, at, ticks);
      if (end !== null) code.push({ start: at, end });
      at = end ?? at + ticks;
    } else if (text.startsWith('%%', at) || text.startsWith('<!--', at)) {
      const [open, close] = char === '%' ? ['%%', '%%'] : ['<!--', '-->'];
      const found = text.indexOf(close, at + open.length);
      // An `%%` that is never closed hides the rest of the note in Obsidian; an unclosed
      // `<!--` is kept as written.
      const end = found >= 0 ? found + close.length : open === '%%' ? text.length : null;
      if (end !== null) remove(at, end);
      at = end ?? at + open.length;
    } else if (text.startsWith('![[', at)) {
      const end = wikiLinkEnd(text, at + 1);
      if (end !== null) remove(at, end + 2);
      at = end === null ? at + 1 : end + 2;
    } else if (text.startsWith('![', at)) {
      const link = markdownLink(text, at + 1);
      if (link) remove(at, link.end);
      at = link ? link.end : at + 1;
    } else if (text.startsWith('[[', at)) {
      const end = wikiLinkEnd(text, at);
      if (end === null) {
        at += 2;
        continue;
      }
      const inner = text.slice(at + 2, end);
      const pipe = inner.indexOf('|');
      if (pipe >= 0 && inner.slice(pipe + 1).trim() !== '') {
        remove(at, at + 2 + pipe + 1);
        later.set(end, end + 2);
        at += 2 + pipe + 1;
      } else {
        remove(at, at + 2);
        // Without a display text the target is shown; an empty alias (`[[a|]]`, `[[a\|]]`) goes.
        const bar = pipe > 0 && inner[pipe - 1] === '\\' ? pipe - 1 : pipe;
        later.set(bar >= 0 ? at + 2 + bar : end, end + 2);
        at += 2;
      }
    } else if (char === '[') {
      const link = markdownLink(text, at);
      if (link) {
        remove(at, at + 1);
        later.set(link.textEnd, link.end);
      }
      at += 1;
    } else {
      at += 1;
    }
  }
  return { removed, code };
}

/** The first index whose range ends after `from` (the ranges are sorted and do not overlap). */
function firstAfter(ranges: readonly Range[], from: number): number {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle].end <= from) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** `text` between `from` and `to` without the removed ranges; line ends are trimmed and blank-line runs collapsed outside code. */
export function renderCleaned(text: string, cleanup: Cleanup, from = 0, to = text.length): string {
  let out = '';
  let plain = '';
  const flush = (): void => {
    out += plain
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n');
    plain = '';
  };
  const keep = (start: number, end: number): void => {
    let at = start;
    for (let i = firstAfter(cleanup.code, start); i < cleanup.code.length && cleanup.code[i].start < end; i++) {
      const code = cleanup.code[i];
      const codeStart = Math.max(code.start, at);
      const codeEnd = Math.min(code.end, end);
      plain += text.slice(at, codeStart);
      flush();
      out += text.slice(codeStart, codeEnd).replace(/\r\n/g, '\n');
      at = codeEnd;
    }
    plain += text.slice(at, end);
  };
  let at = from;
  for (let i = firstAfter(cleanup.removed, from); i < cleanup.removed.length && cleanup.removed[i].start < to; i++) {
    const range = cleanup.removed[i];
    if (range.start > at) keep(at, range.start);
    at = Math.max(at, range.end);
  }
  if (at < to) keep(at, to);
  flush();
  // Leading blank lines and trailing space go; the indentation of the first line stays.
  return out.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
}

/** The cleaned body of one text. */
export function cleanBody(text: string): string {
  return renderCleaned(text, findCleanup(text));
}

const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

/** A property value as it is embedded, or null when it is left out. */
export function formatPropertyValue(value: unknown): string | null {
  if (Array.isArray(value)) {
    const items = value
      .filter(isScalar)
      .map((item) => String(item).trim())
      .filter((item) => item !== '');
    return items.length > 0 ? items.join(', ') : null;
  }
  if (!isScalar(value)) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

/** Trimmed, non-empty, without case-insensitive duplicates, in the given order. */
function unique(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values.map((v) => v.trim())) {
    if (value === '' || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    out.push(value);
  }
  return out;
}

/** Cuts at `max` characters without splitting a surrogate pair. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}

/** The longest title or heading-path line kept when the header is over its cap. */
const KEPT_LINE_CAP = 200;

export function composeHeader(
  note: Pick<NoteContent, 'title' | 'aliases' | 'tags' | 'frontmatter'>,
  headingPath: readonly { readonly text: string }[],
  indexed: ReadonlySet<string>,
): string {
  let title = `Title: ${note.title}`;
  let section = headingPath.length > 0 ? `Section: ${headingPath.map((step) => step.text).join(' > ')}` : '';
  const aliases = unique(note.aliases);
  const tags = unique(note.tags.map((tag) => tag.replace(/^#/, '')));
  const properties: string[] = [];
  for (const [name, value] of Object.entries(note.frontmatter ?? {})) {
    if (!indexed.has(name.toLowerCase())) continue;
    const formatted = formatPropertyValue(value);
    if (formatted !== null) properties.push(`${name}: ${formatted}`);
  }
  const build = (): string =>
    [
      title,
      aliases.length > 0 ? `Aliases: ${aliases.join(', ')}` : '',
      tags.length > 0 ? `Tags: ${tags.join(', ')}` : '',
      section,
      ...properties,
    ]
      .filter((line) => line !== '')
      .join('\n');

  // Over the cap: properties go from the end, then tags and aliases by whole items.
  let header = build();
  while (header.length > HEADER_CAP && (properties.length > 0 || tags.length > 0 || aliases.length > 0)) {
    if (properties.length > 0) properties.pop();
    else if (tags.length > 0) tags.pop();
    else aliases.pop();
    header = build();
  }
  if (header.length > HEADER_CAP) {
    title = cut(title, KEPT_LINE_CAP);
    // The line break between the two counts too.
    section = cut(section, Math.min(KEPT_LINE_CAP, HEADER_CAP - title.length - 1));
    header = build();
  }
  return header;
}
