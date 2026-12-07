// The notice that follows an index build (section-index design D10, index-sync design D10): one
// notice per run that asks for one (a build by hand; the first run on its own into an empty index),
// opened on its first progress, updated at most every 250 ms, ended with the outcome and closed
// 8 seconds later. It listens for the plugin's lifetime, so the button and the command both get it.

import type { Timers } from '../../core/embedding/model-files';
import type { IndexStatus } from '../../core/vault-index/status';
import { outcomeNoticeText, progressNoticeText } from '../../core/vault-index/status-message';

/** How long the final text stays before the notice closes. */
export const NOTICE_HIDE_MS = 8_000;
/** The shortest time between two progress updates. */
export const NOTICE_UPDATE_MS = 250;

/** The part of Obsidian's `Notice` the presenter uses. */
export interface NoticeHandle {
  setMessage(message: string): unknown;
  hide(): void;
}

export interface BuildNoticeDependencies {
  readonly index: { subscribe(listener: (status: IndexStatus) => void): () => void };
  /** Opens a notice that stays open until it is hidden (`new Notice(text, 0)`). */
  open(message: string): NoticeHandle;
  readonly timers: Timers;
}

export class BuildNotice {
  private notice: NoticeHandle | null = null;
  /** The final text is shown: later states wait for the next build. */
  private ended = false;
  private hideTimer: unknown = null;
  /** Runs while a further update has to wait. */
  private updateTimer: unknown = null;
  private shown = '';
  private latest = '';
  private readonly unsubscribe: () => void;

  constructor(private readonly deps: BuildNoticeDependencies) {
    this.unsubscribe = deps.index.subscribe((status) => {
      this.onStatus(status);
    });
  }

  dispose(): void {
    this.unsubscribe();
    this.close();
  }

  private onStatus(status: IndexStatus): void {
    if (status.state === 'indexing') {
      if (status.running?.notice && status.progress) this.progress(progressNoticeText(status.progress.done, status.progress.total));
      return;
    }
    this.end(outcomeNoticeText(status));
  }

  private progress(text: string): void {
    this.latest = text;
    if (!this.notice || this.ended) {
      this.close(); // a new build opens a new notice
      this.notice = this.deps.open(text);
      this.shown = text;
      this.wait();
    } else if (this.updateTimer === null) {
      this.update();
    }
  }

  private update(): void {
    if (this.latest === this.shown) return;
    this.shown = this.latest;
    this.notice?.setMessage(this.latest);
    this.wait();
  }

  private wait(): void {
    this.updateTimer = this.deps.timers.setTimeout(() => {
      this.updateTimer = null;
      this.update();
    }, NOTICE_UPDATE_MS);
  }

  /** Shows the outcome in the open notice and closes it after a while; nothing without a build. */
  private end(text: string): void {
    if (!this.notice || this.ended) return;
    this.ended = true;
    this.stopUpdates();
    this.notice.setMessage(text);
    this.hideTimer = this.deps.timers.setTimeout(() => {
      this.close();
    }, NOTICE_HIDE_MS);
  }

  private stopUpdates(): void {
    if (this.updateTimer !== null) this.deps.timers.clearTimeout(this.updateTimer);
    this.updateTimer = null;
  }

  private close(): void {
    this.stopUpdates();
    if (this.hideTimer !== null) this.deps.timers.clearTimeout(this.hideTimer);
    this.hideTimer = null;
    this.notice?.hide();
    this.notice = null;
    this.ended = false;
  }
}
