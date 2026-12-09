// The fake's Markdown model (api-conformance design D2): enough of a note to split it into sections as
// the contract's locators describe, and to filter it. Not imitated: setext headings, the removal of
// `%%` comments and Obsidian's heading normalisation.

/** One heading of a heading path, with its ordinal among same-text siblings (from 1). */
export interface HeadingStep {
  readonly text: string;
  readonly ordinal: number;
}

/** First and last line, from 0, in the whole file. */
export type Lines = readonly [number, number];

export interface Heading {
  readonly path: readonly HeadingStep[];
  readonly level: number;
  /** The line of the heading itself, from 0. */
  readonly line: number;
  /** The body under the heading, up to the next heading of any level; null when there is none. */
  readonly own: Lines | null;
  /** The heading with everything under it, up to the next heading of the same or a higher level. */
  readonly extent: Lines;
}

/** What a search ranks: the preamble (empty heading path), or a heading's own body. */
export interface Section {
  readonly headings: readonly HeadingStep[];
  readonly lines: Lines;
  readonly text: string;
}

export interface ParsedNote {
  readonly lines: readonly string[];
  /** The first line after the frontmatter. */
  readonly bodyStart: number;
  readonly headings: readonly Heading[];
  readonly sections: readonly Section[];
  /** Without `#`. */
  readonly tags: readonly string[];
  /** The frontmatter's `aliases` (the key in any case): a list's strings, or a text as one alias, never split at commas; trimmed, none empty. */
  readonly aliases: readonly string[];
  readonly properties: Readonly<Record<string, unknown>>;
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const INLINE_CODE = /`[^`]*`/g;
const TAG = /(?:^|\s)#([\p{L}\p{N}_/-]+)/gu;
const DIGITS = /^\p{N}+$/u;
const COMBINING = /\p{M}/gu;
const SEPARATORS = /[^\p{L}\p{N}]+/u;

/** The words of a text as the fake compares them. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(COMBINING, '')
    .replace(/ß/g, 'ss')
    .split(SEPARATORS)
    .filter((token) => token.length > 1);
}

/** The first to the last line with text in `[from, to)`, or null. */
export function filled(lines: readonly string[], from: number, to: number): Lines | null {
  let first = from;
  let last = to - 1;
  while (first <= last && lines[first].trim() === '') first++;
  while (last >= first && lines[last].trim() === '') last--;
  return first > last ? null : [first, last];
}

function scalar(text: string): unknown {
  const quoted = /^(["'])(.*)\1$/.exec(text);
  if (quoted) return quoted[2];
  if (text === 'true' || text === 'false') return text === 'true';
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
}

/** Flat `key: value` pairs, with `[a, b]` and `- item` lists. */
function readProperties(lines: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let open: string | null = null;
  for (const line of lines) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && open !== null) {
      const held = out[open];
      out[open] = [...(Array.isArray(held) ? (held as unknown[]) : []), scalar(item[1].trim())];
      continue;
    }
    const pair = /^([^\s:][^:]*):(.*)$/.exec(line);
    if (!pair) continue;
    const [, key, rest] = pair;
    const value = rest.trim();
    open = value === '' ? key : null;
    if (value === '') out[key] = null;
    else if (value.startsWith('[') && value.endsWith(']')) {
      out[key] = value.slice(1, -1).split(',').map((part) => part.trim()).filter(Boolean).map(scalar);
    } else out[key] = scalar(value);
  }
  return out;
}

interface Mark {
  readonly line: number;
  readonly level: number;
  readonly path: readonly HeadingStep[];
}

interface Ancestor {
  readonly level: number;
  readonly step: HeadingStep;
  readonly children: Map<string, number>;
}

/** The headings and the inline tags of the body, outside fenced code. */
function scan(lines: readonly string[], from: number): { marks: Mark[]; tags: string[] } {
  const marks: Mark[] = [];
  const tags: string[] = [];
  const stack: Ancestor[] = [];
  const top = new Map<string, number>();
  let fence: string | null = null;
  for (let line = from; line < lines.length; line++) {
    const fenced = FENCE.exec(lines[line]);
    if (fence !== null) {
      // Closed by the same mark, at least as long, with nothing after it.
      if (fenced && fenced[1].startsWith(fence) && fenced[2].trim() === '') fence = null;
      continue;
    }
    if (fenced) {
      fence = fenced[1];
      continue;
    }
    for (const found of lines[line].replace(INLINE_CODE, ' ').matchAll(TAG)) {
      if (!DIGITS.test(found[1])) tags.push(found[1]);
    }
    const heading = HEADING.exec(lines[line]);
    if (!heading) continue;
    const level = heading[1].length;
    const text = heading[2] ?? '';
    while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
    const siblings = stack[stack.length - 1]?.children ?? top;
    const ordinal = (siblings.get(text) ?? 0) + 1;
    siblings.set(text, ordinal);
    stack.push({ level, step: { text, ordinal }, children: new Map() });
    marks.push({ line, level, path: stack.map((ancestor) => ancestor.step) });
  }
  return { marks, tags };
}

/** The aliases as Obsidian reads them: the first key `aliases` in any case; a list's strings, or a text as one alias (never split at commas); trimmed, none empty. `alias` is not read. */
function aliasesOf(properties: Readonly<Record<string, unknown>>): string[] {
  const key = Object.keys(properties).find((name) => name.toLowerCase() === 'aliases');
  const held = key === undefined ? undefined : properties[key];
  const names: unknown[] = Array.isArray(held) ? held : typeof held === 'string' ? [held] : [];
  return names.filter((name): name is string => typeof name === 'string').map((name) => name.trim()).filter((name) => name !== '');
}

export function parseNote(markdown: string): ParsedNote {
  const lines = markdown.split(/\r?\n/);
  const closing = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  const bodyStart = closing + 1;
  const properties = closing < 0 ? {} : readProperties(lines.slice(1, closing));
  const { marks, tags } = scan(lines, bodyStart);

  const headings: Heading[] = marks.map((mark, i) => {
    const next = marks[i + 1]?.line ?? lines.length;
    const end = marks.slice(i + 1).find((other) => other.level <= mark.level)?.line ?? lines.length;
    return {
      path: mark.path,
      level: mark.level,
      line: mark.line,
      own: filled(lines, mark.line + 1, next),
      extent: filled(lines, mark.line, end) ?? [mark.line, mark.line],
    };
  });

  const section = (path: readonly HeadingStep[], [first, last]: Lines): Section => ({
    headings: path,
    lines: [first, last],
    text: lines.slice(first, last + 1).join('\n'),
  });
  const preamble = filled(lines, bodyStart, marks[0]?.line ?? lines.length);
  const sections = [
    ...(preamble ? [section([], preamble)] : []),
    ...headings.flatMap((heading) => (heading.own ? [section(heading.path, heading.own)] : [])),
  ];

  const listed: unknown[] = [properties.tags].flat();
  const named = listed.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.replace(/^#/, ''));
  return { lines, bodyStart, headings, sections, tags: [...new Set([...named, ...tags])], aliases: aliasesOf(properties), properties };
}
