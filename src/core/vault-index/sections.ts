// Sections of one note (section-index design D2, ADR 0005): every heading of level 1 to 6 starts a
// section that runs to the next heading; text before the first heading is a section with an empty
// heading path; frontmatter is never in a section. Boundaries come from Obsidian's metadata cache
// (offsets into the text), not from a second parse.

import type { NoteContent } from '../ports/note-reader';
import { findCleanup, renderCleaned } from './embedded-text';

/** One heading of a heading path, with its ordinal among same-text siblings (from 1). */
export interface HeadingStep {
  readonly text: string;
  readonly ordinal: number;
}

/** Same heading texts and ordinals: the same section of a note (ADR 0005). */
export const sameHeadings = (a: readonly HeadingStep[], b: readonly HeadingStep[]): boolean =>
  a.length === b.length && a.every((step, i) => step.text === b[i].text && step.ordinal === b[i].ordinal);

export interface SectionBlock {
  /** The cleaned text; empty for a block that holds only comments or embeds. */
  readonly text: string;
  readonly startLine: number;
  readonly endLine: number;
}

export interface Section {
  /** Empty for the preamble. */
  readonly headings: readonly HeadingStep[];
  /** First line of the first block and last line of the last, 0-based, inclusive. */
  readonly lines: readonly [number, number];
  readonly blocks: readonly SectionBlock[];
}

/** The metadata cache and the text disagree: the note changed between Obsidian's parse and the read. */
export class StaleMetadata extends Error {
  constructor() {
    super('The metadata cache does not match the text of the note.');
    this.name = 'StaleMetadata';
  }
}

const ATX_LINE = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/**
 * Where the body under a heading starts, or null when no heading as Markdown writes it is there:
 * an ATX line, or a setext heading whose underline is the last of its lines or the line after them.
 */
function headingBodyStart(text: string, offset: number, endOffset: number): number | null {
  if (offset > 0 && text[offset - 1] !== '\n') return null;
  const lines = text.slice(offset, endOffset).split(/\r?\n/);
  if (ATX_LINE.test(lines[0])) return endOffset;
  if (lines[0].trim() === '') return null;
  if (lines.length > 1 && SETEXT_UNDERLINE.test(lines[lines.length - 1])) return endOffset;
  // The heading's position stops before the underline: the body starts after the next line.
  const lineBreak = text.indexOf('\n', endOffset);
  if (lineBreak < 0) return null;
  const nextBreak = text.indexOf('\n', lineBreak + 1);
  const next = nextBreak < 0 ? text.length : nextBreak;
  return SETEXT_UNDERLINE.test(text.slice(lineBreak + 1, next).replace(/\r$/, '')) ? next : null;
}

function checkConsistency(note: NoteContent): void {
  const length = note.text.length;
  const outside = (start: number, end: number): boolean => start < 0 || end < start || end > length;
  if (note.bodyStart > length) throw new StaleMetadata();
  for (const heading of note.headings) {
    if (outside(heading.offset, heading.endOffset) || headingBodyStart(note.text, heading.offset, heading.endOffset) === null) {
      throw new StaleMetadata();
    }
  }
  for (const block of note.blocks) {
    if (outside(block.startOffset, block.endOffset)) throw new StaleMetadata();
  }
}

interface Ancestor {
  readonly level: number;
  readonly step: HeadingStep | null;
  /** How often each heading text was seen among this heading's children. */
  readonly children: Map<string, number>;
}

/** One heading of a note with its place in the tree. */
export interface HeadingNode {
  readonly headings: readonly HeadingStep[];
  readonly level: number;
  /** 0-based. */
  readonly line: number;
  readonly offset: number;
}

/** The heading path of every heading, in document order. */
function paths(note: NoteContent): HeadingNode[] {
  const root: Ancestor = { level: 0, step: null, children: new Map() };
  const stack: Ancestor[] = [root];
  return note.headings.map((heading) => {
    while (stack.length > 1 && stack[stack.length - 1].level >= heading.level) stack.pop();
    const parent = stack[stack.length - 1];
    const ordinal = (parent.children.get(heading.text) ?? 0) + 1;
    parent.children.set(heading.text, ordinal);
    stack.push({ level: heading.level, step: { text: heading.text, ordinal }, children: new Map() });
    return {
      headings: stack.flatMap((ancestor) => (ancestor.step ? [ancestor.step] : [])),
      level: heading.level,
      line: heading.line,
      offset: heading.offset,
    };
  });
}

/** The headings of a note, after checking that the metadata matches the text; throws `StaleMetadata`. */
export function headingTree(note: NoteContent): HeadingNode[] {
  checkConsistency(note);
  return paths(note);
}

/** Where each section starts and ends, with its heading path. */
function ranges(note: NoteContent): { headings: readonly HeadingStep[]; start: number; end: number }[] {
  const out = [{ headings: [] as readonly HeadingStep[], start: note.bodyStart, end: note.text.length }];
  paths(note).forEach((node, index) => {
    const { offset, endOffset } = note.headings[index];
    out[out.length - 1].end = offset;
    out.push({
      headings: node.headings,
      // Never null here: checkConsistency has seen every heading.
      start: headingBodyStart(note.text, offset, endOffset) ?? endOffset,
      end: note.text.length,
    });
  });
  return out;
}

export function splitSections(note: NoteContent): Section[] {
  checkConsistency(note);
  // One pass over the whole body; the blocks say where a comment ends and what stays as written.
  const cleanup = findCleanup(note.text, note.bodyStart, note.blocks);
  const sections: Section[] = [];
  let next = 0;
  for (const range of ranges(note)) {
    const blocks: SectionBlock[] = [];
    while (next < note.blocks.length && note.blocks[next].startOffset < range.end) {
      const block = note.blocks[next++];
      if (block.startOffset < range.start) continue;
      blocks.push({
        text: renderCleaned(note.text, cleanup, block.startOffset, Math.min(block.endOffset, range.end)),
        startLine: block.startLine,
        endLine: block.endLine,
      });
    }
    // Nothing left after the cleanup: no section (the heading stays in its children's path).
    if (!blocks.some((block) => block.text !== '')) continue;
    sections.push({
      headings: range.headings,
      lines: [blocks[0].startLine, blocks[blocks.length - 1].endLine],
      blocks,
    });
  }
  return sections;
}
