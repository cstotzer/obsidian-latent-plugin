// Brings model files from the device into the cache (embedding-model "Model files can be imported
// from the device"; model-sources design D4): each picked file is matched to a missing pinned
// file by size, then by SHA-256 (never by name), read in 8 MiB slices that are hashed and stored
// in one pass, and committed only when the whole file checks out. It writes through the same
// store, lock and checks as a download and makes no network request.

import type { Log } from '../diagnostics/logger';
import type { ImportFile } from '../ports/import-file';
import type { ModelFileWriter } from '../ports/model-file-store';
import { allFiles, CHUNK_SIZE, type ModelEntry, type ModelFile } from './catalog';
import { lockName, missingFiles, type ModelFilePorts } from './model-files';
import type { CancelSignal } from './retry';

/** What an import needs of the download's ports: no fetcher and no timers. */
export type ImportPorts = Pick<ModelFilePorts, 'store' | 'sha256' | 'now' | 'lock'>;

/** `ready`: every file is complete. `partial`: some are still missing. `elsewhere`: what is missing is held by another window. */
export type ImportOutcome = 'ready' | 'partial' | 'cancelled' | 'elsewhere';

export interface UnmatchedFile {
  readonly name: string;
  readonly size: number;
}

export interface ImportResult {
  readonly outcome: ImportOutcome;
  /** The pinned files stored by this call. */
  readonly imported: readonly ModelFile[];
  /** The pinned files that were complete already, so their picked copy was not read. */
  readonly skipped: readonly ModelFile[];
  /** Picked files that are not part of the model (no pinned size, or a pinned size with another checksum). */
  readonly unmatched: readonly UnmatchedFile[];
  /** Time spent importing, in milliseconds (0 when nothing was read). */
  readonly ms: number;
}

export interface ImportProgress {
  readonly file: ModelFile;
  /** Bytes imported by this call: the files committed, plus the bytes of the file in progress. */
  readonly importedBytes: number;
}

