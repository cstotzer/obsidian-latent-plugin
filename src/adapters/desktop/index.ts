/// <reference types="node" />
// The desktop adapter's one entry: the only module `main.ts` loads, lazily and only behind
// `Platform.isDesktopApp` (ADR 0002). It builds the log path rules from the facts of the vault
// and of the machine, opens the rotating log file and opens folders in the system file manager.
// It imports Node built-ins, `electron` and `rotating-file-stream`, and never `obsidian`.

import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as nodePath from 'node:path';
import type { ResolvedLogPath, SinkHandlers } from '../../core/diagnostics/service';
import type { LogSink } from '../../core/ports/log-sink';
import { FileLogSink } from './file-log-sink';
import { defaultLogFilePath, resolveLogFilePath, type LogPathFacts } from './log-paths';
import { openFolder as openInFileManager, type ShellLike } from './shell';

/** What `main.ts` knows: the plugin id and the vault. */
export interface VaultFacts {
  /** The plugin id from manifest.json. */
  pluginId: string;
  /** `app.vault.getName()`. */
  vaultName: string;
  /** `FileSystemAdapter.getBasePath()`; null without a file-system vault. */
  vaultBasePath: string | null;
}

/** What the machine says; read here because shared code must not touch `process`. */
export interface SystemFacts {
  platform: string;
  env: Readonly<Record<string, string | undefined>>;
  homedir: string;
}

export interface DesktopLoggingOptions {
  system?: SystemFacts;
  /** `window.setTimeout` and `window.clearTimeout` by default; Node's in tests. */
  timers?: { setTimeout(callback: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };
  shell?: ShellLike | null;
}

/** How "Open log folder" ended. */
export type OpenFolderResult =
  | { kind: 'opened'; folder: string }
  | { kind: 'missing'; folder: string }
  | { kind: 'failed'; folder: string; reason: string };

export interface DesktopLogging {
  /** The default log file for this vault: the placeholder of "Log-file path". */
  readonly defaultLogPath: string;
  /** Where the log goes for a "Log-file path" setting. */
  resolvePath(setting: string): ResolvedLogPath;
  /** Opens the rotating log file; failures arrive through `handlers`. */
  openSink(path: string, createFolder: boolean, handlers: SinkHandlers): LogSink;
  /** Opens the folder of `logFile` in the system file manager. */
  openFolder(logFile: string): Promise<OpenFolderResult>;
}

function readSystemFacts(): SystemFacts {
  return { platform: process.platform, env: process.env, homedir: os.homedir() };
}

const isFolder = (folder: string) => fsp.stat(folder).then((stat) => stat.isDirectory(), () => false);

export function createDesktopLogging(vault: VaultFacts, options: DesktopLoggingOptions = {}): DesktopLogging {
  const system = options.system ?? readSystemFacts();
  const timers = options.timers ?? {
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: (handle) => window.clearTimeout(handle as number),
  };
  const facts: LogPathFacts = { ...system, ...vault };
  const defaultLogPath = defaultLogFilePath(facts);
  const pathModule = system.platform === 'win32' ? nodePath.win32 : nodePath.posix;

  return {
    defaultLogPath,
    resolvePath: (setting) => resolveLogFilePath(setting, defaultLogPath, system.platform),
    openSink: (path, createFolder, handlers) => new FileLogSink({ path, createFolder, handlers, timers }),
    async openFolder(logFile) {
      const folder = pathModule.dirname(logFile);
      if (!(await isFolder(folder))) return { kind: 'missing', folder };
      const failure = await openInFileManager(folder, options.shell);
      return failure === null ? { kind: 'opened', folder } : { kind: 'failed', folder, reason: failure };
    },
  };
}
