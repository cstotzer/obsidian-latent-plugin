/// <reference types="node" />
// The desktop log file sink (diagnostics-logging): a LogSink on rotating-file-stream
// 3.2.x in classical logrotate mode (`rotate: 3`), so old files are `<file>.1`
// to `<file>.3`. The library is used only here (ADR 0002). Never use its
// `maxFiles` mode with an absolute file name: its default name generator then
// writes rotated files under the process's working directory.

import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import { createStream, type Generator } from 'rotating-file-stream';
import { droppedRecord } from '../../core/diagnostics/dropped';
import type { LogRecord, LogSink } from '../../core/ports/log-sink';
import type { SinkHandlers } from '../../core/diagnostics/service';

/** The part of a rotating file stream the sink uses; injectable for tests. */
export interface LogStream {
  write(chunk: string, callback: (error?: Error | null) => void): boolean;
  end(callback?: () => void): unknown;
  on(event: 'error' | 'warning', listener: (error: Error) => void): unknown;
  readonly writableLength: number;
}

export type LogStreamFactory = (generator: Generator, options: { size: string; rotate: number }) => LogStream;

export interface FileLogSinkOptions {
  path: string;
  /** False for a custom path: its folder must already exist. */
  createFolder: boolean;
  handlers: SinkHandlers;
  /** Rotation size; default '5M'. */
  size?: string;
  /** Old files kept; default 3. */
  rotate?: number;
  /** Bytes the stream may hold in memory before new records are dropped; default 1 MB. */
  maxBuffered?: number;
  /** How long close() waits for the stream to finish; default 2 s. */
  closeTimeoutMs?: number;
  /** `window.setTimeout` and `window.clearTimeout` from the adapter's index; Node's in tests. */
  timers: { setTimeout(callback: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };
  createStream?: LogStreamFactory;
  folderExists?: (folder: string) => Promise<boolean>;
}

const defaultFolderExists = (folder: string) =>
  fsp.stat(folder).then((stat) => stat.isDirectory(), () => false);

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class FileLogSink implements LogSink {
  private stream: LogStream | null = null;
  private state: 'opening' | 'open' | 'failed' | 'closed' = 'opening';
  private closing = false;
  /** Records taken before the stream exists. */
  private waiting: LogRecord[] = [];
  /** Records handed to the stream whose write has not completed yet. */
  private pending: LogRecord[] = [];
  private dropped = 0;
  private flushWaiters: (() => void)[] = [];
  private readonly opened: Promise<void>;

  constructor(private readonly options: FileLogSinkOptions) {
    this.opened = this.open();
  }

  write(record: LogRecord): void {
    if (this.closing || this.state === 'failed' || this.state === 'closed') return;
    if (this.state === 'opening') {
      this.waiting.push(record);
      return;
    }
    this.send(record);
  }

  flush(): Promise<void> {
    if (this.isIdle()) return Promise.resolve();
    return new Promise((resolve) => this.flushWaiters.push(resolve));
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    await this.opened;
    const stream = this.stream;
    if (stream && this.state === 'open') {
      await new Promise<void>((resolve) => {
        const timer = this.options.timers.setTimeout(resolve, this.options.closeTimeoutMs ?? 2000);
        try {
          stream.end(() => {
            this.options.timers.clearTimeout(timer);
            resolve();
          });
        } catch {
          this.options.timers.clearTimeout(timer);
          resolve();
        }
      });
    }
    if (this.state !== 'failed') this.state = 'closed';
    this.resolveFlushWaiters();
  }

  private async open(): Promise<void> {
    const { path, createFolder } = this.options;
    try {
      if (!createFolder) {
        const folder = nodePath.dirname(path);
        const exists = await (this.options.folderExists ?? defaultFolderExists)(folder);
        if (!exists) {
          this.fail(`folder does not exist: ${folder}`);
          return;
        }
      }
      const factory = this.options.createStream ?? createStream;
      // Classical mode calls the generator with the index only: null for the
      // log file itself, 1..rotate for the old files.
      const generator = ((index: number | null) => (index ? `${path}.${index}` : path)) as unknown as Generator;
      const stream = factory(generator, { size: this.options.size ?? '5M', rotate: this.options.rotate ?? 3 });
      stream.on('error', (error) => this.fail(reasonOf(error)));
      stream.on('warning', (error) => {
        try {
          this.options.handlers.onWarning(reasonOf(error));
        } catch {
          // A warning must not break the sink.
        }
      });
      this.stream = stream;
      if (this.state !== 'opening') return;
      this.state = 'open';
      const waiting = this.waiting;
      this.waiting = [];
      for (const record of waiting) this.send(record);
      this.checkFlushed();
    } catch (error) {
      this.fail(reasonOf(error));
    }
  }

  private send(record: LogRecord): void {
    const stream = this.stream;
    if (!stream) return;
    if (stream.writableLength > (this.options.maxBuffered ?? 1024 * 1024)) {
      this.dropped++;
      return;
    }
    if (this.dropped > 0) {
      const count = this.dropped;
      this.dropped = 0;
      this.sendRaw(stream, droppedRecord(count));
    }
    this.sendRaw(stream, record);
  }

  private sendRaw(stream: LogStream, record: LogRecord): void {
    this.pending.push(record);
    try {
      stream.write(`${record.line}\n`, (error) => {
        if (error) {
          this.fail(reasonOf(error));
          return;
        }
        // Write callbacks run in order.
        this.pending.shift();
        this.checkFlushed();
      });
    } catch (error) {
      this.fail(reasonOf(error));
    }
  }

  private fail(reason: string): void {
    if (this.state === 'failed' || this.state === 'closed') return;
    this.state = 'failed';
    const unwritten = [...this.pending, ...this.waiting];
    this.pending = [];
    this.waiting = [];
    try {
      this.options.handlers.onFailure({ path: this.options.path, reason }, unwritten);
    } catch {
      // The service decides what to show; a throwing handler must not escape.
    }
    this.resolveFlushWaiters();
  }

  private isIdle(): boolean {
    if (this.state === 'failed' || this.state === 'closed') return true;
    return this.state === 'open' && this.pending.length === 0 && this.waiting.length === 0;
  }

  private checkFlushed(): void {
    if (this.isIdle()) this.resolveFlushWaiters();
  }

  private resolveFlushWaiters(): void {
    const waiters = this.flushWaiters;
    this.flushWaiters = [];
    for (const resolve of waiters) resolve();
  }
}
