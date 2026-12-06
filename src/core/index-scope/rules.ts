// The rule lines of "Include rules" and "Exclude rules" (index-scope design D3): one rule per line,
// `kind: value`. Parsing gives the structured lines that are stored (invalid lines kept as their
// text, never used), the issues to show under the box, and formatting gives the text back.

import { compileGlob } from './glob';

export type RuleKind = 'folder' | 'glob' | 'tag' | 'property';

/** A rule that can be used. `property` has a `name` and, to match one value, a `value`. */
export type Rule =
  | { readonly kind: 'folder' | 'glob' | 'tag'; readonly value: string }
  | { readonly kind: 'property'; readonly name: string; readonly value?: string };

/** What is stored for one line: a rule, or the text of a line that is not one. */
export type StoredRuleLine = Rule | { readonly kind: 'invalid'; readonly text: string };

/** Why a line is not a rule. The shown texts are `ruleIssueMessage`. */
export type RuleIssue =
  | 'no-kind'
  | 'empty-value'
  | 'folder-backslash'
  | 'tag-space'
  | 'property-empty-name'
  | 'property-empty-value'
  | 'glob-negated'
  | 'glob-extglob'
  | 'glob-unreadable';

export interface RuleLineIssue {
  /** 1-based, counted in the text as typed (blank lines included). */
  readonly line: number;
  readonly reason: RuleIssue;
}

export interface ParsedRuleLines {
  readonly lines: StoredRuleLine[];
  readonly issues: RuleLineIssue[];
}

const KINDS: readonly RuleKind[] = ['folder', 'glob', 'tag', 'property'];

const isKind = (text: string): text is RuleKind => (KINDS as readonly string[]).includes(text);

/** The text shown under a box for an issue, after "Line N: ". Never holds the line's own text. */
export function ruleIssueMessage(reason: RuleIssue): string {
  switch (reason) {
    case 'no-kind':
      return 'a rule starts with folder:, glob:, tag: or property:. For a tag write tag: #secret.';
    case 'empty-value':
      return 'the rule has no value.';
    case 'folder-backslash':
      return 'use / between folders, not \\.';
    case 'tag-space':
      return 'a tag has no spaces.';
    case 'property-empty-name':
      return 'the property has no name.';
    case 'property-empty-value':
      return 'the value after = is empty; leave out = to match any value.';
    case 'glob-negated':
      return 'a glob cannot start with !. Use the other list instead.';
    case 'glob-extglob':
      return 'extended patterns like +(…) are not supported.';
    case 'glob-unreadable':
      return 'not a valid glob; check that every [, { and ( is closed.';
  }
}

/** Why a rule cannot be used, or null. Used for typed lines and for entries read from the stored data. */
export function checkRule(rule: Rule): RuleIssue | null {
  switch (rule.kind) {
    case 'folder':
      if (rule.value === '') return 'empty-value';
      return rule.value.includes('\\') ? 'folder-backslash' : null;
    case 'glob': {
      const compiled = compileGlob(rule.value);
      if (compiled.kind === 'ok') return null;
      switch (compiled.reason) {
        case 'empty':
          return 'empty-value';
        case 'negated':
          return 'glob-negated';
        case 'extglob':
          return 'glob-extglob';
        case 'unreadable':
          return 'glob-unreadable';
      }
      return null;
    }
    case 'tag':
      if (rule.value === '') return 'empty-value';
      return /\s/.test(rule.value) ? 'tag-space' : null;
    case 'property':
      if (rule.name === '') return 'property-empty-name';
      return rule.value === '' ? 'property-empty-value' : null;
  }
}

/** The rule one non-blank, trimmed line spells, or why it is not one. */
function parseLine(text: string): Rule | RuleIssue {
  const colon = text.indexOf(':');
  if (colon < 0) return 'no-kind';
  const kind = text.slice(0, colon).trim().toLowerCase();
  if (!isKind(kind)) return 'no-kind';
  const value = text.slice(colon + 1).trim();
  if (value === '') return 'empty-value';
  let rule: Rule;
  switch (kind) {
    case 'folder':
      rule = { kind, value: value.replace(/^\/+|\/+$/g, '') };
      break;
    case 'tag':
      rule = { kind, value: value.startsWith('#') ? value.slice(1) : value };
      break;
    case 'glob':
      rule = { kind, value };
      break;
    case 'property': {
      const equals = value.indexOf('=');
      rule =
        equals < 0
          ? { kind, name: value }
          : { kind, name: value.slice(0, equals).trim(), value: value.slice(equals + 1).trim() };
      break;
    }
  }
  return checkRule(rule) ?? rule;
}

/** Parses the text of a rule box. Blank lines are dropped but counted in the line numbers. */
export function parseRuleLines(text: string): ParsedRuleLines {
  const lines: StoredRuleLine[] = [];
  const issues: RuleLineIssue[] = [];
  text.split(/\r\n|\r|\n/).forEach((raw, index) => {
    const trimmed = raw.trim();
    if (trimmed === '') return;
    const parsed = parseLine(trimmed);
    if (typeof parsed === 'string') {
      lines.push({ kind: 'invalid', text: trimmed });
      issues.push({ line: index + 1, reason: parsed });
    } else {
      lines.push(parsed);
    }
  });
  return { lines, issues };
}

/** One line as shown in the box: `kind: value`, `tag: #x`, `property: n = v`, an invalid line as typed. */
export function formatRuleLine(line: StoredRuleLine): string {
  switch (line.kind) {
    case 'invalid':
      return line.text;
    case 'tag':
      return `tag: #${line.value}`;
    case 'property':
      return line.value === undefined ? `property: ${line.name}` : `property: ${line.name} = ${line.value}`;
    default:
      return `${line.kind}: ${line.value}`;
  }
}

/** The text of a rule box, one line per stored line, in stored order. */
export function formatRuleLines(lines: readonly StoredRuleLine[]): string {
  return lines.map(formatRuleLine).join('\n');
}

/**
 * The issues of stored lines, numbered by their place in the box as it is shown (blank lines are not
 * stored, so line N is the Nth stored line).
 */
export function issuesOfStored(lines: readonly StoredRuleLine[]): RuleLineIssue[] {
  const issues: RuleLineIssue[] = [];
  lines.forEach((line, index) => {
    if (line.kind !== 'invalid') return;
    const again = parseRuleLines(line.text).issues[0];
    issues.push({ line: index + 1, reason: again?.reason ?? 'no-kind' });
  });
  return issues;
}

/** The lines that can be used, in order. */
export function validRules(lines: readonly StoredRuleLine[]): Rule[] {
  return lines.filter((line): line is Rule => line.kind !== 'invalid');
}
