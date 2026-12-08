// How another plugin reaches Latent's API (public-api design D2). `app` is typed structurally, so the
// package needs no `obsidian` dependency.

import { createLatentError } from './errors';
import type { LatentV1 } from './v1';

/** The plugin id of Latent. */
export const LATENT_PLUGIN_ID = 'latent';

/** The workspace event Latent fires when its API object is there, also after a reload. */
export const LATENT_API_READY_EVENT = 'latent:api-ready';

const DEFAULT_TIMEOUT_MS = 10_000;

/** What the helpers need of Obsidian's `App`; `App` fits it as it is. */
export interface AppLike {
  /** The workspace, for the ready event. */
  readonly workspace: {
    on(name: string, callback: (...data: unknown[]) => unknown): unknown;
    offref(ref: unknown): void;
  };
}

const objectOr = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;

/**
 * The `api` field of the Latent plugin instance. `app.plugins` is not in Obsidian's public types and
 * is read here only. Obsidian removes a disabled plugin from it.
 */
function pluginApi(app: AppLike): Record<string, unknown> | undefined {
  const plugins = objectOr(objectOr(app)?.plugins);
  const latent = objectOr(objectOr(plugins?.plugins)?.[LATENT_PLUGIN_ID]);
  return objectOr(latent?.api);
}

/**
 * Latent's API of one major version, or undefined when Latent is not installed, not enabled, still
 * loading or does not serve that version. Never throws.
 *
 * @param app - the plugin's `app`.
 * @param version - the major version of the API; `1`.
 */
export function getAPI(app: AppLike, version: 1): LatentV1 | undefined {
  const api = pluginApi(app);
  const versions = api?.versions;
  if (!Array.isArray(versions) || !versions.includes(version)) return undefined;
  return objectOr(api?.[`v${version}`]) as LatentV1 | undefined;
}

/**
 * Resolves with the API at once when it is there, else when Latent says it is, whatever order the
 * plugins load in. Does not poll, and leaves no listener behind either way.
 *
 * @param app - the plugin's `app`.
 * @param version - the major version of the API; `1`.
 * @param options - `timeoutMs`: how long to wait, 10,000 ms by default.
 * @returns the API. Rejects with a `LatentError`, code `not-ready`, reason `timeout`.
 */
export function whenReady(app: AppLike, version: 1, options: { readonly timeoutMs?: number } = {}): Promise<LatentV1> {
  const there = getAPI(app, version);
  if (there) return Promise.resolve(there);
  const { timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  return new Promise((resolve, reject) => {
    const ref = app.workspace.on(LATENT_API_READY_EVENT, () => {
      const api = getAPI(app, version);
      if (!api) return;
      window.clearTimeout(timer);
      app.workspace.offref(ref);
      resolve(api);
    });
    const timer = window.setTimeout(() => {
      app.workspace.offref(ref);
      reject(createLatentError('not-ready', 'timeout'));
    }, timeoutMs);
  });
}
