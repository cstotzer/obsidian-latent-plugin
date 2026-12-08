// The suite's own assertions (api-conformance design D3), so that the package needs no assertion
// library. A failure reads `<group> / <check>: <what differed>`.

import { isLatentError, type LatentErrorCode, type NotReadyReason } from '../errors';

const SHOWN_LENGTH = 200;

/** A value as a failure shows it, cut at 200 characters. */
export function show(value: unknown): string {
  const written = JSON.stringify(value) ?? String(value);
  return written.length > SHOWN_LENGTH ? `${written.slice(0, SHOWN_LENGTH)}…` : written;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The same data, whatever the order of the keys. */
function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => same(item, b[i]));
  if (!isObject(a)) return Object.is(a, b);
  if (!isObject(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && same(a[key], b[key]));
}

/** Where a value is not plain JSON, or null when all of it is. */
function notPlain(value: unknown, at: string): string | null {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? null : at;
  if (typeof value !== 'object') return at;
  if (!Array.isArray(value)) {
    // A plain object of any realm: its prototype is that realm's `Object.prototype`, or none.
    const prototype = Object.getPrototypeOf(value) as object | null;
    if (prototype !== null && Object.getPrototypeOf(prototype) !== null) return at;
  }
  for (const [key, held] of Object.entries(value)) {
    const found = notPlain(held, `${at}.${key}`);
    if (found !== null) return found;
  }
  return null;
}

export interface Checks {
  fail(check: string, what: string): never;
  ok(check: string, condition: boolean, what: string): void;
  equal(check: string, actual: unknown, expected: unknown): void;
  keysOnly(check: string, value: unknown, allowed: readonly string[]): void;
  plain(check: string, value: unknown): void;
  /** The call rejects with a `LatentError` of this code, whose message holds none of `inputs`. */
  rejects(
    check: string,
    call: () => Promise<unknown>,
    code: LatentErrorCode,
    inputs?: readonly string[],
    reason?: NotReadyReason,
  ): Promise<void>;
}

export function checksFor(group: string): Checks {
  const fail = (check: string, what: string): never => {
    throw new Error(`${group} / ${check}: ${what}`);
  };
  const ok = (check: string, condition: boolean, what: string): void => {
    if (!condition) fail(check, what);
  };
  return {
    fail,
    ok,
    equal(check, actual, expected) {
      ok(check, same(actual, expected), `expected ${show(expected)}, got ${show(actual)}`);
    },
    keysOnly(check, value, allowed) {
      if (!isObject(value)) fail(check, `expected an object, got ${show(value)}`);
      const extra = Object.keys(value as object).filter((key) => !allowed.includes(key));
      ok(check, extra.length === 0, `keys the contract does not name: ${show(extra)}`);
    },
    plain(check, value) {
      const found = notPlain(value, 'answer');
      ok(check, found === null, `not plain JSON at ${found}`);
    },
    async rejects(check, call, code, inputs = [], reason) {
      let answered: unknown;
      try {
        answered = await call();
      } catch (error) {
        if (!isLatentError(error)) return fail(check, `rejected with something that is no LatentError: ${show(String(error))}`);
        ok(check, error.code === code, `expected the code ${show(code)}, got ${show(error.code)}`);
        if (reason !== undefined) ok(check, error.reason === reason, `expected the reason ${show(reason)}, got ${show(error.reason)}`);
        const quoted = inputs.filter((input) => error.message.includes(input));
        ok(check, quoted.length === 0, `the message holds the input ${show(quoted)}`);
        return;
      }
      fail(check, `expected a rejection with ${show(code)}, got ${show(answered)}`);
    },
  };
}
