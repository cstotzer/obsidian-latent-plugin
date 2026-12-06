// Brings the pinned model and runtime files onto the device (embedding-model, ADR 0003; design D3
// to D6 of model-download): a file already complete in the cache is not fetched; a missing one is
// downloaded in ranges from its addresses in order, hashed incrementally, size- and
// checksum-checked, and committed only then. A part that fails with a passing problem is tried
// again on the same address (retry.ts); a stored partial file is checked, hashed again and
// continued; a cancel stops after the part in flight. A failing address ends that address, never
// the file's other addresses. Everything outside core comes in through ports.

import type { Log } from '../diagnostics/logger';
import type { DownloadLock } from '../ports/download-lock';
import type { ModelFileStore, ModelFileWriter } from '../ports/model-file-store';
import type { RangeFetcher, RangeResponse } from '../ports/range-fetcher';
import type { Sha256, Sha256Factory } from '../ports/sha256';
import { allFiles, CHUNK_SIZE, type ModelEntry, type ModelFile } from './catalog';
import { failureMessage, hintFor } from './download-message';
import { classifyFailure, type FailedAttempt, type FailureInput, type FailureKind, type FailureSummary } from './failures';
import { PART_TRIES, retryPause, wait, type CancelSignal } from './retry';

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
  /** One lock per file across windows; without it every file is downloaded here. */
  readonly lock?: DownloadLock;
  /** Dice in [0, 1] for the pause between tries; `Math.random` when absent. */
  readonly random?: () => number;
}

/** One address that failed: its host, the reason as received and the kind of the failure. */
export type DownloadAttempt = FailedAttempt;

/** `ready`: every file is complete. `cancelled`: stopped by the user or the unload. `elsewhere`: another window holds a file. */
export type EnsureOutcome = 'ready' | 'cancelled' | 'elsewhere';

export interface EnsureResult {
  readonly outcome: EnsureOutcome;
  /** The files that were downloaded in this call. */
  readonly downloaded: readonly ModelFile[];
  /** The files another window was downloading, so this call skipped them. */
  readonly elsewhere: readonly ModelFile[];
  /** Time spent downloading, in milliseconds (0 when everything was cached). */
  readonly ms: number;
}

export interface ProgressEvent {
  readonly file: ModelFile;
  readonly host: string;
  /** Bytes stored over all the files this call has to download, resumed bytes included. */
  readonly receivedBytes: number;
  /** The pinned sizes of those files together. */
  readonly totalBytes: number;
}

export interface EnsureOptions {
  readonly onProgress?: (event: ProgressEvent) => void;
  readonly signal?: CancelSignal;
  /** The addresses to try for a file, in order; `file.urls` when absent (mirror endpoints, model-sources D1). */
  readonly addressesOf?: (file: ModelFile) => readonly string[];
}

/** Thrown when no address delivered a file with the pinned size and checksum. */
export class ModelDownloadFailed extends Error {
  readonly file: ModelFile;
  readonly attempts: readonly DownloadAttempt[];
  readonly summary: FailureSummary;
  constructor(file: ModelFile, attempts: readonly DownloadAttempt[]) {
    const kind: FailureKind = attempts[attempts.length - 1]?.kind ?? 'other';
    const summary: FailureSummary = { file: file.id, kind, hint: hintFor(kind), attempts };
    super(failureMessage(summary));
    this.name = 'ModelDownloadFailed';
    this.file = file;
    this.attempts = attempts;
    this.summary = summary;
  }
}

/** Checks by name: each loaded copy of this module has its own class. */
export function isModelDownloadFailed(error: unknown): error is ModelDownloadFailed {
  return error instanceof Error && error.name === 'ModelDownloadFailed';
}

