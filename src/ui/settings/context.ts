// What a settings group may use (design D3): platform facts, a way to show a notice, and the
// actions behind its buttons. Groups reach plugin services only through this context, so tests
// build one without Obsidian and without the desktop adapter.

import type { SettingGroupItem } from 'obsidian';
import type { TabGroupInfo } from '../../core/settings/tab-groups';

/** How "Open log folder" ended (the desktop adapter's result, by shape). */
export type OpenFolderOutcome =
  | { kind: 'opened'; folder: string }
  | { kind: 'missing'; folder: string }
  | { kind: 'failed'; folder: string; reason: string };

/** How "Copy log" ended. */
export type CopyLogOutcome =
  | { kind: 'copied'; lines: number }
  | { kind: 'failed'; reason: string };

export interface DiagnosticsActions {
  /** The default log file of this vault, shown as the placeholder of "Log-file path"; desktop only. */
  readonly defaultLogPath: string;
  /** Opens the folder of the log file in use; desktop only. */
  openLogFolder(): Promise<OpenFolderOutcome>;
  /** Copies the current log file to the clipboard; mobile only. */
  copyLog(): Promise<CopyLogOutcome>;
}

export interface SettingsContext {
  /** True on the desktop app (`Platform.isDesktopApp`), false on a phone or tablet. */
  readonly isDesktop: boolean;
  /** Shows a notice. */
  notice(message: string): void;
  readonly diagnostics: DiagnosticsActions;
}

/** One capability's group of settings in the tab. */
export interface SettingsGroup {
  readonly info: TabGroupInfo;
  /** The group's rows. Called on every render of the tab. */
  definitions(context: SettingsContext): SettingGroupItem[];
}
