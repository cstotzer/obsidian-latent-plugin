// DownloadLock port (model-download design D3): one lock per file being downloaded, shared by
// every window of the app on the device, so two windows never write the same file at once.
// The adapter is src/adapters/embedding/download-lock.ts (Web Locks).

export interface DownloadLock {
  /**
   * Takes the lock `name` if nobody holds it. Resolves with the function that releases it, or
   * null when another window holds it. Never waits for a holder.
   */
  tryAcquire(name: string): Promise<(() => void) | null>;
}
