// The log line format (diagnostics-logging):
//   2026-11-29T10:44:48.123+01:00 INFO  [plugin-settings] message details…
// Continuation lines are indented by two spaces; one entry is cut at 16 KB.

import type { LogLevel } from './levels';
import { redactValue } from './redact';

/** Longest entry in characters; longer ones end in TRUNCATED. */
export const MAX_ENTRY_LENGTH = 16 * 1024;
export const TRUNCATED = '… [truncated]';
export const UNFORMATTABLE = '[unformattable value]';

/** Local time with milliseconds and UTC offset, ISO 8601. */
export function localTimestamp(time: Date): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  const offset = -time.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}`
    + `T${pad(time.getHours())}:${pad(time.getMinutes())}:${pad(time.getSeconds())}.${pad(time.getMilliseconds(), 3)}`
    + `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** One detail as text: strings as they are, errors with their stack, other values as JSON. Never throws. */
export function formatDetail(detail: unknown): string {
  try {
    return formatDetailUnsafe(detail);
  } catch {
    return UNFORMATTABLE;
  }
}

function formatDetailUnsafe(detail: unknown): string {
  if (typeof detail === 'string') return detail;
  if (detail === undefined) return 'undefined';
  if (detail instanceof Error) return formatError(detail);
  const value = redactValue(detail);
  if (typeof value === 'string') return value;
  const json = JSON.stringify(value);
  return json === undefined ? String(value) : json;
}

function formatError(error: Error): string {
  const head = `${error.name}: ${error.message}`;
  const stack = typeof error.stack === 'string' ? error.stack.split('\n') : [];
  // A V8 stack starts with "Name: message", which may span several lines.
  const frames = stack.filter((line) => /^\s+at\s/.test(line)).map((line) => line.trim());
  return frames.length > 0 ? `${head}\n${frames.join('\n')}` : head;
}

/** The unredacted line for one entry; the logger redacts it before any sink sees it. */
export function formatEntry(time: Date, level: LogLevel, source: string, message: string, details: readonly unknown[]): string {
  const text = [message, ...details.map(formatDetail)].join(' ');
  const line = `${localTimestamp(time)} ${level.toUpperCase().padEnd(5)} [${source}] ${text}`;
  return line.replace(/\r?\n/g, '\n  ');
}

/** Cuts an entry to MAX_ENTRY_LENGTH characters. */
export function truncateEntry(line: string): string {
  return line.length > MAX_ENTRY_LENGTH ? line.slice(0, MAX_ENTRY_LENGTH - TRUNCATED.length) + TRUNCATED : line;
}
