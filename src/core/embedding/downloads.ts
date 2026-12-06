// The model download as one service (model-download design D2): its state, the events that tell
// the settings group and the notice about it, and the actions download, cancel and remove. One
// instance per plugin, shared by the settings group, the notice and the self-test, so there is
// one download and one progress whoever asks. Nothing starts at construction: a download starts
// on the user's action only (a button, or the self-test command).

import type { Log } from '../diagnostics/logger';
import { Emitter } from '../events/emitter';
import { allFiles, type ModelEntry, type ModelFile } from './catalog';
import { hintFor } from './download-message';
import { addressesFor, parseEndpoint, type EndpointSettings } from './endpoints';
import type { FailureSummary } from './failures';
import { ensureModelFiles, isModelDownloadFailed, missingFiles, type ModelFilePorts } from './model-files';
import { importModelFiles, type ImportResult } from './model-import';
import type { ImportFile } from '../ports/import-file';
import { CancelSignal } from './retry';

export type DownloadState =
  /** Nothing has been read from the cache yet. */
  | { readonly kind: 'checking' }
  /** Not downloaded, or partly downloaded when `storedBytes` is more than the complete files hold. */
  | { readonly kind: 'missing'; readonly storedBytes: number; readonly totalBytes: number }
  | { readonly kind: 'downloading'; readonly receivedBytes: number; readonly totalBytes: number; readonly file: string }
  /** Files picked on the device are being stored (`receivedBytes`: the complete files plus what was imported so far). */
  | { readonly kind: 'importing'; readonly receivedBytes: number; readonly totalBytes: number; readonly file: string }
  | { readonly kind: 'ready'; readonly storedBytes: number }
  | { readonly kind: 'failed'; readonly failure: FailureSummary; readonly message: string; readonly storedBytes: number; readonly totalBytes: number }
  /** Another window holds a file this one needs. */
  | { readonly kind: 'elsewhere'; readonly file: string; readonly storedBytes: number };

/** How a download ended. It never throws: callers show the outcome. */
export type DownloadResult =
  | { readonly outcome: 'ready'; readonly downloaded: readonly ModelFile[]; readonly ms: number }
  | { readonly outcome: 'cancelled' }
  | { readonly outcome: 'elsewhere' }
  | { readonly outcome: 'failed'; readonly failure: FailureSummary; readonly message: string };

/**
 * How an import ended. It never throws: callers show the outcome. `refused`: a download or an
 * import already runs in this window. `missing`: the ids of the files still missing.
 */
export type ImportRunResult =
  | ({ readonly missing: readonly string[] } & ImportResult)
  | { readonly outcome: 'refused' }
  | { readonly outcome: 'failed'; readonly message: string };

interface DownloadEvents {
  state: DownloadState;
  /** An import ended; sent before its final state, so the notice can word that state. */
  import: ImportRunResult;
}

export interface ModelDownloadsDependencies {
  readonly entry: ModelEntry;
  readonly ports: ModelFilePorts;
  readonly log: Log;
  /** The endpoint settings, read at the start of each download (a change applies from the next one). */
  readonly endpoints: () => EndpointSettings;
}

/** The two endpoint settings, by the setting name the log carries. */
const ENDPOINT_SETTINGS = ['huggingFaceEndpoint', 'runtimeEndpoint'] as const;

export class ModelDownloads {
  private current: DownloadState = { kind: 'checking' };
  private running: Promise<DownloadResult> | null = null;
  private importing: Promise<ImportRunResult> | null = null;
  private signal: CancelSignal | null = null;
  private disposed = false;
  private emitter: Emitter<DownloadEvents>;
  private readonly files: readonly ModelFile[];
  private readonly totalBytes: number;

  constructor(private readonly deps: ModelDownloadsDependencies) {
    this.files = allFiles(deps.entry);
    this.totalBytes = this.files.reduce((sum, file) => sum + file.size, 0);
    this.emitter = this.newEmitter();
  }

  state(): DownloadState {
    return this.current;
  }

  /** Calls `listener` on every new state (not with the current one); the result removes it. */
  subscribe(listener: (state: DownloadState) => void): () => void {
    return this.emitter.subscribe('state', listener);
  }

  get isDownloading(): boolean {
    return this.running !== null;
  }

  /** Calls `listener` with the result of every import, just before its final state; the result removes it. */
  subscribeImport(listener: (result: ImportRunResult) => void): () => void {
    return this.emitter.subscribe('import', listener);
  }

