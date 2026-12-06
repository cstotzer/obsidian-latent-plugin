// DownloadLock over the Web Locks API (model-download design D3). `navigator.locks` is shared by
// every window of the app's origin and the browser releases a lock when its window closes or
// crashes. Without it (a webview too old for it) every lock is granted: the final checksum still
// protects the cache and a phone has one window. This file imports no obsidian (ADR 0003).

import type { Log } from '../../core/diagnostics/logger';
import type { DownloadLock } from '../../core/ports/download-lock';

/** The part of `navigator.locks` the adapter uses. */
export interface LockManagerLike {
  request(
    name: string,
    options: { ifAvailable: true },
    callback: (lock: object | null) => Promise<void> | undefined,
  ): Promise<unknown>;
}

export class WebDownloadLock implements DownloadLock {
  private reportedMissing = false;

  constructor(private readonly locks: LockManagerLike | undefined, private readonly log?: Log) {}

  tryAcquire(name: string): Promise<(() => void) | null> {
    const locks = this.locks;
    if (!locks || typeof locks.request !== 'function') return Promise.resolve(this.granted());
    return new Promise<(() => void) | null>((resolve) => {
      locks
        .request(name, { ifAvailable: true }, (lock) => {
          if (!lock) {
            resolve(null);
            return undefined;
          }
          // The lock stays held until the returned function resolves this promise.
          return new Promise<void>((release) => {
            resolve(() => {
              release();
            });
          });
        })
        .catch(() => {
          resolve(this.granted());
        });
    });
  }

  private granted(): () => void {
    if (!this.reportedMissing) {
      this.reportedMissing = true;
      this.log?.debug('Web Locks unavailable');
    }
    return () => undefined;
  }
}
