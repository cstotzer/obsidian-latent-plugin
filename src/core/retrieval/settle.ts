// Settle (index-settle design Q1, Q2, Q4): waits until the notes a caller names are indexed as they are
// now. It never reads, embeds or stores a note itself: it asks the scope, checks file stamps through
// `VaultIndex.holdsAsNow`, moves the notes that are behind past ADR 0007's 2 s wait through
// `IndexSync.hurry` (the run engine only, so the pause and "Index on this device" are respected), and
// then looks again on every index event until the timeout. An excluded or undecided path counts as
// settled at once: it gets no stamp check and no read, and answers like a missing one.
//
// Logging: none of its own (the API logs counts and times; the sync logs how many notes it hurried).

import type { IndexScope } from '../index-scope/scope';
import type { Timers } from '../embedding/model-files';
import type { IndexSync } from '../vault-index/index-sync';
import type { VaultIndex } from '../vault-index/vault-index';
import { notReady, SearchError } from './errors';
import { validateSettle } from './request';

export interface SettleDeps {
  /** `decideGone`: a note that is gone is decided by its path alone, so its removal can be waited for. */
  readonly scope: Pick<IndexScope, 'decideGone'>;
  readonly index: Pick<VaultIndex, 'holdsAsNow' | 'subscribe' | 'subscribeChanges'>;
  readonly sync: Pick<IndexSync, 'hurry' | 'isPaused' | 'embeds'>;
  readonly timers: Timers;
}

export interface SettleAnswer {
  readonly settled: boolean;
  /** The named notes in scope that are behind, each once, in the caller's order. */
  readonly pending: string[];
  /** How many distinct paths the caller named, in scope or not. */
  readonly notes: number;
  readonly timedOut: boolean;
}

export class SettleService {
  private readonly waiting = new Set<(error: SearchError) => void>();
  private disposed = false;

  constructor(private readonly deps: SettleDeps) {}

  /** On unload: every waiting call rejects `not-ready`, reason `unloaded`, and nothing is left behind. */
  dispose(): void {
    this.disposed = true;
    for (const reject of [...this.waiting]) reject(notReady('unloaded'));
  }

  async settle(paths: unknown, options?: unknown): Promise<SettleAnswer> {
    const request = validateSettle(paths, options);
    if (this.disposed) throw notReady('unloaded');
    const { signal, timeoutMs } = request;
    if (signal?.aborted) throw new SearchError('aborted');
    const named = [...new Set(request.paths)];
    const answer = (pending: string[], timedOut: boolean): SettleAnswer => ({
      settled: pending.length === 0,
      pending,
      notes: named.length,
      timedOut,
    });

    const first = this.behind(named);
    if (first.length === 0) return answer([], false);
    if (this.deps.sync.isPaused()) return answer(first, false);
    this.deps.sync.hurry(first);
    if (timeoutMs === 0) return answer(first, false);
    return this.wait(named, first, timeoutMs, signal, answer);
  }

  /** The named notes in scope that are not indexed as they are now; the scope is asked first, each time. */
  private behind(named: readonly string[]): string[] {
    const { scope, index, sync } = this.deps;
    const withVectors = sync.embeds();
    return named.filter((path) => scope.decideGone(path).inScope && !index.holdsAsNow(path, withVectors));
  }

  private wait(
    named: readonly string[],
    first: readonly string[],
    timeoutMs: number,
    signal: AbortSignal | undefined,
    answer: (pending: string[], timedOut: boolean) => SettleAnswer,
  ): Promise<SettleAnswer> {
    const { index, sync, timers } = this.deps;
    return new Promise<SettleAnswer>((resolve, reject) => {
      let timer: unknown = null;
      const ends: (() => void)[] = [];
      let last = [...first];
      const finish = (end: () => void): void => {
        for (const stop of ends.splice(0)) stop();
        if (timer !== null) timers.clearTimeout(timer);
        timer = null;
        this.waiting.delete(fail);
        end();
      };
      const fail = (error: SearchError): void => finish(() => reject(error));
      const check = (): void => {
        last = this.behind(named);
        if (last.length === 0) finish(() => resolve(answer([], false)));
        else if (sync.isPaused()) finish(() => resolve(answer(last, false)));
      };
      this.waiting.add(fail);
      ends.push(index.subscribeChanges(check), index.subscribe(check));
      if (signal) {
        const onAbort = (): void => fail(new SearchError('aborted'));
        signal.addEventListener('abort', onAbort);
        ends.push(() => signal.removeEventListener('abort', onAbort));
      }
      timer = timers.setTimeout(() => {
        timer = null;
        const left = this.behind(named);
        finish(() => resolve(answer(left, left.length > 0)));
      }, timeoutMs);
    });
  }
}
