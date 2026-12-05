// The composition root: creates the logger first, opens the settings store, starts the
// diagnostics service with the platform's log sink, registers the settings tab and reports
// settings problems. Everything else lives behind the layers of ADR 0001.
//
// The desktop adapter (Node, Electron, rotating-file-stream) is loaded lazily and only behind
// Platform.isDesktopApp (ADR 0002), so the bundle loads on a phone.

import { FileSystemAdapter, Notice, Platform, Plugin } from 'obsidian';
import { copyLog } from './adapters/obsidian/copy-log';
import { ObsidianSettingsStorage } from './adapters/obsidian/settings-storage';
import { VaultLogSink } from './adapters/obsidian/vault-log-sink';
import { ConsoleSink } from './core/diagnostics/console-sink';
import { Logger } from './core/diagnostics/logger';
import {
  DiagnosticsService,
  type ResolvedLogPath,
  type SinkHandlers,
} from './core/diagnostics/service';
import { diagnosticsSection, type DiagnosticsSettings } from './core/diagnostics/settings';
import type { LogSink } from './core/ports/log-sink';
import { settingsIssueMessage } from './core/settings/issue-message';
import { SettingsStore, type SectionList } from './core/settings/store';
import type { DesktopLogging } from './adapters/desktop';
import type { CopyLogOutcome, OpenFolderOutcome, SettingsContext } from './ui/settings/context';
import { diagnosticsGroup } from './ui/settings/diagnostics-group';
import { LatentSettingTab } from './ui/settings/settings-tab';

/** The settings sections of every capability; a capability adds one line here. */
interface Values {
  diagnostics: DiagnosticsSettings;
}
const sections: SectionList<Values> = {
  diagnostics: diagnosticsSection,
};

/** The groups of the settings tab; a capability adds one line here. */
const groups = [diagnosticsGroup];

const LOG_FOLDER_NAME = 'logs';

const timers = {
  setTimeout: (callback: () => void, ms: number): unknown => window.setTimeout(callback, ms),
  clearTimeout: (handle: unknown): void => window.clearTimeout(handle as number),
};

export default class LatentPlugin extends Plugin {
  private diagnostics: DiagnosticsService | null = null;

  async onload(): Promise<void> {
    // 1. The logger first: it buffers until the log file is open.
    const consoleSink = new ConsoleSink();
    const logger = new Logger(consoleSink);

    // 2. The settings store; its fallbacks and issues go to the buffer.
    const store = await SettingsStore.open(new ObsidianSettingsStorage(this), sections, {
      log: logger.forSource('plugin-settings'),
    });

    // 3. The diagnostics service with the platform's sink.
    const isDesktop = Platform.isDesktopApp;
    const desktop = isDesktop ? await this.loadDesktopLogging(logger) : null;
    const mobileFolder = this.manifest.dir ? `${this.manifest.dir}/${LOG_FOLDER_NAME}` : null;
    let mobileSink: VaultLogSink | null = null;

    const diagnostics = new DiagnosticsService({
      logger,
      consoleSink,
      store,
      timers,
      resolvePath: (setting): ResolvedLogPath => {
        if (isDesktop) {
          return desktop
            ? desktop.resolvePath(setting)
            : { path: '(desktop log file)', error: 'the desktop log module could not be loaded' };
        }
        const path = mobileFolder ? `${mobileFolder}/latent.log` : '(plugin folder)';
        return mobileFolder ? { path, createFolder: false } : { path, error: 'there is no plugin folder' };
      },
      openSink: (path, createFolder, handlers: SinkHandlers): LogSink => {
        if (desktop) return desktop.openSink(path, createFolder, handlers);
        mobileSink = new VaultLogSink({
          adapter: this.app.vault.adapter,
          folder: mobileFolder ?? '',
          handlers,
          timers,
        });
        return mobileSink;
      },
    });
    this.diagnostics = diagnostics;
    diagnostics.onFileFailed((failure) => {
      new Notice(
        `Latent: the log file cannot be written (${failure.path}): ${failure.reason}. Logging continues in the developer console.`,
      );
    });
    await diagnostics.start();

    // 4. The settings tab.
    const context: SettingsContext = {
      isDesktop,
      notice: (message) => {
        new Notice(message);
      },
      diagnostics: {
        defaultLogPath: desktop?.defaultLogPath ?? '',
        openLogFolder: async (): Promise<OpenFolderOutcome> => {
          if (!desktop) return { kind: 'failed', folder: '', reason: 'the desktop log module is not available' };
          return desktop.openFolder(diagnostics.currentPath ?? desktop.defaultLogPath);
        },
        copyLog: async (): Promise<CopyLogOutcome> =>
          copyLog({ sink: mobileSink, adapter: this.app.vault.adapter, clipboard: navigator.clipboard }),
      },
    };
    this.addSettingTab(new LatentSettingTab(this.app, this, { groups, store, sections, context }));

    // 5. Settings problems: one notice at load, and one for a problem found later.
    if (store.issue) new Notice(settingsIssueMessage(store.issue));
    store.onIssue((issue) => {
      new Notice(settingsIssueMessage(issue));
    });
  }

  onunload(): void {
    // Obsidian does not wait for this: closing starts writing the pending lines.
    void this.diagnostics?.close();
  }

  /** Loads the desktop adapter; null (after a log line) when it cannot be loaded. */
  private async loadDesktopLogging(logger: Logger): Promise<DesktopLogging | null> {
    try {
      const adapter = this.app.vault.adapter;
      const { createDesktopLogging } = await import('./adapters/desktop');
      return createDesktopLogging({
        pluginId: this.manifest.id,
        vaultName: this.app.vault.getName(),
        vaultBasePath: adapter instanceof FileSystemAdapter ? adapter.getBasePath() : null,
      });
    } catch (error) {
      logger.forSource('diagnostics-logging').error('The desktop log module could not be loaded:', error);
      return null;
    }
  }
}