  /** Reads the cache and sets `missing` or `ready`. A running download keeps its own state. */
  async refresh(): Promise<void> {
    if (this.disposed || this.running || this.importing) return;
    try {
      const missing = await missingFiles(this.deps.entry, this.deps.ports.store);
      const usage = await this.deps.ports.store.usage(this.files);
      if (this.disposed || this.running || this.importing) return;
      const storedBytes = usage.complete + usage.partial;
      this.set(missing.length === 0 ? { kind: 'ready', storedBytes } : { kind: 'missing', storedBytes, totalBytes: this.totalBytes });
    } catch (error) {
      this.deps.log.warn('The model cache could not be read', error);
      if (!this.disposed && !this.running && !this.importing) this.set({ kind: 'missing', storedBytes: 0, totalBytes: this.totalBytes });
    }
  }

  /** Downloads what is missing; a download that already runs is joined, not started again. */
  download(): Promise<DownloadResult> {
    if (this.disposed) return Promise.resolve({ outcome: 'cancelled' });
    // A download that is asked for during an import waits for it, then fetches what is still missing.
    if (!this.running) {
      const start = this.importing ? this.importing.then(() => this.run()) : this.run();
      this.running = start.finally(() => {
        this.running = null;
        this.signal = null;
      });
    }
    return this.running;
  }

  /**
   * Stores the files the user picked on the device (model-sources D4): one running slot, shared
   * with the download. Refused while a download or an import runs in this window.
   */
  importFiles(picked: readonly ImportFile[]): Promise<ImportRunResult> {
    if (this.disposed) return Promise.resolve({ outcome: 'refused' });
    if (this.running || this.importing) {
      this.deps.log.debug('Model import refused');
      return Promise.resolve({ outcome: 'refused' });
    }
    this.importing = this.runImport(picked).finally(() => {
      this.importing = null;
      this.signal = null;
    });
    return this.importing;
  }

  /** Stops the running download or import after the part or slice in flight; what is stored stays. */
  cancel(): void {
    this.signal?.cancel();
  }

  /** Deletes every file of the model, partial ones included. Refused (false) while a download runs. */
  async remove(): Promise<boolean> {
    if (this.disposed) return false;
    if (this.running || this.importing) {
      this.deps.log.debug('Remove ignored: a download is running');
      return false;
    }
    const { store } = this.deps.ports;
    const usage = await store.usage(this.files);
    for (const file of this.files) await store.remove(file);
    this.deps.log.info('Model files removed', { files: this.files.map((file) => file.id), bytes: usage.complete + usage.partial });
    this.set({ kind: 'missing', storedBytes: 0, totalBytes: this.totalBytes });
    return true;
  }

  /** On unload: stops the download, drops the listeners; later calls do nothing and nothing is written. */
  dispose(): void {
    this.disposed = true;
    this.signal?.dispose();
    this.emitter = this.newEmitter();
  }

  private async run(): Promise<DownloadResult> {
    const { entry, ports, log } = this.deps;
    const signal = new CancelSignal();
    this.signal = signal;
    try {
      const missing = await missingFiles(entry, ports.store);
      const usage = await ports.store.usage(this.files);
      if (missing.length === 0) {
        this.set({ kind: 'ready', storedBytes: usage.complete });
        return { outcome: 'ready', downloaded: [], ms: 0 };
      }
      // Complete files count in the progress too, so "42 of 137 MB" means the whole model.
      const completeBytes = usage.complete;
      this.set({ kind: 'downloading', receivedBytes: usage.complete + usage.partial, totalBytes: this.totalBytes, file: missing[0]?.id ?? '' });
      const endpoints = this.deps.endpoints();
      this.logEndpoints(endpoints, missing);
      const result = await ensureModelFiles(entry, ports, log, {
        addressesOf: (file) => addressesFor(file, endpoints).urls,
        signal,
        onProgress: (event) => {
          this.set({ kind: 'downloading', receivedBytes: completeBytes + event.receivedBytes, totalBytes: this.totalBytes, file: event.file.id });
        },
      });
      if (result.outcome === 'ready') {
        this.set({ kind: 'ready', storedBytes: this.totalBytes });
        return { outcome: 'ready', downloaded: result.downloaded, ms: result.ms };
      }
      const stored = await ports.store.usage(this.files);
      const storedBytes = stored.complete + stored.partial;
      if (result.outcome === 'elsewhere') {
        this.set({ kind: 'elsewhere', file: result.elsewhere[0]?.id ?? '', storedBytes });
        return { outcome: 'elsewhere' };
      }
      this.set({ kind: 'missing', storedBytes, totalBytes: this.totalBytes });
      return { outcome: 'cancelled' };
    } catch (error) {
      return this.failed(error);
    }
  }

