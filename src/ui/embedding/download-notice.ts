// The notice that follows a model download (model-download design D7): one notice per download,
// opened on its first progress, updated with each stored part, ended with the outcome (ready,
// cancelled, failed with its hint, or downloading in another window) and closed 8 seconds later.
// An import is told the same way, with its own texts (progress, what was imported and what is
// still missing, the files that are not part of the model).
// It listens to the download service for the plugin's lifetime, so the settings button and the
// self-test command both get it. The texts are core's (download-message.ts).

import {
  cancelledNotice,
  ELSEWHERE_NOTICE,
  failedDownloadNotice,
  importOutcomeNotice,
  importProgressNotice,
  progressNotice,
  readyNotice,
} from '../../core/embedding/download-message';
import type { DownloadState, ImportRunResult } from '../../core/embedding/downloads';
import type { Timers } from '../../core/embedding/model-files';

/** How long the final text stays before the notice closes. */
export const NOTICE_HIDE_MS = 8_000;

/** The part of Obsidian's `Notice` the presenter uses. */
export interface NoticeHandle {
  setMessage(message: string): unknown;
  hide(): void;
}

export interface DownloadNoticeDependencies {
  readonly downloads: {
    subscribe(listener: (state: DownloadState) => void): () => void;
    /** Told the result of every import, just before its final state. */
    subscribeImport(listener: (result: ImportRunResult) => void): () => void;
  };
  /** Opens a notice that stays open until it is hidden (`new Notice(text, 0)`). */
  open(message: string): NoticeHandle;
  readonly timers: Timers;
}

export class DownloadNotice {
  private notice: NoticeHandle | null = null;
  /** The final text is shown: later states wait for the next download. */
  private ended = false;
  private hideTimer: unknown = null;
  /** The result of the import that is ending: it words the final state. */
  private importResult: ImportRunResult | null = null;
  private readonly unsubscribes: (() => void)[];

  constructor(private readonly deps: DownloadNoticeDependencies) {
    this.unsubscribes = [
      deps.downloads.subscribe((state) => {
        this.onState(state);
      }),
      deps.downloads.subscribeImport((result) => {
        this.importResult = result;
      }),
    ];
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.close();
  }

  /** The text that ends the notice: the import's, when an import just ended, else the download's. */
  private final(fallback: string): string {
    const result = this.importResult;
    this.importResult = null;
    return (result && importOutcomeNotice(result)) ?? fallback;
  }

  private onState(state: DownloadState): void {
    switch (state.kind) {
      case 'downloading': {
        const text = progressNotice(state.receivedBytes, state.totalBytes);
        if (this.notice && !this.ended) {
          this.notice.setMessage(text);
        } else {
          this.close(); // a second download opens a new notice
          this.notice = this.deps.open(text);
          this.ended = false;
        }
        return;
      }
      case 'importing': {
        const text = importProgressNotice(state.receivedBytes, state.totalBytes);
        if (this.notice && !this.ended) {
          this.notice.setMessage(text);
        } else {
          this.close();
          this.notice = this.deps.open(text);
          this.ended = false;
        }
        return;
      }
      case 'ready':
        this.end(this.final(readyNotice()));
        return;
      case 'missing':
        this.end(this.final(cancelledNotice(state.storedBytes, state.totalBytes)));
        return;
      case 'failed':
        this.end(this.final(failedDownloadNotice(state.message)));
        return;
      case 'elsewhere':
        this.end(this.final(ELSEWHERE_NOTICE));
        return;
      case 'checking':
        return;
    }
  }

  /** Shows the outcome in the open notice and closes it after a while; nothing without a download. */
  private end(text: string): void {
    if (!this.notice || this.ended) return;
    this.ended = true;
    this.notice.setMessage(text);
    this.hideTimer = this.deps.timers.setTimeout(() => {
      this.close();
    }, NOTICE_HIDE_MS);
  }

  private close(): void {
    if (this.hideTimer !== null) this.deps.timers.clearTimeout(this.hideTimer);
    this.hideTimer = null;
    this.notice?.hide();
    this.notice = null;
    this.ended = false;
  }
}
