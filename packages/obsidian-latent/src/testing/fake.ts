// A fake of `api.v1` for callers' tests (api-conformance design D2). In memory, no timer, no I/O,
// no dependency, and it never logs.

import type { LatentErrorCode, NotReadyReason } from '../errors';
import type { IndexStatus, LatentApi, LatentV1 } from '../v1';

/** A note of the fake: its Markdown, or the Markdown with the time it was last modified. */
export type FakeNote =
  | string
  | {
      /** The whole file, frontmatter included. */
      readonly markdown: string;
      /** An ISO date-time; without it a `modified` filter never matches the note. */
      readonly modified?: string;
    };

/** The options of `createFakeLatent`. */
export interface FakeLatentOptions {
  /** The notes by vault path; only `.md` paths are notes. */
  readonly notes: Readonly<Record<string, FakeNote>>;
  /** Note paths, or folders written with a trailing `/`, that are never returned or named. */
  readonly excluded?: readonly string[];
  /** The properties a filter may name, without regard to case. */
  readonly returnableProperties?: readonly string[];
  /** Merged over the default status. */
  readonly status?: Partial<IndexStatus>;
  /** Whether search by meaning works; true by default. */
  readonly semantic?: boolean;
}

/** Drives the fake from a test. */
export interface FakeControl {
  /** Merges into the status and calls the status listeners at once. */
  setStatus(status: Partial<IndexStatus>): void;
  /** Adds or changes a note, or removes it with null; calls the index listeners unless it is excluded. */
  setNote(path: string, note: FakeNote | null): void;
  /** Makes the next `search`, `related` or `readSection` reject with this code, once. */
  failNext(code: LatentErrorCode, reason?: NotReadyReason): void;
  /** As when Latent is disabled: every later call rejects `not-ready`, reason `unloaded`. */
  unload(): void;
}

/** What `createFakeLatent` returns. */
export interface FakeLatent {
  /** What the Latent plugin instance holds as `api`, for `getAPI` on a fake `app`. */
  readonly api: LatentApi;
  /** The fake `api.v1`. */
  readonly v1: LatentV1;
  /** Drives the fake. */
  readonly control: FakeControl;
}
