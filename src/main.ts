// The composition root: creates the logger first, opens the settings store, starts the
// diagnostics service with the platform's log sink, registers the settings tab and reports
// settings problems. Everything else lives behind the layers of ADR 0001.
//
// The desktop adapter (Node, Electron, rotating-file-stream) is loaded lazily and only behind
// Platform.isDesktopApp (ADR 0002), so the bundle loads on a phone.

import { FileSystemAdapter, Notice, Platform, Plugin } from 'obsidian';
import { IdbModelStore } from './adapters/embedding/idb-model-store';
import { NobleSha256Factory } from './adapters/embedding/sha256';
import { WebDownloadLock } from './adapters/embedding/download-lock';
import { WorkerEmbedder, type WorkerLike } from './adapters/embedding/worker-host';
import { IdbIndexDatabases } from './adapters/index-db/idb-index-database';
import { copyLog } from './adapters/obsidian/copy-log';
import { ObsidianDeviceIndexing } from './adapters/obsidian/device-indexing';
import { ObsidianExcludedFiles } from './adapters/obsidian/excluded-files';
import { ObsidianFuzzyMatch } from './adapters/obsidian/fuzzy-match';
import { ObsidianIndexId } from './adapters/obsidian/index-id';
import { ObsidianLinkGraph } from './adapters/obsidian/link-graph';
import { ObsidianLinkText } from './adapters/obsidian/link-text';
import { ObsidianNoteNames } from './adapters/obsidian/note-names';
import { ObsidianNoteReader } from './adapters/obsidian/note-reader';
import { ObsidianVaultEvents } from './adapters/obsidian/vault-events';
import { ObsidianVaultNotes } from './adapters/obsidian/vault-notes';
import { RequestUrlFetcher } from './adapters/obsidian/request-url-fetcher';
import { ObsidianSettingsStorage } from './adapters/obsidian/settings-storage';
import { VaultLogSink } from './adapters/obsidian/vault-log-sink';
import { createLatentV1 } from './api/latent-v1';
import { registerApi, type ApiHost } from './api/registration';
import { ConsoleSink } from './core/diagnostics/console-sink';
import { Logger } from './core/diagnostics/logger';
import {
  DiagnosticsService,
  type ResolvedLogPath,
  type SinkHandlers,
} from './core/diagnostics/service';
import { diagnosticsSection, type DiagnosticsSettings } from './core/diagnostics/settings';
import { embeddingSection, type EmbeddingSettings } from './core/embedding/settings';
import { KeywordIndex } from './core/retrieval/keyword-index';
import { QueryEmbedder } from './core/retrieval/query-embedder';
import { resultCutoffSection, searchScopesSection, type ResultCutoffSettings, type SearchScopeSettings } from './core/retrieval/settings';
import type { CutoffLevel } from './core/retrieval/relevance';
import { SectionReader } from './core/retrieval/read-section';
import { FindNoteService } from './core/retrieval/find-note';
import { LinksService } from './core/retrieval/links';
import { RelatedService } from './core/retrieval/related';
import { SearchService } from './core/retrieval/search';
import { SearchScopes } from './core/retrieval/search-scopes';
import { SettleService } from './core/retrieval/settle';
import { IndexScope } from './core/index-scope/scope';
import { indexScopeSection, type IndexScopeSettings } from './core/index-scope/settings';
import type { LogSink } from './core/ports/log-sink';
import type { NoteReader } from './core/ports/note-reader';
import type { VaultNotes } from './core/ports/vault-notes';
import { DEFAULT_MODEL } from './core/embedding/catalog';
import { ModelDownloads } from './core/embedding/downloads';
import { SelfTest, type PlatformFacts } from './core/embedding/self-test';
import { settingsIssueMessage } from './core/settings/issue-message';
import { SettingsStore, type SectionList } from './core/settings/store';
import { IndexSync } from './core/vault-index/index-sync';
import { PersistentSectionStore, sortedNames } from './core/vault-index/persistent-store';
import { ALREADY_BUILDING_MESSAGE, DELETE_INDEX_CONFIRMATION, MODEL_MISSING_MESSAGE } from './core/vault-index/status-message';
import { MemorySectionStore } from './core/vault-index/store';
import { VaultIndex } from './core/vault-index/vault-index';
import type { DesktopLogging } from './adapters/desktop';
import { DownloadNotice } from './ui/embedding/download-notice';
import { pickFiles } from './ui/embedding/file-picker';
import { RelatedModal } from './ui/search/related-modal';
import { QueryView, VIEW_TYPE as SEARCH_VIEW_TYPE } from './ui/query-view/query-view';
import { SearchModal } from './ui/search/search-modal';
import { confirmInModal } from './ui/settings/confirm-modal';
import type { CopyLogOutcome, IndexActions, OpenFolderOutcome, SettingsContext } from './ui/settings/context';
import { diagnosticsGroup } from './ui/settings/diagnostics-group';
import { embeddingGroup } from './ui/settings/embedding-group';
import { indexScopeGroup } from './ui/settings/index-scope-group';
import { searchGroup } from './ui/settings/search-group';
import { searchScopesGroup } from './ui/settings/search-scopes-group';
import { LatentSettingTab } from './ui/settings/settings-tab';
import { vaultIndexGroup } from './ui/settings/vault-index-group';
import { BuildNotice } from './ui/vault-index/build-notice';

