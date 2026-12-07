// Parts of a long section (section-index design D3): a section whose embedded text would exceed
// the character budget is split greedily at block boundaries, header counted. A block over the
// budget on its own is one part and is not split inside; the embedder cuts it at its token limit.

import type { Section } from './sections';

/** Characters per embedded text, header included (measured against the model's 512 tokens). */
export const CHAR_BUDGET = 1500;
/** Characters of the header at most. */
export const HEADER_CAP = 400;
/**
 * The version of how a note becomes embedded texts, stored with the saved index (index-store D3,
 * D6). Raise it when the split into sections or parts, the budget, the header layout or the
 * cleanup changes: the next build then reads and splits every note again.
 */
export const CHUNKER_VERSION = 1;

export interface Part {
  /** Numbered from 1; null when the section is one part. */
  readonly part: number | null;
  /** First and last line of the part's blocks, 0-based, inclusive. */
  readonly lines: readonly [number, number];
  readonly body: string;
}

/** The text that is embedded: the header, one blank line, the body. */
export function composeText(header: string, body: string): string {
  return `${header}\n\n${body}`;
}

interface Pending {
  body: string;
  startLine: number;
  endLine: number;
}

export function splitParts(section: Section, header: string): Part[] {
  const done: Pending[] = [];
  let current: Pending | null = null;
  for (const block of section.blocks) {
    if (current === null) {
      current = { body: block.text, startLine: block.startLine, endLine: block.endLine };
      continue;
    }
    // A block that is empty after the cleanup only extends the line range.
    const joined: string = current.body && block.text ? `${current.body}\n\n${block.text}` : current.body || block.text;
    if (block.text && current.body && composeText(header, joined).length > CHAR_BUDGET) {
      done.push(current);
      current = { body: block.text, startLine: block.startLine, endLine: block.endLine };
    } else {
      current.body = joined;
      current.endLine = block.endLine;
    }
  }
  if (current?.body) done.push(current);
  return done.map((part, index) => ({
    part: done.length > 1 ? index + 1 : null,
    lines: [part.startLine, part.endLine],
    body: part.body,
  }));
}