export interface ImportOptions {
  readonly signal?: CancelSignal;
  readonly onProgress?: (event: ImportProgress) => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type Candidate = 'committed' | 'mismatch' | 'cancelled';

/**
 * Imports the picked files. Throws only when the cache cannot be written; a cancel, a file held by
 * another window and files that match nothing end the call with their outcome and lists instead.
 */
export async function importModelFiles(
  entry: ModelEntry,
  picked: readonly ImportFile[],
  ports: ImportPorts,
  log: Log,
  options: ImportOptions = {},
): Promise<ImportResult> {
  const started = ports.now();
  const files = allFiles(entry);
  const missing = await missingFiles(entry, ports.store);
  const missingSet = new Set(missing);
  log.info('Model import started', { picked: picked.length, bytes: picked.reduce((sum, file) => sum + file.size, 0) });
  for (const file of picked) log.debug('Model import file picked', { name: file.name, size: file.size });

  const imported: ModelFile[] = [];
  const skipped: ModelFile[] = [];
  const unmatched: UnmatchedFile[] = [];
  const heldElsewhere = new Set<ModelFile>();
  const bySize = new Map<number, ImportFile[]>();
  for (const file of picked) {
    if (!files.some((pinned) => pinned.size === file.size)) {
      log.warn('Model import file matches nothing', { size: file.size });
      unmatched.push({ name: file.name, size: file.size });
      continue;
    }
    bySize.set(file.size, [...(bySize.get(file.size) ?? []), file]);
  }

  let importedBytes = 0;
  let cancelled = false;
  for (const file of files) {
    const candidates = bySize.get(file.size);
    if (!candidates) continue;
    if (!missingSet.has(file)) {
      log.info('Model import skipped a stored file', { file: file.id });
      skipped.push(file);
      continue;
    }
    if (options.signal?.cancelled) {
      cancelled = true;
      break;
    }
    const release = ports.lock ? await ports.lock.tryAcquire(lockName(file)) : () => undefined;
    if (!release) {
      log.info('Model import in another window', { file: file.id });
      heldElsewhere.add(file);
      continue;
    }
    try {
      for (const candidate of candidates) {
        const result = await importCandidate(file, candidate, ports, log, options, importedBytes);
        if (result === 'cancelled') {
          cancelled = true;
          break;
        }
        if (result === 'committed') {
          importedBytes += file.size;
          imported.push(file);
          break;
        }
        log.warn('Model import file does not match', { file: file.id, size: candidate.size });
        unmatched.push({ name: candidate.name, size: candidate.size });
      }
    } finally {
      release();
    }
    if (cancelled) break;
  }

  let outcome: ImportOutcome;
  if (cancelled) {
    outcome = 'cancelled';
  } else {
    const stillMissing = await missingFiles(entry, ports.store);
    if (stillMissing.length === 0) outcome = 'ready';
    else if (stillMissing.every((file) => heldElsewhere.has(file))) outcome = 'elsewhere';
    else outcome = 'partial';
  }
  const ms = ports.now() - started;
  log.info('Model import finished', {
    picked: picked.length,
    matched: imported.length,
    skipped: skipped.length,
    unmatched: unmatched.length,
    bytes: importedBytes,
    ms,
    outcome,
  });
  return { outcome, imported, skipped, unmatched, ms: imported.length > 0 ? ms : 0 };
}

/** Reads one picked file into the cache as `file`; commits only when its checksum is the pinned one. */
async function importCandidate(
  file: ModelFile,
  picked: ImportFile,
  ports: ImportPorts,
  log: Log,
  options: ImportOptions,
  importedBefore: number,
): Promise<Candidate> {
  const { store } = ports;
  const { signal } = options;
  const started = ports.now();
  let writer: ModelFileWriter;
  try {
    writer = await store.beginWrite(file);
    if (writer.stored.bytes > 0) {
      // A download that stopped partway: an import cannot continue it, and a stale partial would mislead the status.
      log.info('Model file partial discarded', { file: file.id, reason: 'imported instead' });
      await writer.discard();
      writer = await store.beginWrite(file);
    }
  } catch (error) {
    throw new Error(`could not write to the cache: ${errorMessage(error)}`, { cause: error });
  }
  const progress = (bytes: number): void => {
    options.onProgress?.({ file, importedBytes: importedBefore + bytes });
  };
  const give = async (outcome: 'mismatch' | 'cancelled', bytesRead: number): Promise<Candidate> => {
    await writer.discard().catch(() => undefined);
    if (bytesRead > 0) progress(0);
    if (outcome === 'cancelled') log.info('Model import cancelled', { file: file.id, bytesRead });
    return outcome;
  };
  progress(0);
  try {
    const hash = ports.sha256.create();
    let hashMs = 0;
    let position = 0;
    while (position < file.size) {
      if (signal?.cancelled) return await give('cancelled', position);
      const end = Math.min(position + CHUNK_SIZE, file.size);
      let slice: ArrayBuffer;
      try {
        slice = await picked.read(position, end);
      } catch (error) {
        log.warn('Model import file could not be read', { file: file.id, size: picked.size, reason: errorMessage(error) });
        return await give('mismatch', position);
      }
      if (slice.byteLength !== end - position) {
        log.warn('Model import file could not be read', { file: file.id, size: picked.size, reason: 'short read' });
        return await give('mismatch', position);
      }
      if (signal?.disposed) return await give('cancelled', position); // the plugin unloaded: nothing more is written
      const hashStarted = ports.now();
      hash.update(new Uint8Array(slice));
      hashMs += ports.now() - hashStarted;
      try {
        await writer.append(slice);
      } catch (error) {
        throw new Error(`could not write to the cache: ${errorMessage(error)}`, { cause: error });
      }
      position = end;
      progress(position);
    }
    const hashStarted = ports.now();
    const actual = hash.hex();
    hashMs += ports.now() - hashStarted;
    if (actual !== file.sha256) return await give('mismatch', position);
    if (signal?.disposed) return await give('cancelled', position);
    try {
      await writer.commit();
    } catch (error) {
      throw new Error(`could not write to the cache: ${errorMessage(error)}`, { cause: error });
    }
    log.info('Model file imported', { file: file.id, bytes: file.size, ms: ports.now() - started, hashMs });
    return 'committed';
  } catch (error) {
    await writer.release().catch(() => undefined);
    throw error;
  }
}