/** The embedding worker's source, defined by the build (build.js; ADR 0003). Only read when the worker starts. */
declare const __LATENT_EMBEDDING_WORKER__: string;

/** The settings sections of every capability; a capability adds one line here. */
interface Values {
  diagnostics: DiagnosticsSettings;
  embedding: EmbeddingSettings;
  indexScope: IndexScopeSettings;
  search: ResultCutoffSettings;
  searchScopes: SearchScopeSettings;
}
const sections: SectionList<Values> = {
  diagnostics: diagnosticsSection,
  embedding: embeddingSection,
  indexScope: indexScopeSection,
  search: resultCutoffSection,
  searchScopes: searchScopesSection,
};

/** The groups of the settings tab; a capability adds one line here. */
const groups = [embeddingGroup, indexScopeGroup, vaultIndexGroup, searchGroup, searchScopesGroup, diagnosticsGroup];

const LOG_FOLDER_NAME = 'logs';

const timers = {
  setTimeout: (callback: () => void, ms: number): unknown => window.setTimeout(callback, ms),
  clearTimeout: (handle: unknown): void => window.clearTimeout(handle as number),
};

/** The platform the self-test reports: ios, android, macos, windows or linux. */
function platformName(): string {
  if (Platform.isIosApp) return 'ios';
  if (Platform.isAndroidApp) return 'android';
  if (Platform.isMacOS) return 'macos';
  if (Platform.isWin) return 'windows';
  return 'linux';
}

/** Starts the embedding worker from its source text through a Blob URL (design D8). */
function createEmbeddingWorker(): WorkerLike {
  const url = URL.createObjectURL(new Blob([__LATENT_EMBEDDING_WORKER__], { type: 'text/javascript' }));
  const worker = new Worker(url);
  // The worker has read its script when it first answers; the URL is not needed after that.
  const revoke = (): void => URL.revokeObjectURL(url);
  worker.addEventListener('message', revoke, { once: true });
  worker.addEventListener('error', revoke, { once: true });
  return worker;
}

export default class LatentPlugin extends Plugin {
  private diagnostics: DiagnosticsService | null = null;
  private embedder: WorkerEmbedder | null = null;
  private downloads: ModelDownloads | null = null;
  private downloadNotice: DownloadNotice | null = null;
  private indexScope: IndexScope | null = null;
  private vaultIndex: VaultIndex | null = null;
  private indexSync: IndexSync | null = null;
  private buildNotice: BuildNotice | null = null;
  /** Search (retrieval); kept as a field so the manual checks can call it from the developer console. */
  private searchService: SearchService | null = null;
  /** The model as search and related use it. */
  private queryEmbedder: QueryEmbedder | null = null;
  /** Related notes and section reads (retrieval); fields for the manual checks, like `searchService`. */
  private relatedService: RelatedService | null = null;
  private sectionReader: SectionReader | null = null;
  /** A note's links (retrieval), from Obsidian's link graph; a field for the manual checks, too. */
  private linksService: LinksService | null = null;
  /** Find a note by a half-remembered name (retrieval), from Obsidian's file list and metadata cache; a field for the manual checks, too. */
  private findNoteService: FindNoteService | null = null;
  /** The API other plugins use (public-api); there while the plugin is loaded. */
  api?: ApiHost['api'];
  private unregisterApi: (() => void) | null = null;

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

