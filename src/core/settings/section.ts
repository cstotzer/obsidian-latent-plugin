// A settings section: the part of the stored data one capability owns
// (ADR 0002). Sections never share a top-level key.

/** The stored data at the current settings version. */
export type StoredData = Readonly<Record<string, unknown>>;

/** What a section read from the stored data: the value, and the fields that fell back to their default. */
export interface SectionRead<T> {
  readonly value: T;
  /** Names of the stored fields that were present but invalid (never their values). */
  readonly fellBack: readonly string[];
}

export interface SettingsSection<T extends object> {
  /** Top-level keys of the stored data this section owns. */
  readonly keys: readonly string[];
  /**
   * Builds a valid value from the stored data: each field falls back to its
   * default on its own, and unknown fields are kept. Never throws.
   */
  read(data: StoredData): SectionRead<T>;
  /** The top-level keys to store for this value. */
  write(value: T): Record<string, unknown>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function readString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/** A string that is not empty; anything else gives the fallback. */
export function readNonEmptyString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value !== '' ? value : fallback;
}

/** The valid entries of a list, in order; the fallback when the value is not a list. */
export function readList<T>(value: unknown, isValid: (entry: unknown) => entry is T, fallback: () => T[]): T[] {
  return Array.isArray(value) ? value.filter(isValid) : fallback();
}
