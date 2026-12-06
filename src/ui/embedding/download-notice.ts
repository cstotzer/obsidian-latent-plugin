// The notice that follows a model download (model-download design D7): one notice per download,
// opened on its first progress, updated with each stored part, ended with the outcome (ready,
// cancelled, failed with its hint, or downloading in another window) and closed 8 seconds later.
// It listens to the download service for the plugin's lifetime, so the settings button and the
// self-test command both get it. The texts are core's (download-message.ts).

import {
  cancelledNotice,
  ELSEWHERE_NOTICE,
  failedDownloadNotice,
  progressNotice,
  readyNotice,
} from '../../core/embedding/download-message';
import type { DownloadState } from '../../core/embedding/downloads';
import type { Timers } from '../../core/embedding/model-files';

/** How long the final text stays before the notice closes. */
export const NOTICE_HIDE_MS = 8_000;

/** The part of Obsidian's `Notice` the presenter uses. */
export interface NoticeHandle {
  setMessage(message: string): unknown;
  hide(): void;
}

export interface DownloadNoticeDependencies {
  readonly downloads: { subscribe(listener: (state: DownloadState) => void): () => void };
  /** Opens a notice that stays open until it is hidden (`new Notice(text, 0)`). */
  open(message: string): NoticeHandle;
  readonly timers: Timers;
}

export class DownloadNotice {
  private notice: NoticeHandle | null = null;
  /** The final text is shown: later states wait for the next download. */
  private ended = false;
  private hideTimer: unknown = null;
  private readonly unsubscribe: () => void;

  constructor(private readonly deps: DownloadNoticeDependencies) {
    this.unsubscribe = deps.downloads.subscribe((state) => {
      this.onState(state);
    });
  }

  dispose(): void {
    this.unsubscribe();
    this.close();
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
      case 'ready':
        this.end(readyNotice());
        return;
      case 'missing':
        this.end(cancelledNotice(state.storedBytes, state.totalBytes));
        return;
      case 'failed':
        this.end(failedDownloadNotice(state.message));
        return;
      case 'elsewhere':
        this.end(ELSEWHERE_NOTICE);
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