    // 4. The embedding model's services (nothing starts and nothing is downloaded yet), then the settings tab.
    const { downloads, selfTest } = this.createEmbedding(logger, store);
    // One notice follows every download, whoever started it (the settings button or the self-test).
    this.downloadNotice = new DownloadNotice({ downloads, open: (message) => new Notice(message, 0), timers });
    // The one scope decision (index-scope); nothing is counted or read here beyond the settings.
    const vaultNotes = new ObsidianVaultNotes(this.app);
    const indexScope = this.createIndexScope(logger, store, vaultNotes);
    // The vault index (section-index, index-store) and its sync with the vault (index-sync); nothing
    // is read before the layout is ready.
    const noteReader = new ObsidianNoteReader({ app: this.app, register: (ref) => this.registerEvent(ref) });
    // The keyword index of search (retrieval), in memory only, fed by the vault index's runs (ADR 0008).
    const keywords = new KeywordIndex({
      log: logger.forSource('retrieval'),
      now: () => performance.now(),
      indexedProperties: () => indexScope.properties().indexed,
    });
    const { vaultIndex, sections: sectionStore } = this.createVaultIndex(logger, vaultNotes, noteReader, indexScope, downloads, keywords);
    // The user's named search scopes (retrieval): filters that narrow a search inside the index scope.
    const searchScopes = new SearchScopes({
      settings: {
        get: () => store.get('searchScopes'),
        save: (scopes) =>
          store.update('searchScopes', (settings) => {
            settings.searchScopes = scopes;
          }),
      },
      scope: indexScope,
      log: logger.forSource('retrieval'),
    });
    const searchService = this.createSearch(
      logger,
      { keywords, store: sectionStore, vaultIndex, scope: indexScope, scopes: searchScopes, vault: vaultNotes, reader: noteReader },
      downloads,
      () => store.get('search').resultCutoff,
    );
    const indexSync = this.createIndexSync(logger, vaultIndex, noteReader, indexScope);
    // One notice follows every build by hand, and the first run on its own into an empty index.
    this.buildNotice = new BuildNotice({ index: vaultIndex, open: (message) => new Notice(message, 0), timers });
    const context: SettingsContext = {
      isDesktop,
      notice: (message) => {
        new Notice(message);
      },
      confirm: (request, doc) => confirmInModal(this.app, request, doc),
      embeddingModel: downloads,
      embeddingSettings: {
        get: () => store.get('embedding'),
        set: (key, value) =>
          store.update('embedding', (settings) => {
            settings[key] = value;
          }),
      },
      indexScope: {
        get: () => store.get('indexScope'),
        setRules: (list, lines) =>
          store.update('indexScope', (settings) => {
            if (list === 'include') settings.includeRules = lines;
            else settings.excludeRules = lines;
          }),
        setProperties: (list, names) =>
          store.update('indexScope', (settings) => {
            if (list === 'indexed') settings.indexedProperties = names;
            else settings.returnableProperties = names;
          }),
        count: () => indexScope.count(),
        obsidianExcludedFilesAvailable: () => indexScope.obsidianExcludedFilesAvailable(),
        subscribe: (listener) => indexScope.subscribe(listener),
      },
      searchScopes: {
        get: () => store.get('searchScopes').searchScopes,
        issues: () => searchScopes.issues(),
        save: (scopes) => searchScopes.save(scopes),
      },
      index: this.indexActions(vaultIndex, indexSync),
      pickFiles: (doc) => pickFiles(doc, timers),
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

    // 5. The command that tests the embedding model; the first download happens on the user's action only.
    this.registerEmbeddingTest(selfTest);
    this.registerBuildIndex(vaultIndex);
    this.registerDeleteIndex(vaultIndex);
    this.registerPauseIndexing(indexSync);
    this.registerSearch(searchService);
    this.registerRelated();
    this.registerQueryView(logger);
    // The services exist: offer the API now, so other plugins can subscribe before the index starts.
    this.registerPublicApi(logger, { vaultIndex, keywords, scope: indexScope, scopes: searchScopes }, indexSync);
    // Once the layout is ready (before that, Obsidian reports every file as created): watch the
    // vault, load the saved index in the background and bring it up to date.
    this.app.workspace.onLayoutReady(() => {
      searchService.start();
      this.relatedService?.start();
      this.sectionReader?.start();
      this.linksService?.start();
      this.findNoteService?.start();
      void indexSync.start();
    });

    // 6. Settings problems: one notice at load, and one for a problem found later.
    if (store.issue) new Notice(settingsIssueMessage(store.issue));
    store.onIssue((issue) => {
      new Notice(settingsIssueMessage(issue));
    });
  }

