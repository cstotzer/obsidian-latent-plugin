// What a settings group may use (design D3): platform facts, a way to show a notice, and the
// actions behind its buttons. Groups reach plugin services only through this context, so tests
// build one without Obsidian and without the desktop adapter.

import type { SettingGroupItem } from 'obsidian';
import type { DownloadResult, DownloadState, ImportRunResult } from '../../core/embedding/downloads';
import type { EmbeddingSettings } from '../../core/embedding/settings';
import type { ImportFile } from '../../core/ports/import-file';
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

/** What the "Embedding model" group uses of the download service (model-download design D8). */
export interface EmbeddingModelActions {
  state(): DownloadState;
  /** Calls `listener` on every new state; the result removes the listener. */
  subscribe(listener: (state: DownloadState) => void): () => void;
  /** Reads the cache (once when the tab is shown); the state events tell the result. */
  refresh(): Promise<void>;
  download(): Promise<DownloadResult>;
  cancel(): void;
  /** Stores the files the user picked; `refused` while a download or an import runs. */
  importFiles(picked: readonly ImportFile[]): Promise<ImportRunResult>;
  /** False when a download runs and nothing was deleted. */
  remove(): Promise<boolean>;
}

/** The stored endpoint settings, for the group's two text rows (model-sources design D3). */
export interface EmbeddingSettingsActions {
  get(): EmbeddingSettings;
  /** Saves one endpoint; the caller has checked it. */
  set(key: keyof EmbeddingSettings, value: string): Promise<void>;
}

/** A question the user answers in a dialog. */
export interface ConfirmRequest {
  readonly title: string;
  readonly message: string;
  /** The text of the confirm button, which uses the warning style. */
  readonly confirmText: string;
}

export interface SettingsContext {
  /** True on the desktop app (`Platform.isDesktopApp`), false on a phone or tablet. */
  readonly isDesktop: boolean;
  /** Shows a notice. */
  notice(message: string): void;
  /** Asks in a dialog; true when the user confirmed. */
  confirm(request: ConfirmRequest): Promise<boolean>;
  readonly diagnostics: DiagnosticsActions;
  readonly embeddingModel: EmbeddingModelActions;
  readonly embeddingSettings: EmbeddingSettingsActions;
  /** Opens the device's file picker in `doc` (the settings window's document); no files when it is closed without a choice. */
  pickFiles(doc: Document): Promise<ImportFile[]>;
}

/** What the tab offers a group while the tab is shown. */
export interface TabView {
  /** The tab is on screen: the group may subscribe now (the tab ends it on hide). */
  shown(): void;
}

/** One capability's group of settings in the tab. */
export interface SettingsGroup {
  readonly info: TabGroupInfo;
  /** The group's rows. Called on every render of the tab. */
  definitions(context: SettingsContext, view?: TabView): SettingGroupItem[];
  /**
   * Called when the tab is shown: subscribe to what changes while it is open. `refresh` re-evaluates the
   * rows' `visible` predicates. Returns what to call when the tab is hidden.
   */
  onShow?(context: SettingsContext, refresh: () => void): () => void;
}
