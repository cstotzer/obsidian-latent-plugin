// The mobile log sink (diagnostics-logging, design D5): a LogSink on Obsidian's vault adapter,
// writing `<folder>/latent.log` and keeping one old file `latent.log.1`. Lines are queued and
// appended at most once a second or when 32 KB are queued, one write at a time, never by
// reading the file first. At 1 MB the file becomes the old one; a line is never split.

import type { DataAdapter } from 'obsidian';
import { droppedRecord } from '../../core/diagnostics/dropped';
import type { SinkHandlers } from '../../core/diagnostics/service';
import type { LogRecord, LogSink } from '../../core/ports/log-sink';

/** The part of Obsidian's DataAdapter the sink uses (all 1.7.2 or older). */
export type LogAdapter = Pick<DataAdapter, 'exists' | 'mkdir' | 'stat' | 'append' | 'rename' | 'remove'>;

export interface VaultLogSinkTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface VaultLogSinkOptions {
  adapter: LogAdapter;
  /** The logs folder, relative to the vault: `<plugin folder>/logs`. */
  folder: string;
  handlers: SinkHandlers;
  /** The file name inside the folder; default `latent.log`. */
  fileName?: string;
  /** Rotation size in bytes; default 1 MB. */
  maxFileBytes?: number;
  /** Bytes that may wait to be written; beyond that lines are dropped and counted; default 1 MB. */
  maxQueueBytes?: number;
  /** Queued bytes that start a write at once; default 32 KB. */
  flushBytes?: number;
  /** The longest a queued line waits; default 1 s. */
  flushIntervalMs?: number;
  /** `window.setTimeout` and `window.clearTimeout` from main.ts; fakes in tests. */
  timers: VaultLogSinkTimers;
}

export const LOG_FILE_NAME = 'latent.log';
const MB = 1024 * 1024;

const encoder = new TextEncoder();
const byteLength = (text: string): number => encoder.encode(text).length;

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface Queued {
  record: LogRecord;
  text: string;
  bytes: number;
}

export class VaultLogSink implements LogSink {
  readonly path: string;
  private readonly oldPath: string;
  private readonly maxFile: number;
  private readonly maxQueue: number;
  private readonly flushBytes: number;
  private readonly flushMs: number;
  private state: 'opening' | 'open' | 'failed' | 'closed' = 'opening';
  private queue: Queued[] = [];
  private queuedBytes = 0;
  private dropped = 0;
  private size = 0;
  private timer: unknown = null;
  private inFlight: Queued[] = [];
  /** The write chain: one write at a time. */
  private writes: Promise<void> = Promise.resolve();
  private readonly opened: Promise<void>;

  constructor(private readonly options: VaultLogSinkOptions) {
    const name = options.fileName ?? LOG_FILE_NAME;
    this.path = `${options.folder}/${name}`;
    this.oldPath = `${this.path}.1`;
    this.maxFile = options.maxFileBytes ?? MB;
    this.maxQueue = options.maxQueueBytes ?? MB;
    this.flushBytes = options.flushBytes ?? 32 * 1024;
    this.flushMs = options.flushIntervalMs ?? 1000;
    this.opened = this.open();
  }

  write(record: LogRecord): void {
    if (this.state === 'failed' || this.state === 'closed') return;
    const text = `${record.line}\n`;
    const bytes = byteLength(text);
    if (this.queuedBytes + bytes > this.maxQueue) {
      this.dropped++;
      return;
    }
    this.queue.push({ record, text, bytes });
    this.queuedBytes += bytes;
    if (this.state !== 'open') return; // written once the folder and file are ready
    if (this.queuedBytes >= this.flushBytes) this.startWrite();
    else this.scheduleWrite();
  }

  async flush(): Promise<void> {
    await this.opened;
    this.clearTimer();
    while (this.state === 'open' && (this.queue.length > 0 || this.dropped > 0)) {
      this.startWrite();
      await this.writes;
    }
    await this.writes;
  }

  async close(): Promise<void> {
    await this.flush();
    if (this.state !== 'failed') this.state = 'closed';
  }

  private async open(): Promise<void> {
    const { adapter, folder } = this.options;
    try {
      if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
      const stat = await adapter.stat(this.path);
      this.size = stat?.size ?? 0;
    } catch (error) {
      this.fail(reasonOf(error));
      return;
    }
    if (this.state !== 'opening') return;
    this.state = 'open';
    if (this.queue.length > 0) this.scheduleWrite();
  }

  private scheduleWrite(): void {
    if (this.timer !== null) return;
    this.timer = this.options.timers.setTimeout(() => {
      this.timer = null;
      this.startWrite();
    }, this.flushMs);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    this.options.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  private startWrite(): void {
    this.clearTimer();
    this.writes = this.writes.then(() => this.drain());
  }

  /** Writes everything queued so far, rotating before an append that would reach the limit. */
  private async drain(): Promise<void> {
    if (this.state !== 'open') return;
    for (;;) {
      // Once the waiting lines are written, one line says how many were dropped.
      if (this.queue.length === 0 && this.dropped > 0) {
        const lost = droppedRecord(this.dropped);
        this.dropped = 0;
        const text = `${lost.line}\n`;
        this.queue.push({ record: lost, text, bytes: byteLength(text) });
        this.queuedBytes += byteLength(text);
      }
      if (this.queue.length === 0 || this.state !== 'open') return;
      let batch = '';
      let batchBytes = 0;
      const taken: Queued[] = [];
      while (this.queue.length > 0) {
        const next = this.queue[0];
        const used = this.size + batchBytes;
        if (used > 0 && used + next.bytes >= this.maxFile) break; // the next line would reach the limit
        this.queue.shift();
        this.queuedBytes -= next.bytes;
        batch += next.text;
        batchBytes += next.bytes;
        taken.push(next);
      }
      try {
        if (taken.length > 0) {
          this.inFlight = taken;
          await this.options.adapter.append(this.path, batch);
          this.inFlight = [];
          this.size += batchBytes;
        }
        if (this.queue.length > 0) await this.rotate();
      } catch (error) {
        this.fail(reasonOf(error));
        return;
      }
    }
  }

  /** The current file becomes the one old file, replacing the earlier one. */
  private async rotate(): Promise<void> {
    const { adapter } = this.options;
    try {
      if (await adapter.exists(this.oldPath)) await adapter.remove(this.oldPath);
    } catch (error) {
      // A rename may still work; report and go on.
      this.safeWarning(`could not remove ${this.oldPath}: ${reasonOf(error)}`);
    }
    await adapter.rename(this.path, this.oldPath);
    this.size = 0;
  }

  private safeWarning(reason: string): void {
    try {
      this.options.handlers.onWarning(reason);
    } catch {
      // A warning must not break the sink.
    }
  }

  private fail(reason: string): void {
    if (this.state === 'failed' || this.state === 'closed') return;
    this.state = 'failed';
    this.clearTimer();
    const unwritten = [...this.inFlight, ...this.queue].map((item) => item.record);
    this.inFlight = [];
    this.queue = [];
    this.queuedBytes = 0;
    try {
      this.options.handlers.onFailure({ path: this.path, reason }, unwritten);
    } catch {
      // The service decides what to show; a throwing handler must not escape.
    }
  }
}
