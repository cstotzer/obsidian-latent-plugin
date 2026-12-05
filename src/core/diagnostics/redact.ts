// Redaction (diagnostics-logging, ADR 0002): tokens, credentials and note content
// never reach a sink. Two passes: structural on detail values (secret-named
// keys, note-content keys) and by text pattern on the formatted line.

export const REDACTED = '[REDACTED]';

/**
 * Key names whose values are note content or text built from it (settings-and-logging,
 * design D4). Whole key names, any letter case: `contentLength` and `queryMs` stay readable.
 */
const CONTENT_KEY = /^(content|text|body|snippet|excerpt|markdown|chunk|passage|query)$/i;

/** Key names whose values are secrets, in detail objects. */
const SECRET_KEY = /(token|secret|passw(?:or)?d|api[-_]?key|access[-_]?key|private[-_]?key|client[-_]?secret|credential|authorization|cookie|session[-_]?key)/i;

const TEXT_PATTERNS: readonly [RegExp, string][] = [
  // GitHub tokens: classic (ghp_, gho_, ghu_, ghs_, ghr_) and fine-grained.
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}\b/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{22,255}\b/g, REDACTED],
  // Authorization header values, in text and JSON: keep the name, drop the value.
  [/(authorization["']?\s*[:=]\s*["']?)[^"'\r\n,}]+/gi, `$1${REDACTED}`],
  // Bearer and Basic credentials outside a header name; keep the scheme.
  [/\b(Bearer|Basic) [A-Za-z0-9._~+/=-]{8,}/g, `$1 ${REDACTED}`],
  // Secret-named assignments: env dumps, query strings, JSON. Keep name and separator.
  [
    /\b([A-Za-z0-9_.-]*(?:token|secret|password|passwd|api[-_]?key|access[-_]?key|private[-_]?key|credential)[A-Za-z0-9_.-]*)(["']?\s*[:=]\s*["']?)([^\s"'&,;}]+)/gi,
    `$1$2${REDACTED}`,
  ],
  // Passwords in URLs: scheme://user:password@host.
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)[^@\s/]+@/gi, `$1${REDACTED}@`],
];

/** Shortest registered secret value that is replaced verbatim. */
export const MIN_SECRET_LENGTH = 8;

/** Replaces tokens, credentials and the registered secret values in a text. */
export function redactText(text: string, secrets: Iterable<string> = []): string {
  let result = text;
  for (const secret of secrets) {
    if (secret.length >= MIN_SECRET_LENGTH) result = result.split(secret).join(REDACTED);
  }
  for (const [pattern, replacement] of TEXT_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

/** Deepest nesting of a detail value that is shown. */
export const MAX_DEPTH = 6;

/** The placeholder for a content value: only its length, for a string. */
function contentPlaceholder(value: unknown): string {
  return typeof value === 'string' ? `[content: ${value.length} chars]` : '[content]';
}

/**
 * A copy of a detail value that JSON can hold, with secret-named keys and note-content keys
 * replaced. Cycles become "[Circular]", functions "[Function]". Never changes the original.
 */
export function redactValue(value: unknown): unknown {
  return copy(value, 0, new WeakSet());
}

function copy(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === 'function') return '[Function]';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'symbol') return value.toString();
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  if (depth >= MAX_DEPTH) return Array.isArray(value) ? '[Array]' : '[Object]';
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((entry) => copy(entry, depth + 1, seen));
    if (value instanceof Error) {
      return { name: value.name, message: value.message };
    }
    const result: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(value)) {
      if (CONTENT_KEY.test(key)) {
        result[key] = field === undefined ? undefined : contentPlaceholder(field);
      } else if (SECRET_KEY.test(key)) {
        result[key] = field === undefined ? undefined : REDACTED;
      } else {
        result[key] = copy(field, depth + 1, seen);
      }
    }
    return result;
  } finally {
    // Only ancestors count as cycles; a value repeated side by side is fine.
    seen.delete(value);
  }
}
