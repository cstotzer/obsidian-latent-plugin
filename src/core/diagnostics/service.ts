// Applies the diagnostics settings live (diagnostics-logging): a new level at
// once, a new log-file path 1 s after the last change (the text field saves on
// every keystroke). Swaps log sinks, falls back to the developer console when
// a log file cannot be written, and reports that once per path attempt. The
// platform's sink is opened by `openSink`, which may be asynchronous (the desktop
// adapter loads lazily).

import { Emitter } from '../events/emitter';
import type { LogRecord, LogSink, LogSinkFailure } from '../ports/log-sink';
import type { ConsoleSink } from './console-sink';
import { OWN_SOURCE, type Log, type Logger } from './logger';
import type { DiagnosticsSettings } from './settings';

/** Where the log goes for a "Log-file path" setting, or why it cannot. */
export type ResolvedLogPath =
  | { path: string; createFolder: boolean }
  | { path: string; error: string };

export interface SinkHandlers {
  /** Called once, on the sink's first failure, with the records it could not write. */
  onFailure(failure: LogSinkFailure, unwritten: readonly LogRecord[]): void;
  /** A problem the sink survived, e.g. an old file it could not remove. */
  onWarning(reason: string): void;
}

/** The part of the settings store the service uses. */
export interface DiagnosticsSettingsSource {
  get(id: 'diagnostics'): DiagnosticsSettings;
  subscribe(id: 'diagnostics', listener: (event: { changed: readonly string[] }) => void): () => void;
}

export interface ServiceTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface DiagnosticsServiceOptions {
  logger: Logger;
  consoleSink: ConsoleSink;
  store: DiagnosticsSettingsSource;
  resolvePath(setting: string): ResolvedLogPath;
  openSink(path: string, createFolder: boolean, handlers: SinkHandlers): LogSink | Promise<LogSink>;
  /** `window.setTimeout` and `window.clearTimeout` from main.ts; fakes in tests. */
  timers: ServiceTimers;
  debounceMs?: number;
}

export const PATH_DEBOUNCE_MS = 1000;

type ServiceEvents = { fileFailed: LogSinkFailure };

export class DiagnosticsService {
  private readonly events = new Emitter<ServiceEvents>(() => { /* a failing notice must not stop logging */ });
  private readonly timers: ServiceTimers;
  private readonly debounceMs: number;
  private readonly log: Log;
  private sink: LogSink | null = null;
  private path: string | null = null;
  private failed = false;
  private attempt = 0;
  private pending: unknown = null;
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly options: DiagnosticsServiceOptions) {
    this.timers = options.timers;
    this.debounceMs = options.debounceMs ?? PATH_DEBOUNCE_MS;
    this.log = options.logger.forSource(OWN_SOURCE);
  }

  /** The log file in use, or the one that failed; null before start(). */
  get currentPath(): string | null {
    return this.path;
  }

  /** True while the log goes to the developer console because the file failed. */
  get usingConsoleFallback(): boolean {
    return this.failed;
  }

  /** Listens for a log file that cannot be written; once per path attempt. */
  onFileFailed(listener: (failure: LogSinkFailure) => void): () => void {
    return this.events.subscribe('fileFailed', listener);
  }

  /** Applies the stored settings and attaches the first log file; resolves when it is attached or failed. */
  start(): Promise<void> {
    const settings = this.options.store.get('diagnostics');
    this.options.logger.setLevel(settings.logLevel);
    this.unsubscribe = this.options.store.subscribe('diagnostics', (event) => this.onChange(event.changed));
    return this.applyPath(settings.logFilePath);
  }

  /** Stops listening and closes the log file, writing what is pending. */
  async close(): Promise<void> {
    if (this.pending !== null) this.timers.clearTimeout(this.pending);
    this.pending = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.sink = null;
    this.attempt++;
    await this.options.logger.close();
  }

  private onChange(changed: readonly string[]): void {
    const settings = this.options.store.get('diagnostics');
    if (changed.includes('logLevel')) {
      // Logged before the new level applies, so the line is written when the old level allows it.
      this.log.info(`Log level changed from ${this.options.logger.level} to ${settings.logLevel}`);
      this.options.logger.setLevel(settings.logLevel);
    }
    if (changed.includes('logFilePath')) {
      if (this.pending !== null) this.timers.clearTimeout(this.pending);
      this.pending = this.timers.setTimeout(() => {
        this.pending = null;
        void this.applyPath(this.options.store.get('diagnostics').logFilePath);
      }, this.debounceMs);
    }
  }

  private async applyPath(setting: string): Promise<void> {
    const resolved = this.options.resolvePath(setting);
    if (resolved.path === this.path && !this.failed && this.sink) return;
    const attempt = ++this.attempt;
    this.path = resolved.path;
    this.failed = false;
    if ('error' in resolved) {
      this.fail({ path: resolved.path, reason: resolved.error }, []);
      return;
    }
    // Reports from a sink of an earlier attempt are ignored: it was replaced.
    const handlers: SinkHandlers = {
      onFailure: (failure, unwritten) => {
        if (attempt === this.attempt) this.fail(failure, unwritten);
      },
      onWarning: (reason) => {
        if (attempt === this.attempt) this.log.warn('Log file warning:', reason);
      },
    };
    let next: LogSink;
    try {
      next = await this.options.openSink(resolved.path, resolved.createFolder, handlers);
    } catch (error) {
      if (attempt === this.attempt) this.fail({ path: resolved.path, reason: error instanceof Error ? error.message : String(error) }, []);
      return;
    }
    if (attempt !== this.attempt || this.failed) {
      // Replaced or closed while opening, or the sink failed while it was being opened.
      void next.close().catch(() => { /* best effort */ });
      return;
    }
    this.options.consoleSink.setMode('warn');
    this.sink = next;
    const previous = this.options.logger.setFileSink(next);
    if (previous && previous !== next) void previous.close().catch(() => { /* best effort */ });
    this.log.debug('Log file opened:', resolved.path);
  }

  private fail(failure: LogSinkFailure, unwritten: readonly LogRecord[]): void {
    const reportNow = !this.failed;
    this.failed = true;
    this.options.consoleSink.setMode('all');
    this.options.consoleSink.writeSkipped([...this.options.logger.takeBuffer(), ...unwritten]);
    if (this.sink) {
      const previous = this.options.logger.setFileSink(null);
      this.sink = null;
      if (previous) void previous.close().catch(() => { /* best effort */ });
    }
    if (reportNow) {
      this.log.error(`Log file cannot be written: ${failure.path}:`, failure.reason);
      this.events.emit('fileFailed', failure);
    }
  }
}
