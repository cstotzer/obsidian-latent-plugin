// Settings versions and migrations (ADR 0002, design D6). One version for the whole
// stored data; it goes up only when a stored shape changes. Each step is a pure
// function from version N to N+1 and has a test.

import { isRecord } from './section';

/** The version this plugin writes. */
export const SETTINGS_VERSION = 1;

export type Migration = (data: Record<string, unknown>) => Record<string, unknown>;

/**
 * MIGRATIONS[n - 1] migrates version n to n + 1, so there is one step per version after 1.
 * No version of Latent ever wrote another shape: nothing to migrate yet.
 */
export const MIGRATIONS: readonly Migration[] = [];

/** The stored version: a whole number of 1 or more; missing or invalid counts as 1. */
export function readVersion(data: unknown): number {
  if (!isRecord(data)) return 1;
  const version = data.settingsVersion;
  return typeof version === 'number' && Number.isInteger(version) && version >= 1 ? version : 1;
}

/**
 * Migrates data of version `from` to `to` (default SETTINGS_VERSION), step by step; data already
 * at or past `to` is returned as it is. `steps` is for tests with a fake list.
 */
export function migrate(
  data: Record<string, unknown>,
  from: number,
  to: number = SETTINGS_VERSION,
  steps: readonly Migration[] = MIGRATIONS,
): Record<string, unknown> {
  let migrated = data;
  for (let version = from; version < to; version++) {
    migrated = steps[version - 1](migrated);
  }
  return migrated;
}