  onunload(): void {
    // First, so no caller is served by services that are being disposed.
    this.unregisterApi?.();
    this.downloadNotice?.dispose();
    this.buildNotice?.dispose();
    this.indexSync?.dispose();
    this.vaultIndex?.dispose();
    this.indexScope?.dispose();
    this.downloads?.dispose();
    this.embedder?.dispose();
    // Obsidian does not wait for this: closing starts writing the pending lines.
    void this.diagnostics?.close();
  }

  /** The one index scope: the ports over Obsidian, the decision and the event; Obsidian's change event ends on unload. */
  private createIndexScope(logger: Logger, store: SettingsStore<Values>, vault: ObsidianVaultNotes): IndexScope {
    const log = logger.forSource('index-scope');
    const indexScope = new IndexScope({
      settings: {
        get: () => store.get('indexScope'),
        subscribe: (listener) => store.subscribe('indexScope', listener),
      },
      vault,
      excluded: new ObsidianExcludedFiles({ app: this.app, register: (ref) => this.registerEvent(ref), log }),
      log,
      now: () => performance.now(),
    });
    this.indexScope = indexScope;
    return indexScope;
  }

  /** The one vault index: kept on this device (ADR 0006), over the note reader, the scope and the embedding worker. */
  private createVaultIndex(
    logger: Logger,
    vault: ObsidianVaultNotes,
    reader: ObsidianNoteReader,
    scope: IndexScope,
    downloads: ModelDownloads,
    keywords: KeywordIndex,
  ): { vaultIndex: VaultIndex; sections: PersistentSectionStore } {
    const embedder = this.embedder;
    if (!embedder) throw new Error('The embedder is created first.');
    const log = logger.forSource('vault-index');
    const sha256 = new NobleSha256Factory();
    const now = (): number => performance.now();
    const date = (): Date => new Date();
    const store = new PersistentSectionStore({
      memory: new MemorySectionStore(DEFAULT_MODEL.id, DEFAULT_MODEL.dimensions),
      databases: new IdbIndexDatabases({ log, storage: navigator.storage }),
      ids: new ObsidianIndexId(this.app),
      sha256,
      entry: DEFAULT_MODEL,
      properties: () => sortedNames(scope.properties().indexed),
      now,
      date,
      log,
    });
    const vaultIndex = new VaultIndex({
      reader,
      vault,
      scope,
      model: {
        isReady: async () => {
          await downloads.refresh();
          return downloads.state().kind === 'ready';
        },
        subscribe: (listener) => downloads.subscribe((state) => listener(state.kind === 'ready')),
      },
      entry: DEFAULT_MODEL,
      embedder,
      store,
      keywords,
      sha256,
      timers,
      now,
      date,
      log,
    });
    this.vaultIndex = vaultIndex;
    return { vaultIndex, sections: store };
  }

  /**
   * The retrieval services, over both indexes and the embedding worker; they start when the layout is
   * ready. Returns the search service; related and section reads are kept as fields.
   */
  private createSearch(
    logger: Logger,
    index: Pick<ConstructorParameters<typeof SearchService>[0], 'vaultIndex' | 'scope' | 'scopes'> & {
      readonly vault: VaultNotes;
      readonly reader: NoteReader;
      readonly keywords: KeywordIndex;
      readonly store: PersistentSectionStore;
    },
    downloads: ModelDownloads,
    /** "Result cutoff" as it is now. */
    cutoff: () => CutoffLevel,
  ): SearchService {
    const embedder = this.embedder;
    if (!embedder) throw new Error('The embedder is created first.');
    const queryEmbedder = new QueryEmbedder({
      embedder,
      entry: DEFAULT_MODEL,
      modelMissing: () => index.vaultIndex.status().modelMissing,
    });
    this.queryEmbedder = queryEmbedder;
    const shared = {
      ...index,
      queryEmbedder,
      cutoff,
      // Of the model in use: a new model brings its own (ADR 0013).
      relevance: () => DEFAULT_MODEL.relevance,
      now: (): number => performance.now(),
      log: logger.forSource('retrieval'),
    };
    const searchService = new SearchService(shared);
    this.searchService = searchService;
    this.relatedService = new RelatedService(shared);
    this.sectionReader = new SectionReader(shared);
    this.linksService = new LinksService({ ...shared, graph: new ObsidianLinkGraph(this.app) });
    this.findNoteService = new FindNoteService({
      scope: shared.scope,
      names: new ObsidianNoteNames(this.app),
      matcher: new ObsidianFuzzyMatch(),
      now: shared.now,
      log: shared.log,
    });
    // A model that failed to load is tried again once it was downloaded, imported or removed.
    let ready = downloads.state().kind === 'ready';
    // The download service drops its listeners when it is disposed on unload.
    downloads.subscribe((state) => {
      if ((state.kind === 'ready') === ready) return;
      ready = !ready;
      queryEmbedder.modelChanged();
    });
    return searchService;
  }

