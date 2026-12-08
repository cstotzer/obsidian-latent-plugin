// Reading one section (related-and-read design D1, D6, D7; ADR 0009): the heading with everything
// under it, as the note is now, found by heading texts and ordinals and never by lines. The text is
// the Markdown as written without frontmatter and comments. The index scope is asked before the note
// is read and again after, so an excluded note answers `excluded` whatever it holds. Needs no model
// and no vectors.
//
// Logging (source `retrieval`): flags, a length and a time; never a path, a heading or note text.

import type { Log } from '../diagnostics/logger';
import type { IndexScope } from '../index-scope/scope';
import type { NoteContent, NoteRead, NoteReader } from '../ports/note-reader';
import { findCleanup, type Range } from '../vault-index/embedded-text';
import { headingTree, sameHeadings, splitSections, StaleMetadata, type HeadingStep } from '../vault-index/sections';
import { checkAborted, errorKind, isSearchError, notReady, SearchError } from './errors';
import type { KeywordIndex } from './keyword-index';
import { validateReadSection, type ReadSectionOptions, type ReadSectionRequest } from './request';
import type { Locator } from './search';
import { closedFrontmatterEnd } from './snippets';

export interface SectionText {
  /** With the current lines of the whole section. */
  readonly locator: Locator;
  readonly text: string;
  /** The lines moved since the caller or the index saw them. */
  readonly stale: boolean;
  /** Present only when the text was cut at `maxChars`. */
  readonly truncated?: true;
}

export interface SectionReaderDeps {
  readonly scope: Pick<IndexScope, 'decide'>;
  readonly reader: Pick<NoteReader, 'read'>;
  readonly keywords: Pick<KeywordIndex, 'heldLines'>;
  /** A clock in milliseconds. */
  readonly now: () => number;
  readonly log: Log;
}

type Lines = readonly [number, number];

const sameLines = (a: Lines | null, b: Lines | null): boolean => (a && b ? a[0] === b[0] && a[1] === b[1] : a === b);

const lineOf = (text: string, offset: number): number => text.slice(0, offset).split('\n').length - 1;

/** Where the section is in the text: from its heading to the next one of the same or a higher rank. */
function extentOf(note: NoteContent, headings: readonly HeadingStep[] | null): Range {
  const tree = headingTree(note);
  const { bodyStart, text } = note;
  if (!headings) return { start: bodyStart, end: text.length };
  if (headings.length === 0) {
    const end = tree[0]?.offset ?? text.length;
    if (text.slice(bodyStart, end).trim() === '') throw new SearchError('not-found');
    return { start: bodyStart, end };
  }
  const index = tree.findIndex((node) => sameHeadings(node.headings, headings));
  if (index < 0) throw new SearchError('not-found');
  const { level, offset } = tree[index];
  const next = tree.slice(index + 1).find((node) => node.level <= level);
  return { start: offset, end: next?.offset ?? text.length };
}

/** The first and last line of the extent that hold something. */
function linesOf(text: string, { start, end }: Range): Lines {
  const raw = text.slice(start, end);
  const first = start + Math.max(0, raw.search(/\S/));
  const last = Math.max(first, start + raw.trimEnd().length - 1);
  return [lineOf(text, first), lineOf(text, last)];
}