  private async runImport(picked: readonly ImportFile[]): Promise<ImportRunResult> {
    const { entry, ports, log } = this.deps;
    const signal = new CancelSignal();
    this.signal = signal;
    try {
      const missing = await missingFiles(entry, ports.store);
      const usage = await ports.store.usage(this.files);
      // The complete files count in the progress, so "42 of 137 MB" means the whole model.
      const completeBytes = usage.complete;
      this.set({ kind: 'importing', receivedBytes: completeBytes, totalBytes: this.totalBytes, file: missing[0]?.id ?? '' });
      const result = await importModelFiles(entry, picked, ports, log, {
        signal,
        onProgress: (event) => {
          this.set({ kind: 'importing', receivedBytes: completeBytes + event.importedBytes, totalBytes: this.totalBytes, file: event.file.id });
        },
      });
      const stillMissing = await missingFiles(entry, ports.store);
      const done: ImportRunResult = { ...result, missing: stillMissing.map((file) => file.id) };
      this.emitter.emit('import', done);
      const stored = await ports.store.usage(this.files);
      const storedBytes = stored.complete + stored.partial;
      if (result.outcome === 'ready') this.set({ kind: 'ready', storedBytes: stored.complete });
      else if (result.outcome === 'elsewhere') this.set({ kind: 'elsewhere', file: stillMissing[0]?.id ?? '', storedBytes });
      else this.set({ kind: 'missing', storedBytes, totalBytes: this.totalBytes });
      return done;
    } catch (error) {
      return this.importFailed(error);
    }
  }

  private async importFailed(error: unknown): Promise<ImportRunResult> {
    const reason = error instanceof Error ? error.message : String(error);
    this.deps.log.error('The model import failed', error);
    const failure: FailureSummary = { file: '', kind: 'other', hint: hintFor('other'), attempts: [] };
    const message = `Could not import the model files: ${reason}. ${failure.hint}`;
    let storedBytes = 0;
    try {
      const usage = await this.deps.ports.store.usage(this.files);
      storedBytes = usage.complete + usage.partial;
    } catch {
      // The cache cannot be read either; the message says what went wrong first.
    }
    const result: ImportRunResult = { outcome: 'failed', message };
    this.emitter.emit('import', result);
    this.set({ kind: 'failed', failure, message, storedBytes, totalBytes: this.totalBytes });
    return result;
  }

  /** One warning per refused endpoint (setting and reason, never the value), one line per file an endpoint serves. */
  private logEndpoints(endpoints: EndpointSettings, missing: readonly ModelFile[]): void {
    const { log } = this.deps;
    for (const setting of ENDPOINT_SETTINGS) {
      const check = parseEndpoint(endpoints[setting]);
      if (check.kind === 'refused') log.warn('Endpoint not used', { setting, reason: check.reason });
    }
    for (const file of missing) {
      const { endpointHost } = addressesFor(file, endpoints);
      if (endpointHost !== undefined) log.info('Model file addresses include an endpoint', { file: file.id, host: endpointHost });
    }
  }

  private async failed(error: unknown): Promise<DownloadResult> {
    const reason = error instanceof Error ? error.message : String(error);
    const failure: FailureSummary = isModelDownloadFailed(error)
      ? error.summary
      : { file: '', kind: 'other', hint: hintFor('other'), attempts: [] };
    const message = isModelDownloadFailed(error) ? error.message : `Could not download the embedding model: ${reason}. ${failure.hint}`;
    if (!isModelDownloadFailed(error)) this.deps.log.error('The model download failed', error);
    let storedBytes = 0;
    try {
      const usage = await this.deps.ports.store.usage(this.files);
      storedBytes = usage.complete + usage.partial;
    } catch {
      // The cache cannot be read either; the message says what went wrong first.
    }
    this.set({ kind: 'failed', failure, message, storedBytes, totalBytes: this.totalBytes });
    return { outcome: 'failed', failure, message };
  }

  private set(state: DownloadState): void {
    if (this.disposed) return;
    this.current = state;
    this.emitter.emit('state', state);
  }

  private newEmitter(): Emitter<DownloadEvents> {
    return new Emitter<DownloadEvents>((error) => {
      this.deps.log.error('A download listener failed', error);
    });
  }
}

