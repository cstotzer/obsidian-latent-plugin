// The two events of the API (public-api design D7, D9). Status: the mapped status, only when it
// changed, the first change at once and then at most one a second, the latest always delivered.
// Changed notes: every path is checked against the index scope right before the listeners hear it,
// also for a removal; a note that is gone is decided by its path. Each listener gets its own copy.
//
// Logging (source `public-api`): a listener that throws, by the error's kind only.

import type { IndexChange, IndexStatus, Unsubscribe } from '../../packages/obsidian-latent/src';
import type { Log } from '../core/diagnostics/logger';
import type { Timers } from '../core/embedding/model-files';
import { Emitter } from '../core/events/emitter';
import type { IndexScope } from '../core/index-scope/scope';
import { errorKind } from '../core/retrieval/errors';
import type { VaultIndex } from '../core/vault-index/vault-index';

/** The shortest time between two status events. */
export const STATUS_INTERVAL_MS = 1_000;

export interface ApiEventsDeps {
  readonly vaultIndex: Pick<VaultIndex, 'subscribe' | 'subscribeChanges'>;
  readonly scope: Pick<IndexScope, 'decide' | 'decideGone'>;
  /** The API's status now. */
  readonly status: () => IndexStatus;
  readonly timers: Timers;
  readonly log: Log;
}

export interface ApiEvents {
  onStatusChange(listener: (status: IndexStatus) => void): Unsubscribe;
  onIndexChange(listener: (change: IndexChange) => void): Unsubscribe;
  /** The status may have changed without core saying so. */
  checkStatus(): void;
  /** Drops the listeners, the timer and the core subscriptions. */
  dispose(): void;
}

export function createApiEvents({ vaultIndex, scope, status, timers, log }: ApiEventsDeps): ApiEvents {
  const emitterFor = <E>(event: 'status' | 'index'): Emitter<{ event: E }> =>
    new Emitter((error) => log.warn('API listener failed', { event, kind: errorKind(error) }));
  const statusEvents = emitterFor<IndexStatus>('status');
  const indexEvents = emitterFor<readonly string[]>('index');
  const removals = new Set<Unsubscribe>();
  let disposed = false;
  let timer: unknown = null;
  /** The status the listeners know. */
  let known = JSON.stringify(status());

  const checkStatus = (): void => {
    // A running timer looks again when it ends.
    if (disposed || timer !== null) return;
    const next = status();
    const key = JSON.stringify(next);
    if (key === known) return;
    known = key;
    timer = timers.setTimeout(() => {
      timer = null;
      checkStatus();
    }, STATUS_INTERVAL_MS);
    statusEvents.emit('event', next);
  };

  const mayName = (path: string): boolean => {
    const decision = scope.decide(path);
    if (decision.inScope) return true;
    return decision.reason === 'pending' && scope.decideGone(path).inScope;
  };

  const endStatus = vaultIndex.subscribe(checkStatus);
  const endChanges = vaultIndex.subscribeChanges((changed) => {
    const paths = changed.filter(mayName);
    if (paths.length > 0) indexEvents.emit('event', paths);
  });

  const keep = (remove: Unsubscribe): Unsubscribe => {
    removals.add(remove);
    return () => {
      removals.delete(remove);
      remove();
    };
  };

  return {
    onStatusChange(listener) {
      if (disposed) return () => {};
      return keep(statusEvents.subscribe('event', (next) => listener(structuredClone(next))));
    },
    onIndexChange(listener) {
      if (disposed) return () => {};
      return keep(indexEvents.subscribe('event', (paths) => listener({ paths: [...paths] })));
    },
    checkStatus,
    dispose() {
      disposed = true;
      endStatus();
      endChanges();
      timers.clearTimeout(timer);
      timer = null;
      for (const remove of removals) remove();
      removals.clear();
    },
  };
}