/** The extent as written, without its comments, with `\n` line ends and no blank lines around it. */
function markdownOf(note: NoteContent, { start, end }: Range): string {
  // Heading lines count as blocks here, so a `%%` comment on one is found too.
  const headings = note.headings.map(({ offset, endOffset }) => ({ type: 'heading', startOffset: offset, endOffset }));
  const blocks = [...note.blocks, ...headings].sort((a, b) => a.startOffset - b.startOffset);
  const { comments } = findCleanup(note.text, note.bodyStart, blocks);
  let out = '';
  let at = start;
  for (const comment of comments) {
    if (comment.end <= at || comment.start >= end) continue;
    out += note.text.slice(at, Math.max(at, comment.start));
    at = comment.end;
  }
  if (at < end) out += note.text.slice(at, end);
  return out
    .replace(/\r\n/g, '\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .trimEnd();
}

/** Whole lines while they fit; a longer first line is cut, never through a surrogate pair. */
function cutAt(text: string, maxChars: number): string {
  const lineBreak = text.lastIndexOf('\n', maxChars);
  if (lineBreak > 0) return text.slice(0, lineBreak).trimEnd();
  const code = text.charCodeAt(maxChars - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? maxChars - 1 : maxChars);
}

export class SectionReader {
  private started = false;

  constructor(private readonly deps: SectionReaderDeps) {}

  /** From now on reads answer; call when the layout is ready. */
  start(): void {
    this.started = true;
  }

  async readSection(locator: Locator, options?: ReadSectionOptions): Promise<SectionText> {
    try {
      const request = validateReadSection(locator, options);
      if (!this.started) throw notReady('starting');
      return await this.run(request);
    } catch (error) {
      const failure = isSearchError(error) ? error : new SearchError('internal');
      if (failure.code === 'internal') {
        this.deps.log.warn('Section read failed', { code: failure.code, kind: errorKind(error) });
      } else {
        const reason = failure.reason ? { reason: failure.reason } : {};
        this.deps.log.debug('Section read refused', { code: failure.code, ...reason });
      }
      throw failure;
    }
  }

  private async run(request: ReadSectionRequest): Promise<SectionText> {
    const { deps } = this;
    const { path, headings, maxChars, signal } = request;
    const started = deps.now();
    checkAborted(signal);
    this.checkScope(path);
    let read: NoteRead;
    try {
      read = await deps.reader.read(path);
    } finally {
      // The rules may have changed while the note was read.
      this.checkScope(path);
    }
    checkAborted(signal);
    if (read.kind === 'missing') throw new SearchError('not-found');
    if (read.kind === 'no-metadata') throw notReady('loading');
    const { lines, stale, markdown } = this.resolve(read.note, request);
    const truncated = markdown.length > maxChars;
    const text = truncated ? cutAt(markdown, maxChars) : markdown;
    deps.log.debug('Section read', {
      stale,
      truncated,
      chars: text.length,
      whole: headings === null,
      ms: Math.round(deps.now() - started),
    });
    const found: Locator = {
      path,
      ...(headings ? { headings: headings.map((step) => step.text) } : {}),
      ...(headings?.some((step) => step.ordinal > 1) ? { headingOrdinals: headings.map((step) => step.ordinal) } : {}),
      lines,
    };
    return { locator: found, text, stale, ...(truncated ? { truncated: true as const } : {}) };
  }

  private resolve(note: NoteContent, request: ReadSectionRequest): { lines: Lines; stale: boolean; markdown: string } {
    try {
      // Metadata that does not know of the frontmatter yet would put it into the text.
      if (closedFrontmatterEnd(note.text) > note.bodyStart) throw new StaleMetadata();
      const extent = extentOf(note, request.headings);
      const lines = linesOf(note.text, extent);
      return { lines, stale: this.isStale(note, request, lines), markdown: markdownOf(note, extent) };
    } catch (error) {
      if (error instanceof StaleMetadata) throw notReady('loading');
      throw error;
    }
  }

  /**
   * Whether the lines moved: against the locator (the section's own lines, as the index splits it, or
   * the extent's), and against the keyword index's copy of the note.
   */
  private isStale(note: NoteContent, { path, headings, lines: given }: ReadSectionRequest, extent: Lines): boolean {
    if (!headings) return given !== null && !sameLines(given, extent);
    const own = splitSections(note).find((section) => sameHeadings(section.headings, headings))?.lines ?? null;
    if (given && !sameLines(given, own) && !sameLines(given, extent)) return true;
    const indexed = this.deps.keywords.heldLines(path, headings);
    return indexed.held && !sameLines(indexed.lines, own);
  }

  private checkScope(path: string): void {
    const decision = this.deps.scope.decide(path);
    if (!decision.inScope) throw new SearchError(decision.reason === 'not-markdown' ? 'not-found' : 'excluded');
  }
}