  /** `api.v1` (public-api) over the retrieval services; it answers `starting` until they start. */
  private registerPublicApi(
    logger: Logger,
    index: Pick<Parameters<typeof createLatentV1>[0], 'keywords' | 'scope' | 'scopes'> & { vaultIndex: VaultIndex },
    indexSync: IndexSync,
  ): void {
    const { searchService, relatedService, sectionReader, linksService, findNoteService } = this;
    if (!searchService || !relatedService || !sectionReader || !linksService || !findNoteService) throw new Error('The retrieval services are created first.');
    const log = logger.forSource('public-api');
    // Settle (index-settle) waits on the vault index and moves notes forward in the sync; it is disposed with the API.
    const settle = new SettleService({ scope: index.scope, index: index.vaultIndex, sync: indexSync, timers });
    const created = createLatentV1({
      ...index,
      settle,
      search: searchService,
      related: relatedService,
      sections: sectionReader,
      links: linksService,
      findNote: findNoteService,
      linkText: new ObsidianLinkText(this.app),
      timers,
      now: () => performance.now(),
      log,
    });
    const handle = {
      v1: created.v1,
      dispose: () => {
        created.dispose();
        settle.dispose();
      },
    };
    this.unregisterApi = registerApi(this, handle, this.app.workspace, log);
  }

  /** The command "Search notes" (retrieval), on desktop and on mobile. */
  private registerSearch(searchService: SearchService): void {
    this.addCommand({
      id: 'search-notes',
      name: 'Search notes',
      callback: () => {
        new SearchModal(this.app, { service: searchService, timers }).open();
      },
    });
  }

  /**
   * The search panel (query-view): the view in the right sidebar (the right drawer on a phone), its ribbon
   * icon and the command. It gets `api.v1` as other plugins do, through a getter, so it runs nothing once the
   * API is gone; the plugin keeps no reference to the view and leaves its leaves where they are on unload.
   */
  private registerQueryView(logger: Logger): void {
    const deps = { api: () => this.api?.v1 ?? null, timers, log: logger.forSource('query-view') };
    this.registerView(SEARCH_VIEW_TYPE, (leaf) => new QueryView(leaf, deps));
    const activate = async (): Promise<void> => {
      await this.app.workspace.ensureSideLeaf(SEARCH_VIEW_TYPE, 'right', { active: true, reveal: true });
    };
    this.addRibbonIcon('scan-search', 'Open Latent search', () => {
      void activate();
    });
    this.addCommand({
      id: 'open-search-view',
      name: 'Open search view',
      callback: () => {
        void activate();
      },
    });
  }

