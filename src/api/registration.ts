// Offers the API on the plugin instance (public-api design D2, D9): `api` first, then the workspace
// event, so a caller that waits finds it. On unload `api` goes first, then the object is disposed.

import { LATENT_API_READY_EVENT } from '../../packages/obsidian-latent/src/access';
import type { LatentApi } from '../../packages/obsidian-latent/src';
import type { Log } from '../core/diagnostics/logger';
import type { LatentV1Handle } from './latent-v1';

/** What of the plugin instance carries the API. */
export interface ApiHost {
  api?: LatentApi;
}

/** Returns what unregisters it again. */
export function registerApi(
  host: ApiHost,
  { v1, dispose }: LatentV1Handle,
  workspace: { trigger(name: string): void },
  log: Log,
): () => void {
  host.api = { versions: [1], v1 };
  log.info('API registered', { versions: [1], apiVersion: v1.apiVersion });
  workspace.trigger(LATENT_API_READY_EVENT);
  return () => {
    delete host.api;
    dispose();
    log.info('API unregistered', { versions: [1] });
  };
}
