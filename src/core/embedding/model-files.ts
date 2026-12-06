// Brings the pinned model and runtime files onto the device (embedding-model, ADR 0003, design D4):
// a file already complete in the cache is not fetched; a missing one is downloaded in ranges from
// its addresses in order, hashed incrementally, size- and checksum-checked, and committed only
// then. A failing address ends that address, never the file's other addresses; nothing is retried.
// Everything outside core comes in through ports.

import type { Log } from '../diagnostics/logger';
import type { ModelFileStore } from '../ports/model-file-store';
import type { RangeFetcher } from '../ports/range-fetcher';
import type { Sha256Factory } from '../ports/sha256';
import { allFiles, CHUNK_SIZE, type ModelEntry, type ModelFile } from './catalog';

/** Each part gets this long; requestUrl has no timeout of its own. */
export const PART_TIMEOUT_MS = 60_000;

export interface Timers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ModelFilePorts {
  readonly fetcher: RangeFetcher;
  readonly store: ModelFileStore;
  readonly sha256: Sha256Factory;
  readonly timers: Timers;
  /** Milliseconds since some fixed point; a clock for durations. */
  readonly now: () => number;
}

export interface DownloadAttempt {
  readonly host: string;
  readonly reason: string;
}

export interface EnsureResult {
  /** The files that were downloaded in this call. */
  readonly downloaded: readonly ModelFile[];
  /** Time spent downloading, in milliseconds (0 when everything was cached). */
  readonly ms: number;
}

export interface ProgressEvent {
  readonly file: ModelFile;
  readonly host: string;
  readonly receivedBytes: number;
}

/** Thrown when no address delivered a file with the pinned size and checksum. */
export class ModelDownloadFailed extends Error {
  readonly file: ModelFile;
  readonly attempts: readonly DownloadAttempt[];
  constructor(file: ModelFile, attempts: readonly DownloadAttempt[]) {
    const list = attempts.map((attempt) => `${attempt.host}: ${attempt.reason}`).join('; ');
    super(`Could not download ${file.id}: ${list}`);
    this.name = 'ModelDownloadFailed';
    this.file = file;
    this.attempts = attempts;
  }
}

/** Checks by name: each loaded copy of this module has its own class. */
export function isModelDownloadFailed(error: unknown): error is ModelDownloadFailed {
  return error instanceof Error && error.name === 'ModelDownloadFailed';
}

/** One address ended without delivering the file. */
class HostFailed extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'HostFailed';
  }
}

/** The cache could not take a part: not the address's fault, so no other address is tried. */
class StoreFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoreFailed';
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'unknown host';
  }
}

/** The files of the entry (runtime included) that are not complete in the cache. */
export async function missingFiles(entry: ModelEntry, store: ModelFileStore): Promise<ModelFile[]> {
  const missing: ModelFile[] = [];
  for (const file of allFiles(entry)) {
    if (!(await store.isComplete(file))) missing.push(file);
  }
  return missing;
}

/**
 * Makes every file of the entry (and the runtime binary) complete in the cache. Throws
 * ModelDownloadFailed when a file cannot be had from any address.
 */
export async function ensureModelFiles(
  entry: ModelEntry,
  ports: ModelFilePorts,
  log: Log,
  onProgress?: (event: ProgressEvent) => void,
): Promise<EnsureResult> {
  const downloaded: ModelFile[] = [];
  const started = ports.now();
  let persisted = false;
  for (const file of allFiles(entry)) {
    if (await ports.store.isComplete(file)) {
      log.debug('Model file cache hit', { file: file.id });
      continue;
    }
    log.info('Model file cache miss', { file: file.id });
    if (!persisted) {
      persisted = true;
      await ports.store.persist();
    }
    await downloadFile(file, ports, log, onProgress);
    downloaded.push(file);
  }
  return { downloaded, ms: downloaded.length > 0 ? ports.now() - started : 0 };
}

async function downloadFile(
  file: ModelFile,
  ports: ModelFilePorts,
  log: Log,
  onProgress: ((event: ProgressEvent) => void) | undefined,
): Promise<void> {
  const attempts: DownloadAttempt[] = [];
  for (const url of file.urls) {
    const host = hostOf(url);
    try {
      await downloadFrom(file, url, host, ports, log, onProgress);
      return;
    } catch (error) {
      const reason = errorMessage(error);
      attempts.push({ host, reason });
      if (error instanceof StoreFailed) break;
      if (reason.startsWith('checksum mismatch')) continue; // already logged with both digests
      log.warn('Model file download failed on a host', {
        file: file.id,
        host,
        ...(error instanceof HostFailed && error.status !== undefined ? { status: error.status } : {}),
        reason,
      });
    }
  }
  log.error('Model file could not be downloaded', { file: file.id, attempts });
  throw new ModelDownloadFailed(file, attempts);
}