  /** The command "Show related notes" (retrieval), offered while a Markdown note is the active file. */
  private registerRelated(): void {
    this.addCommand({
      id: 'show-related-notes',
      name: 'Show related notes',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const service = this.relatedService;
        if (file?.extension !== 'md' || !service) return false;
        if (!checking) new RelatedModal(this.app, { service, path: file.path }).open();
        return true;
      },
    });
  }

  /** The index's sync with the vault, per device (index-sync, ADR 0007); starts when the layout is ready. */
  private createIndexSync(logger: Logger, vaultIndex: VaultIndex, reader: ObsidianNoteReader, scope: IndexScope): IndexSync {
    const indexSync = new IndexSync({
      vaultIndex,
      events: new ObsidianVaultEvents({ app: this.app, register: (ref) => this.registerEvent(ref) }),
      reader,
      scope,
      device: new ObsidianDeviceIndexing(this.app),
      mobileApp: Platform.isMobileApp,
      timers,
      now: () => performance.now(),
      log: logger.forSource('vault-index'),
    });
    this.indexSync = indexSync;
    return indexSync;
  }

  /** What the "Index" group does, on the index and on its sync. */
  private indexActions(vaultIndex: VaultIndex, indexSync: IndexSync): IndexActions {
    return {
      status: () => vaultIndex.status(),
      subscribe: (listener) => vaultIndex.subscribe(listener),
      build: () => vaultIndex.build(),
      cancel: () => vaultIndex.cancel(),
      deleteIndex: () => vaultIndex.deleteIndex(),
      refreshNotIndexed: () => vaultIndex.refreshNotIndexed(),
      deviceIndexing: () => indexSync.deviceIndexing(),
      setDeviceIndexing: (on) => indexSync.setDeviceIndexing(on),
      pause: () => indexSync.pause(),
      resume: () => indexSync.resume(),
    };
  }

  /** The commands "Pause indexing" and "Resume indexing" (vault-index), each offered only when it applies. */
  private registerPauseIndexing(indexSync: IndexSync): void {
    const command = (id: string, name: string, applies: () => boolean, act: () => void): void => {
      this.addCommand({
        id,
        name,
        checkCallback: (checking) => {
          const available = applies();
          if (available && !checking) act();
          return available;
        },
      });
    };
    command(
      'pause-indexing',
      'Pause indexing',
      () => indexSync.deviceIndexing() && !indexSync.isPaused(),
      () => indexSync.pause(),
    );
    command('resume-indexing', 'Resume indexing', () => indexSync.isPaused(), () => indexSync.resume());
  }

  /** The command "Build the index" (vault-index), on desktop and on mobile. */
  private registerBuildIndex(vaultIndex: VaultIndex): void {
    this.addCommand({
      id: 'build-index',
      name: 'Build the index',
      callback: () => {
        // A run on its own is joined or waited for.
        if (vaultIndex.isHandBuild()) {
          new Notice(ALREADY_BUILDING_MESSAGE);
          return;
        }
        void vaultIndex.build().then((result) => {
          if (result.outcome === 'refused') new Notice(MODEL_MISSING_MESSAGE);
        });
      },
    });
  }

  /** The command "Delete the index on this device" (vault-index), with the same dialog as the settings button. */
  private registerDeleteIndex(vaultIndex: VaultIndex): void {
    this.addCommand({
      id: 'delete-index',
      name: 'Delete the index on this device',
      callback: () => {
        void confirmInModal(this.app, DELETE_INDEX_CONFIRMATION).then((confirmed) => {
          if (confirmed) void vaultIndex.deleteIndex();
        });
      },
    });
  }

  /** The embedding worker host, the one download service and the self-test (embedding-model); nothing runs until asked. */
  private createEmbedding(logger: Logger, store: SettingsStore<Values>): { downloads: ModelDownloads; selfTest: SelfTest } {
    const log = logger.forSource('embedding-model');
    const embedder = new WorkerEmbedder({
      createWorker: createEmbeddingWorker,
      model: DEFAULT_MODEL,
      timers,
      log,
    });
    this.embedder = embedder;
    const now = (): number => performance.now();
    const downloads = new ModelDownloads({
      entry: DEFAULT_MODEL,
      ports: {
        fetcher: new RequestUrlFetcher(),
        store: new IdbModelStore({ log, storage: navigator.storage }),
        sha256: new NobleSha256Factory(),
        timers,
        now,
        lock: new WebDownloadLock(navigator.locks, log),
        random: () => Math.random(),
      },
      log,
      endpoints: () => store.get('embedding'),
    });
    this.downloads = downloads;
    const selfTest = new SelfTest({
      entry: DEFAULT_MODEL,
      downloads,
      now,
      embedder,
      log,
      notice: (message) => {
        new Notice(message);
      },
      facts: (): PlatformFacts => {
        const memory = (performance as { memory?: { usedJSHeapSize?: number } }).memory;
        return {
          platform: platformName(),
          hardwareConcurrency: navigator.hardwareConcurrency,
          ...(Platform.isDesktopApp && memory?.usedJSHeapSize !== undefined ? { usedJSHeapSize: memory.usedJSHeapSize } : {}),
        };
      },
    });
    return { downloads, selfTest };
  }

  /** The command "Test the embedding model" (embedding-model), on desktop and on mobile. */
  private registerEmbeddingTest(selfTest: SelfTest): void {
    this.addCommand({
      id: 'test-embedding-model',
      name: 'Test the embedding model',
      callback: () => {
        void selfTest.run();
      },
    });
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
