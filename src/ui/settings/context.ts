// What a settings group may use (design D3): platform facts, a way to show a notice, and the
// actions behind its buttons. Groups reach plugin services only through this context, so tests
// build one without Obsidian and without the desktop adapter.

import type { SettingGroupItem } from 'obsidian';
import type { DownloadResult, DownloadState, ImportRunResult } from '../../core/embedding/downloads';
import type { EmbeddingSettings } from '../../core/embedding/settings';
import type { ScopeChange, ScopeCount } from '../../core/index-scope/scope';
import type { StoredRuleLine } from '../../core/index-scope/rules';
import type { IndexScopeSettings } from '../../core/index-scope/settings';
import type { ImportFile } from '../../core/ports/import-file';
import type { SearchScopeIssue } from '../../core/retrieval/search-scopes';
import type { SearchScopeEntry } from '../../core/retrieval/settings';
import type { TabGroupInfo } from '../../core/settings/tab-groups';
import type { BuildResult, IndexStatus } from '../../core/vault-index/status';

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

/** What the "Index scope" group uses of the scope service and the stored settings (index-scope design D7). */
export interface IndexScopeActions {
  /** The stored scope settings (live: the group reads them when it renders). */
  get(): IndexScopeSettings;
  /** Saves one list of rule lines; the caller has parsed them. */
  setRules(list: 'include' | 'exclude', lines: StoredRuleLine[]): Promise<void>;
  /** Saves one property allowlist. */
  setProperties(list: 'indexed' | 'returnable', names: string[]): Promise<void>;
  /** One pass over the notes: how many are in scope, in all, and not decided yet. */
  count(): ScopeCount;
  /** False when this Obsidian lets Latent read none of its excluded files. */
  obsidianExcludedFilesAvailable(): boolean;
  /** Calls `listener` on each change that may move notes in or out of scope; the result removes it. */
  subscribe(listener: (change: ScopeChange) => void): () => void;
}

/** What the "Search scopes" group uses of the scopes and their settings (search-scopes design Q4). */
export interface SearchScopeActions {
  /** The stored scopes in order (live: the group reads them when it renders). */
  get(): readonly SearchScopeEntry[];
  /** Per stored scope, its first problem now, or null when it is usable. */
  issues(): (SearchScopeIssue | null)[];
  /** Saves the whole list; the caller has built it. */
  save(scopes: SearchScopeEntry[]): Promise<void>;
}

/** What the "Index" group uses of the vault index and its sync (section-index design D10, index-sync D7, D8). */
export interface IndexActions {
  status(): IndexStatus;
  /** Calls `listener` on every new status; the result removes the listener. */
  subscribe(listener: (status: IndexStatus) => void): () => void;
  build(): Promise<BuildResult>;
  cancel(): void;
  /** Deletes the index on this device (index-store design D8). */
  deleteIndex(): Promise<void>;
  /** Counts the notes in scope that are not indexed. */
  refreshNotIndexed(): void;
  /** "Index on this device", kept on this device only. */
  deviceIndexing(): boolean;
  setDeviceIndexing(on: boolean): void;
  /** Until Resume or a restart; whether it is paused is in the status. */
  pause(): void;
  resume(): void;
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
  /**
   * Asks in a dialog; true when the user confirmed. The dialog opens in the window of `doc` (the
   * document of the button's row: Settings has its own window on desktop).
   */
  confirm(request: ConfirmRequest, doc: Document): Promise<boolean>;
  readonly diagnostics: DiagnosticsActions;
  readonly embeddingModel: EmbeddingModelActions;
  readonly embeddingSettings: EmbeddingSettingsActions;
  readonly indexScope: IndexScopeActions;
  readonly searchScopes: SearchScopeActions;
  readonly index: IndexActions;
  /** Opens the device's file picker in `doc` (the settings window's document); no files when it is closed without a choice. */
  pickFiles(doc: Document): Promise<ImportFile[]>;
}

/** What the tab offers a group while the tab is shown. */
export interface TabView {
  /** The tab is on screen: the group may subscribe now (the tab ends it on hide). */
  shown(): void;
  /** Rows were added or removed: the tab asks Obsidian to read the definitions again. */
  update(): void;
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
