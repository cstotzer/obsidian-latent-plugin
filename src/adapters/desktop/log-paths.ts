/// <reference types="node" />
// Where the log file goes on desktop (diagnostics-logging): the OS log folder, the file name
// `<vault>-<id>.log`, and the "Log-file path" setting. Pure functions over injected platform
// facts, so tests cover every OS.

import { createHash } from 'node:crypto';
import * as path from 'node:path';
import type { ResolvedLogPath } from '../../core/diagnostics/service';

export interface LogPathFacts {
  /** `process.platform`. */
  platform: string;
  env: Readonly<Record<string, string | undefined>>;
  homedir: string;
  /** The plugin id from manifest.json, e.g. `latent`. */
  pluginId: string;
  /** `app.vault.getName()`. */
  vaultName: string;
  /** `FileSystemAdapter.getBasePath()`; null without a file-system vault. */
  vaultBasePath: string | null;
}

function pathFor(platform: string): typeof path.posix {
  return platform === 'win32' ? path.win32 : path.posix;
}

const DEVICE_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
export const MAX_NAME_LENGTH = 100;

/** A vault name as a file name on every OS (the strictest rules, Windows). */
export function sanitizeFileName(name: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are not allowed in file names
  let result = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  if (DEVICE_NAMES.test(result)) result = `${result}_`;
  result = result.slice(0, MAX_NAME_LENGTH);
  return result === '' ? 'vault' : result;
}

/** The first 6 hex characters of SHA-256 of the normalised vault path. */
export function vaultPathId(basePath: string, platform: string): string {
  const p = pathFor(platform);
  let normalised = p.resolve(basePath);
  const root = p.parse(normalised).root;
  while (normalised.length > root.length && (normalised.endsWith(p.sep) || normalised.endsWith('/'))) {
    normalised = normalised.slice(0, -1);
  }
  // Windows and macOS file systems are case-insensitive by default.
  if (platform === 'win32' || platform === 'darwin') normalised = normalised.toLowerCase();
  return createHash('sha256').update(normalised, 'utf8').digest('hex').slice(0, 6);
}

/** The OS log folder for the plugin. */
export function defaultLogFolder(facts: Pick<LogPathFacts, 'platform' | 'env' | 'homedir' | 'pluginId'>): string {
  const { platform, env, homedir, pluginId } = facts;
  if (platform === 'darwin') return path.posix.join(homedir, 'Library', 'Logs', pluginId);
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.win32.join(homedir, 'AppData', 'Local');
    return path.win32.join(local, pluginId, 'logs');
  }
  const state = env.XDG_STATE_HOME && path.posix.isAbsolute(env.XDG_STATE_HOME)
    ? env.XDG_STATE_HOME
    : path.posix.join(homedir, '.local', 'state');
  return path.posix.join(state, pluginId, 'logs');
}

/** The default log file: `<folder>/<vault>-<id>.log`, or `<vault>.log` without a base path. */
export function defaultLogFilePath(facts: LogPathFacts): string {
  const name = sanitizeFileName(facts.vaultName);
  const file = facts.vaultBasePath ? `${name}-${vaultPathId(facts.vaultBasePath, facts.platform)}.log` : `${name}.log`;
  return pathFor(facts.platform).join(defaultLogFolder(facts), file);
}

/** Where the log goes for a "Log-file path" setting. */
export function resolveLogFilePath(setting: string, defaultPath: string, platform: string): ResolvedLogPath {
  const value = setting.trim();
  if (value === '') return { path: defaultPath, createFolder: true };
  if (pathFor(platform).isAbsolute(value)) return { path: value, createFolder: false };
  return { path: value, error: 'the log-file path must be absolute' };
}