/** One address ended without delivering the file. */
class HostFailed extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly flags: { readonly timeout?: boolean; readonly mismatch?: boolean } = {},
  ) {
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

function failureOf(error: unknown): FailureInput {
  if (error instanceof HostFailed) {
    return {
      reason: error.message,
      ...(error.status !== undefined ? { status: error.status } : {}),
      ...(error.flags.timeout ? { timeout: true } : {}),
      ...(error.flags.mismatch ? { mismatch: true } : {}),
    };
  }
  return { reason: errorMessage(error) };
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

/** The name of the lock that keeps two windows from downloading one file. */
export function lockName(file: ModelFile): string {
  return `latent-model-download:${file.sha256}`;
}

/** Bytes stored per file over the files of one call; the total is what the progress reports. */
class Tally {
  private readonly bytes = new Map<string, number>();
  constructor(readonly totalBytes: number) {}
  set(file: ModelFile, bytes: number): void {
    this.bytes.set(file.id, bytes);
  }
  get receivedBytes(): number {
    let sum = 0;
    for (const value of this.bytes.values()) sum += value;
    return sum;
  }
}

interface Context {
  readonly ports: ModelFilePorts;
  readonly log: Log;
  readonly tally: Tally;
  readonly onProgress: ((event: ProgressEvent) => void) | undefined;
  readonly signal: CancelSignal | undefined;
  readonly addressesOf: (file: ModelFile) => readonly string[];
}

/**
 * Makes every file of the entry (and the runtime binary) complete in the cache. Throws
 * ModelDownloadFailed when a file cannot be had from any address; a cancel or a file held by
 * another window ends the call with that outcome instead.
 */
export async function ensureModelFiles(
  entry: ModelEntry,
  ports: ModelFilePorts,
  log: Log,
  options: EnsureOptions = {},
): Promise<EnsureResult> {
  const downloaded: ModelFile[] = [];
  const elsewhere: ModelFile[] = [];
  const started = ports.now();
  const files = allFiles(entry);
  const complete = new Set<ModelFile>();
  for (const file of files) {
    if (await ports.store.isComplete(file)) complete.add(file);
  }
  const missing = files.filter((file) => !complete.has(file));
  const tally = new Tally(missing.reduce((sum, file) => sum + file.size, 0));
  for (const file of missing) tally.set(file, (await ports.store.usage([file])).partial);
  const context: Context = {
    ports,
    log,
    tally,
    onProgress: options.onProgress,
    signal: options.signal,
    addressesOf: options.addressesOf ?? ((file) => file.urls),
  };

  let persisted = false;
  let outcome: EnsureOutcome = 'ready';
  for (const file of files) {
    if (complete.has(file)) {
      log.debug('Model file cache hit', { file: file.id });
      continue;
    }
    if (options.signal?.cancelled) {
      outcome = 'cancelled';
      break;
    }
    log.info('Model file cache miss', { file: file.id });
    if (!persisted) {
      persisted = true;
      await ports.store.persist();
    }
    const release = ports.lock ? await ports.lock.tryAcquire(lockName(file)) : () => undefined;
    if (!release) {
      log.info('Model download in another window', { file: file.id });
      elsewhere.push(file);
      continue;
    }
    try {
      const result = await downloadFile(file, context);
      if (result === 'cancelled') {
        outcome = 'cancelled';
        break;
      }
    } finally {
      release();
    }
    downloaded.push(file);
  }
  if (outcome === 'ready' && elsewhere.length > 0) outcome = 'elsewhere';
  return { outcome, downloaded, elsewhere, ms: downloaded.length > 0 ? ports.now() - started : 0 };
}

async function downloadFile(file: ModelFile, context: Context): Promise<'done' | 'cancelled'> {
  const { log } = context;
  const attempts: DownloadAttempt[] = [];
  for (const url of context.addressesOf(file)) {
    const host = hostOf(url);
    try {
      return await downloadFrom(file, url, host, context);
    } catch (error) {
      const failure = failureOf(error);
      const { kind } = classifyFailure(failure);
      const reason = errorMessage(error);
      attempts.push({ host, reason, kind });
      if (error instanceof StoreFailed) break;
      if (error instanceof HostFailed && error.flags.mismatch) continue; // already logged with both digests
      log.warn('Model file download failed on a host', {
        file: file.id,
        host,
        ...(failure.status !== undefined ? { status: failure.status } : {}),
        reason,
        kind,
      });
    }
  }
  const last = attempts[attempts.length - 1];
  log.error('Model file could not be downloaded', { file: file.id, attempts, kind: last?.kind ?? 'other' });
  throw new ModelDownloadFailed(file, attempts);
}

async function downloadFrom(file: ModelFile, url: string, host: string, context: Context): Promise<'done' | 'cancelled'> {
  const { ports, log, tally, signal } = context;
  const parts = Math.ceil(file.size / CHUNK_SIZE);
  const started = ports.now();
  let hashMs = 0;
  let writer: ModelFileWriter;
  try {
    writer = await ports.store.beginWrite(file);
  } catch (error) {
    throw new StoreFailed(`could not write to the cache: ${errorMessage(error)}`);
  }
  const report = (position: number): void => {
    tally.set(file, position);
    context.onProgress?.({ file, host, receivedBytes: tally.receivedBytes, totalBytes: tally.totalBytes });
  };
  const cancelled = async (position: number): Promise<'cancelled'> => {
    await writer.release().catch(() => undefined);
    log.info('Model download cancelled', { file: file.id, bytesStored: position });
    return 'cancelled';
  };
  try {
    let hash = ports.sha256.create();
    let position = 0;
    let chunks = 0;
    let resumedFrom = 0;

    if (writer.stored.bytes > 0) {
      const resumed = await checkStored(file, writer, ports, log, signal);
      if (resumed === 'cancelled') return await cancelled(writer.stored.bytes);
      if (resumed) {
        ({ hash, position, chunks } = resumed);
        hashMs += resumed.hashMs;
        resumedFrom = position;
        report(position);
      } else {
        await writer.discard();
        tally.set(file, 0);
      }
    }

    log.info('Model file download started', { file: file.id, host, size: file.size, resumedFrom });
    while (position < file.size) {
      if (signal?.cancelled) return await cancelled(position);
      const end = Math.min(position + CHUNK_SIZE, file.size) - 1;
      const partStarted = ports.now();
      const part = await fetchPart(file, url, host, position, end, chunks + 1, context);
      if (part === 'cancelled') return await cancelled(position);
      const { response } = part;
      if (signal?.disposed) return await cancelled(position); // the plugin unloaded: nothing more is written
      if (part.whole && position > 0) {
        // The host ignored the range and sent the whole file: what was stored is not needed.
        log.warn('Model file partial discarded', { file: file.id, reason: 'host sent the whole file' });
        await writer.discard();
        hash = ports.sha256.create();
        position = 0;
        chunks = 0;
        hashMs = 0;
        resumedFrom = 0;
      }
      const hashStarted = ports.now();
      hash.update(new Uint8Array(response.body));
      hashMs += ports.now() - hashStarted;
      try {
        await writer.append(response.body);
      } catch (error) {
        throw new StoreFailed(`could not write to the cache: ${errorMessage(error)}`);
      }
      position += part.bytes;
      chunks++;
      log.debug('Model file part downloaded', {
        file: file.id,
        part: part.whole ? 1 : chunks,
        of: part.whole ? 1 : parts,
        ms: ports.now() - partStarted,
      });
      report(position);
    }
    if (position !== file.size) throw new HostFailed(`wrong size: ${position} bytes, expected ${file.size}`, 206);
    const hashStarted = ports.now();
    const actual = hash.hex();
    hashMs += ports.now() - hashStarted;
    if (actual !== file.sha256) {
      log.warn('Model file checksum mismatch', { file: file.id, host, expected: file.sha256, actual });
      await writer.discard().catch(() => undefined);
      tally.set(file, 0);
      throw new HostFailed('checksum mismatch', undefined, { mismatch: true });
    }
    if (signal?.disposed) return await cancelled(position);
    try {
      await writer.commit();
    } catch (error) {
      throw new StoreFailed(`could not write to the cache: ${errorMessage(error)}`);
    }
    log.info('Model file downloaded', { file: file.id, host, bytes: position, ms: ports.now() - started, hashMs, resumedFrom });
    return 'done';
  } catch (error) {
    // The parts stored so far stay for a later download; a mismatch was discarded above.
    await writer.release().catch(() => undefined);
    throw error;
  }
}

/** What a stored partial file gave back when it was checked. */
interface Resumed {
  readonly hash: Sha256;
  readonly position: number;
  readonly chunks: number;
  readonly hashMs: number;
}

/**
 * Checks the parts a partial file holds and hashes them again into a fresh SHA-256 (the hash's
 * state cannot be saved). Returns null when the partial does not check out (the caller discards
 * it), 'cancelled' when a cancel came in between two parts.
 */
async function checkStored(
  file: ModelFile,
  writer: ModelFileWriter,
  ports: ModelFilePorts,
  log: Log,
  signal: CancelSignal | undefined,
): Promise<Resumed | 'cancelled' | null> {
  const { chunks, bytes } = writer.stored;
  const discarded = (reason: string): null => {
    log.warn('Model file partial discarded', { file: file.id, reason });
    return null;
  };
  if (bytes > file.size) return discarded('size mismatch');
  const hash = ports.sha256.create();
  let hashMs = 0;
  let total = 0;
  for (let index = 0; index < chunks; index++) {
    if (signal?.cancelled) return 'cancelled';
    let chunk: ArrayBuffer;
    try {
      chunk = await writer.readStoredChunk(index);
    } catch {
      return discarded('unreadable chunk');
    }
    const last = index === chunks - 1;
    const whole = chunks === 1 && chunk.byteLength === file.size;
    // Every part but the last is a full part; the last one is a short part, or the whole file.
    if (!whole && (last ? chunk.byteLength > CHUNK_SIZE || chunk.byteLength === 0 : chunk.byteLength !== CHUNK_SIZE)) {
      return discarded('size mismatch');
    }
    const hashStarted = ports.now();
    hash.update(new Uint8Array(chunk));
    hashMs += ports.now() - hashStarted;
    total += chunk.byteLength;
  }
  if (total !== bytes) return discarded('size mismatch');
  log.info('Model file resume checked', { file: file.id, chunks, bytes, hashMs });
  return { hash, position: bytes, chunks, hashMs };
}

interface AcceptedPart {
  readonly response: RangeResponse;
  readonly bytes: number;
  /** The host sent the whole file (status 200). */
  readonly whole: boolean;
}

/** One part, tried again on the same address while the failure is a passing one (D4). */
async function fetchPart(
  file: ModelFile,
  url: string,
  host: string,
  start: number,
  end: number,
  partNumber: number,
  context: Context,
): Promise<AcceptedPart | 'cancelled'> {
  const { ports, log, signal } = context;
  for (let attempt = 1; ; attempt++) {
    if (signal?.cancelled) return 'cancelled';
    try {
      const response = await withTimeout(ports.fetcher.fetch(url, { start, end }), ports);
      const { bytes, whole } = acceptPart(response, start, end, file);
      return { response, bytes, whole };
    } catch (error) {
      const failure = failureOf(error);
      const { kind, retry } = classifyFailure(failure);
      const pause = retry ? retryPause(attempt, ports.random ?? Math.random) : null;
      log.warn('Model file part failed', {
        file: file.id,
        host,
        part: partNumber,
        try: attempt,
        of: PART_TRIES,
        ...(failure.status !== undefined ? { status: failure.status } : {}),
        reason: failure.reason,
        kind,
        retry: pause !== null,
      });
      if (pause === null) throw error instanceof Error ? error : new Error(String(error));
      log.debug('Model file retry pause', { file: file.id, host, ms: pause });
      await wait(pause, ports.timers, signal);
    }
  }
}

/** Checks one response against the request and returns how many bytes it carries. */
function acceptPart(
  response: RangeResponse,
  start: number,
  end: number,
  file: ModelFile,
): { bytes: number; whole: boolean } {
  const length = response.body.byteLength;
  if (response.status === 206) {
    const range = response.contentRange;
    if (!range) throw new HostFailed('HTTP 206 without a Content-Range header', 206);
    if (range.start !== start || range.end !== end || range.total !== file.size) {
      throw new HostFailed(`unexpected Content-Range bytes ${range.start}-${range.end}/${range.total}, expected ${start}-${end}/${file.size}`, 206);
    }
    if (length !== end - start + 1) throw new HostFailed(`wrong part length: ${length} bytes, expected ${end - start + 1}`, 206);
    return { bytes: length, whole: false };
  }
  if (response.status === 200) {
    // The host ignored the range: only the whole file fits.
    if (length !== file.size) throw new HostFailed(`wrong size: ${length} bytes, expected ${file.size}`, 200);
    return { bytes: length, whole: true };
  }
  throw new HostFailed(`HTTP ${response.status}`, response.status);
}

/** Rejects when `promise` takes longer than PART_TIMEOUT_MS; the request itself cannot be cancelled. */
function withTimeout<T>(promise: Promise<T>, ports: ModelFilePorts): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const handle = ports.timers.setTimeout(() => {
      reject(new HostFailed(`no answer within ${PART_TIMEOUT_MS / 1000} s`, undefined, { timeout: true }));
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
