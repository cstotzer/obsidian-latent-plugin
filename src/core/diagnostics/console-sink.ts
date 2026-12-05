// The developer console as a log sink (diagnostics-logging, ADR 0002). In mode
// `warn` it prints errors and warnings only; in mode `all` (the log file cannot
// be written) every record the logger passes. Records arrive redacted. This is
// the one module in src/ that may call console.* (no-console override).

import type { LogLevel } from './levels';
import type { LogRecord, LogSink } from '../ports/log-sink';

/** The part of `console` the sink uses; injectable for tests. */
export type ConsoleLike = Record<LogLevel, (...data: unknown[]) => void>;

export type ConsoleMode = 'warn' | 'all';

export const CONSOLE_PREFIX = '[Latent]';

function isWarnOrError(record: LogRecord): boolean {
  return record.level === 'error' || record.level === 'warn';
}

export class ConsoleSink implements LogSink {
  private currentMode: ConsoleMode = 'warn';

  constructor(private readonly target: ConsoleLike = console) {}

  get mode(): ConsoleMode {
    return this.currentMode;
  }

  setMode(mode: ConsoleMode): void {
    this.currentMode = mode;
  }

  write(record: LogRecord): void {
    if (this.currentMode === 'warn' && !isWarnOrError(record)) return;
    this.print(record);
  }

  /** Prints the records that mode `warn` left out, e.g. those a failed file did not write. */
  writeSkipped(records: readonly LogRecord[]): void {
    for (const record of records) {
      if (!isWarnOrError(record)) this.print(record);
    }
  }

  flush(): Promise<void> {
    return Promise.resolve();
  }

  close(): Promise<void> {
    return Promise.resolve();
  }

  private print(record: LogRecord): void {
    try {
      this.target[record.level](`${CONSOLE_PREFIX} ${record.line}`);
    } catch {
      // The console is the last resort; nothing to report to.
    }
  }
}