async function downloadFrom(
  file: ModelFile,
  url: string,
  host: string,
  ports: ModelFilePorts,
  log: Log,
  onProgress: ((event: ProgressEvent) => void) | undefined,
): Promise<void> {
  log.info('Model file download started', { file: file.id, host, size: file.size });
  const started = ports.now();
  let hashMs = 0;
  const hash = ports.sha256.create();
  let writer;
  try {
    writer = await ports.store.beginWrite(file);
  } catch (error) {
    throw new StoreFailed(`could not write to the cache: ${errorMessage(error)}`);
  }
  try {
    let parts = Math.ceil(file.size / CHUNK_SIZE);
    let position = 0;
    let part = 0;
    while (position < file.size) {
      const end = Math.min(position + CHUNK_SIZE, file.size) - 1;
      const partStarted = ports.now();
      const response = await withTimeout(ports.fetcher.fetch(url, { start: position, end }), ports);
      const bytes = acceptPart(response, position, end, file);
      if (response.status === 200) {
        // The host ignored the range and sent the whole file.
        part = 1;
        parts = 1;
      } else part++;
      const hashStarted = ports.now();
      hash.update(new Uint8Array(response.body));
      hashMs += ports.now() - hashStarted;
      try {
        await writer.append(response.body);
      } catch (error) {
        throw new StoreFailed(`could not write to the cache: ${errorMessage(error)}`);
      }
      position += bytes;
      log.debug('Model file part downloaded', { file: file.id, part, of: parts, ms: ports.now() - partStarted });
      onProgress?.({ file, host, receivedBytes: position });
    }
    if (position !== file.size) throw new HostFailed(`wrong size: ${position} bytes, expected ${file.size}`);
    const hashStarted = ports.now();
    const actual = hash.hex();
    hashMs += ports.now() - hashStarted;
    if (actual !== file.sha256) {
      log.warn('Model file checksum mismatch', { file: file.id, host, expected: file.sha256, actual });
      throw new HostFailed('checksum mismatch');
    }
    try {
      await writer.commit();
    } catch (error) {
      throw new StoreFailed(`could not write to the cache: ${errorMessage(error)}`);
    }
    log.info('Model file downloaded', { file: file.id, host, bytes: position, ms: ports.now() - started, hashMs });
  } catch (error) {
    await writer.discard().catch(() => undefined);
    throw error;
  }
}

/** Checks one response against the request and returns how many bytes it carries. */
function acceptPart(
  response: { status: number; body: ArrayBuffer; contentRange?: { start: number; end: number; total: number } },
  start: number,
  end: number,
  file: ModelFile,
): number {
  const length = response.body.byteLength;
  if (response.status === 206) {
    const range = response.contentRange;
    if (!range) throw new HostFailed('HTTP 206 without a Content-Range header', 206);
    if (range.start !== start || range.end !== end || range.total !== file.size) {
      throw new HostFailed(`unexpected Content-Range bytes ${range.start}-${range.end}/${range.total}, expected ${start}-${end}/${file.size}`, 206);
    }
    if (length !== end - start + 1) throw new HostFailed(`wrong part length: ${length} bytes, expected ${end - start + 1}`, 206);
    return length;
  }
  if (response.status === 200) {
    if (start !== 0) throw new HostFailed('HTTP 200 for a later part: the host sent the whole file again', 200);
    if (length !== file.size) throw new HostFailed(`wrong size: ${length} bytes, expected ${file.size}`, 200);
    return length;
  }
  throw new HostFailed(`HTTP ${response.status}`, response.status);
}

/** Rejects when `promise` takes longer than PART_TIMEOUT_MS; the request itself cannot be cancelled. */
function withTimeout<T>(promise: Promise<T>, ports: ModelFilePorts): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const handle = ports.timers.setTimeout(() => {
      reject(new HostFailed(`no answer within ${PART_TIMEOUT_MS / 1000} s`));
    }, PART_TIMEOUT_MS);
    promise.then(
      (value) => {
        ports.timers.clearTimeout(handle);
        resolve(value);
      },
      (error: unknown) => {
        ports.timers.clearTimeout(handle);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
