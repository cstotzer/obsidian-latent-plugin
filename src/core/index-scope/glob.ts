// Glob rules (index-scope design D2): picomatch 4.0.7 through its `posix` entry, which skips the
// platform check of `index.js` (vault paths use `/` on every OS). Options: names that start with a
// dot match like others, no extended patterns (picomatch's repeated-extglob ReDoS), an unclosed
// bracket throws. Matched against the whole vault path, case-sensitively, without `basename`.
//
// A pattern a user types is refused here, with a reason, instead of matching something else.

import picomatch from 'picomatch/posix';

/** Why a glob is not used. The shown texts live in rules.ts (`ruleIssueMessage`). */
export type GlobRefusal = 'empty' | 'negated' | 'extglob' | 'unreadable';

export type CompiledGlob =
  | { readonly kind: 'ok'; readonly matches: (path: string) => boolean }
  | { readonly kind: 'refused'; readonly reason: GlobRefusal };

const OPTIONS = { dot: true, noextglob: true, strictBrackets: true } as const;

/** An extended pattern opener: with `noextglob` it would silently match literally. */
const EXTGLOB = /[?*+@!]\(/;

/** Compiles a glob once; refuses an empty, negated, extended or unreadable pattern. */
export function compileGlob(pattern: string): CompiledGlob {
  if (pattern.trim() === '') return { kind: 'refused', reason: 'empty' };
  if (pattern.startsWith('!')) return { kind: 'refused', reason: 'negated' };
  if (EXTGLOB.test(pattern)) return { kind: 'refused', reason: 'extglob' };
  try {
    // makeRe throws for a pattern strictBrackets rejects; the matcher itself is built from the same options.
    picomatch.makeRe(pattern, OPTIONS);
    return { kind: 'ok', matches: picomatch(pattern, OPTIONS) };
  } catch {
    // A fixed reason: picomatch's message is never shown or logged.
    return { kind: 'refused', reason: 'unreadable' };
  }
}
