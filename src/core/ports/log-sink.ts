// LogSink port (diagnostics-logging, ADR 0002): where formatted, redacted log lines go.
// Adapters: the rotating file on desktop (adapters/desktop), the vault file on mobile
// (adapters/obsidian); the developer console sink lives in core/diagnostics.

import type { LogLevel } from '../diagnostics/levels';

export interface LogRecord {
  readonly time: Date;
  readonly level: LogLevel;
  readonly source: string;
  /** Formatted and redacted; no trailing newline; continuation lines indented. */
  readonly line: string;
}

/** Why a sink could not write. */
export interface LogSinkFailure {
  readonly path: string;
  readonly reason: string;
}

export interface LogSink {
  /** Takes one record. Never throws, never waits for I/O. */
  write(record: LogRecord): void;
  /** Resolves when every record taken so far is written, or dropped after a failure. */
  flush(): Promise<void>;
  /** Stops taking records and writes what is pending. */
  close(): Promise<void>;
}
