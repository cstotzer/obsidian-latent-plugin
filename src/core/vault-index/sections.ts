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

function checkConsistency(note: NoteContent): void {
  const length = note.text.length;
  const outside = (start: number, end: number): boolean => start < 0 || end < start || end > length;
  if (note.bodyStart > length) throw new StaleMetadata();
  for (const heading of note.headings) {
    if (outside(heading.offset, heading.endOffset) || note.text[heading.offset] !== '#') throw new StaleMetadata();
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

/** Where each section starts and ends, with its heading path. */
function ranges(note: NoteContent): { headings: HeadingStep[]; start: number; end: number }[] {
  const root: Ancestor = { level: 0, step: null, children: new Map() };
  const stack: Ancestor[] = [root];
  const out = [{ headings: [] as HeadingStep[], start: note.bodyStart, end: note.text.length }];
  for (const heading of note.headings) {
    out[out.length - 1].end = heading.offset;
    while (stack.length > 1 && stack[stack.length - 1].level >= heading.level) stack.pop();
    const parent = stack[stack.length - 1];
    const ordinal = (parent.children.get(heading.text) ?? 0) + 1;
    parent.children.set(heading.text, ordinal);
    stack.push({ level: heading.level, step: { text: heading.text, ordinal }, children: new Map() });
    out.push({
      headings: stack.flatMap((ancestor) => (ancestor.step ? [ancestor.step] : [])),
      start: heading.endOffset,
      end: note.text.length,
    });
  }
  return out;
}

export function splitSections(note: NoteContent): Section[] {
  checkConsistency(note);
  const codeBlocks = note.blocks
    .filter((block) => block.type === 'code')
    .map((block) => ({ start: block.startOffset, end: block.endOffset }));
  // One pass over the whole body, so a comment that spans blocks or headings is removed whole.
  const cleanup = findCleanup(note.text, note.bodyStart, codeBlocks);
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
