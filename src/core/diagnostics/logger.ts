// The plugin's one logger (diagnostics-logging, ADR 0002). Code logs through a
// Log from forSource('<capability>'). Each entry is filtered by the level,
// formatted and redacted here, so sinks only ever see redacted lines. Until
// the first file sink is attached, records wait in a startup buffer. Logging
// never throws into the caller.

import { formatEntry, localTimestamp, truncateEntry } from './format';
import { DEFAULT_LOG_LEVEL, isEnabled, type LogLevel } from './levels';
import { redactText } from './redact';
import type { ConsoleSink } from './console-sink';
import type { LogRecord, LogSink } from '../ports/log-sink';

export interface Log {
  error(message: string, ...details: unknown[]): void;
  warn(message: string, ...details: unknown[]): void;
  info(message: string, ...details: unknown[]): void;
  debug(message: string, ...details: unknown[]): void;
}

export interface LoggerOptions {
  level?: LogLevel;
  /** Records kept until the first file sink is attached. */
  bufferLimit?: number;
  now?: () => Date;
}

export const DEFAULT_BUFFER_LIMIT = 500;
export const REDACTION_FAILED = '[log line dropped: redaction failed]';
export const OWN_SOURCE = 'diagnostics-logging';

export class Logger {
  private threshold: LogLevel;
  private fileSink: LogSink | null = null;
  /** The startup buffer; null once a file sink was attached or the buffer was taken. */
  private buffer: LogRecord[] | null = [];
  private dropped = 0;
  private closed = false;
  private readonly secrets = new Set<string>();
  private readonly bufferLimit: number;
  private readonly now: () => Date;

  constructor(private readonly consoleSink: ConsoleSink, options: LoggerOptions = {}) {
    this.threshold = options.level ?? DEFAULT_LOG_LEVEL;
    this.bufferLimit = options.bufferLimit ?? DEFAULT_BUFFER_LIMIT;
    this.now = options.now ?? (() => new Date());
  }

  get level(): LogLevel {
    return this.threshold;
  }

  /** Filters by the new level from the next entry on. */
  setLevel(level: LogLevel): void {
    this.threshold = level;
  }

  /** A Log whose entries name `source`: a capability name, or a module name. */
  forSource(source: string): Log {
    return {
      error: (message, ...details) => this.log('error', source, message, details),
      warn: (message, ...details) => this.log('warn', source, message, details),
      info: (message, ...details) => this.log('info', source, message, details),
      debug: (message, ...details) => this.log('debug', source, message, details),
    };
  }

  /** A value that is replaced wherever it appears in later entries (8 characters or more). */
  addSecret(value: string): void {
    this.secrets.add(value);
  }

  /**
   * Sends later entries to `sink` (or to the console only, with null) and
   * returns the sink it replaces. The first sink attached gets the startup buffer.
   */
  setFileSink(sink: LogSink | null): LogSink | null {
    const previous = this.fileSink;
    this.fileSink = this.closed ? null : sink;
    if (this.fileSink && this.buffer) {
      const buffered = this.buffer;
      this.buffer = null;
      if (this.dropped > 0) {
        this.safeWrite(this.fileSink, this.record('info', OWN_SOURCE, `[${this.dropped} earlier lines dropped]`, []));
        this.dropped = 0;
      }
      for (const record of buffered) this.safeWrite(this.fileSink, record);
    }
    return previous;
  }

  /**
   * Ends the startup buffer and returns what it held, e.g. when no log file can
   * be opened at start. Later entries without a file sink go to the console only.
   */
  takeBuffer(): LogRecord[] {
    const buffered = this.buffer ?? [];
    this.buffer = null;
    this.dropped = 0;
    return buffered;
  }

  /** Closes the file sink; later entries go to the console only. */
  async close(): Promise<void> {
    this.closed = true;
    this.buffer = null;
    const sink = this.fileSink;
    this.fileSink = null;
    if (sink) {
      try {
        await sink.close();
      } catch {
        // Closing is best effort.
      }
    }
  }

  private log(level: LogLevel, source: string, message: string, details: readonly unknown[]): void {
    try {
      if (!isEnabled(level, this.threshold)) return;
      const record = this.record(level, source, message, details);
      this.safeWrite(this.consoleSink, record);
      if (this.fileSink) {
        this.safeWrite(this.fileSink, record);
      } else if (this.buffer) {
        this.buffer.push(record);
        if (this.buffer.length > this.bufferLimit) {
          this.buffer.shift();
          this.dropped++;
        }
      }
    } catch {
      // Logging never throws into the caller.
    }
  }

  private record(level: LogLevel, source: string, message: string, details: readonly unknown[]): LogRecord {
    const time = this.now();
    let line: string;
    try {
      line = truncateEntry(redactText(formatEntry(time, level, source, String(message), details), this.secrets));
    } catch {
      // Fail closed: never write text that could not be redacted.
      line = `${localTimestamp(time)} ${level.toUpperCase().padEnd(5)} [${source}] ${REDACTION_FAILED}`;
    }
    return { time, level, source, line };
  }

  private safeWrite(sink: LogSink, record: LogRecord): void {
    try {
      sink.write(record);
    } catch {
      // A sink that throws must not stop the caller or the other sinks.
    }
  }
}
