// Latent's own backend for the conformance suite (api-conformance design D6): the real vault index,
// index scope, keyword index, search, related and section services over fake ports, fake-indexeddb
// and the concept embedder, with the real link adapter and the real link-graph adapter over the fixture's links, behind `createLatentV1`. `logs` collects the
// log entries of every backend made: `api` and `retrieval` apart from the `other` parts.
const { IDBFactory } = require('fake-indexeddb');
const { loadSource } = require('./load-source.cjs');
const { searchSetup } = require('./search-setup.cjs');
const { recordingLog } = require('./recording-log.cjs');
const { fakeTimers } = require('./fake-timers.cjs');
const { noteContent } = require('./note-cache.cjs');
const obsidianStub = require('./obsidian-stub.cjs');

const { RelatedService } = loadSource('core/retrieval/related.ts');
const { SectionReader } = loadSource('core/retrieval/read-section.ts');
const { SettleService } = loadSource('core/retrieval/settle.ts');
const { LinksService } = loadSource('core/retrieval/links.ts');
const { FindNoteService } = loadSource('core/retrieval/find-note.ts');
const { ObsidianNoteNames } = loadSource('adapters/obsidian/note-names.ts', { obsidian: obsidianStub });
const { ObsidianFuzzyMatch } = loadSource('adapters/obsidian/fuzzy-match.ts', { obsidian: obsidianStub });
const { ObsidianLinkGraph } = loadSource('adapters/obsidian/link-graph.ts', { obsidian: obsidianStub });
const { createLatentV1 } = loadSource('api/latent-v1.ts');
const { ObsidianLinkText } = loadSource('adapters/obsidian/link-text.ts', { obsidian: obsidianStub });

const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');

/** The parts of Obsidian the link and note-names adapters ask, from the notes as they are now. */
function fakeApp(files) {
  return {
    vault: {
      getAbstractFileByPath: (path) => (path in files ? new obsidianStub.TFile(path) : null),
      getMarkdownFiles: () => Object.keys(files).filter((path) => path.endsWith('.md')).map((path) => ({ path, basename: nameOf(path), extension: 'md' })),
    },
    metadataCache: {
      fileToLinktext(file) {
        const same = Object.keys(files).filter((path) => nameOf(path) === nameOf(file.path));
        return same.length === 1 || !file.path.includes('/') ? nameOf(file.path) : file.path.replace(/\.md$/, '');
      },
      getFileCache: (file) => ({
        frontmatter: noteContent(file.path, files[file.path]).frontmatter,
        headings: noteContent(file.path, files[file.path]).headings.map(({ text }) => ({ heading: text })),
      }),
    },
  };
}

function builtInBackend({ semantic, logs }) {
  return async (fixture) => {
    globalThis.indexedDB = new IDBFactory();
    const files = { ...fixture.notes };
    const run = await searchSetup({
      files,
      excludeRules: `folder: ${fixture.excludedFolder}`,
      returnableProperties: [...fixture.returnableProperties],
      // The fixture's scopes, as the settings hold them: each filter as JSON text.
      scopes: fixture.scopes,
      ready: semantic,
      build: semantic,
    });
    if (!semantic) {
      // As on a device without the model: the build finds it missing, and the notes are read for keywords.
      await run.index.build();
      await run.index.reconcile('load', false);
    }
    const relatedLog = recordingLog();
    const sectionLog = recordingLog();
    const apiLog = recordingLog();
    const linksLog = recordingLog();
    const findLog = recordingLog();
    const related = new RelatedService({ ...run.deps, log: relatedLog.log });
    related.start();
    const sections = new SectionReader({
      scope: run.scope,
      reader: run.reader,
      keywords: run.keywords,
      now: run.deps.now,
      log: sectionLog.log,
    });
    sections.start();
    // Links are fixed per backend: Obsidian's two maps, as the fixture holds them.
    const links = new LinksService({
      ...run.deps,
      graph: new ObsidianLinkGraph({ metadataCache: { resolvedLinks: fixture.links.resolved, unresolvedLinks: fixture.links.unresolved } }),
      log: linksLog.log,
    });
    links.start();
    // Names from the real adapters over the notes as they are now; the matcher is the stub's `prepareFuzzySearch`.
    const app = fakeApp(files);
    const findNote = new FindNoteService({
      scope: run.scope,
      names: new ObsidianNoteNames(app),
      matcher: new ObsidianFuzzyMatch(),
      now: run.deps.now,
      log: findLog.log,
    });
    findNote.start();
    // Narrow on purpose (index-settle design Q5): `setNote` indexes at once, so there is nothing to hurry, and no
    // fake timers or IndexSync can hang the suite. The real waiting is proven in tests/retrieval-settle.test.cjs.
    const settle = new SettleService({
      scope: run.scope,
      index: run.index,
      sync: { hurry() {}, isPaused: () => false, embeds: () => semantic },
      timers: fakeTimers(),
    });
    const handle = createLatentV1({
      search: run.service,
      settle,
      related,
      sections,
      links,
      findNote,
      vaultIndex: run.index,
      keywords: run.keywords,
      scope: run.scope,
      scopes: run.searchScopes,
      linkText: new ObsidianLinkText(app),
      timers: fakeTimers(),
      now: run.deps.now,
      log: apiLog.log,
    });
    logs.api.push(apiLog.entries);
    logs.retrieval.push(run.searchLog, run.keywordEntries, relatedLog.entries, sectionLog.entries, linksLog.entries, findLog.entries, run.scopeLogEntries);
    logs.other.push(run.entries, run.scopeEntries, run.device.log.entries);

    let changes = 0;
    return {
      v1: handle.v1,
      control: {
        async setNote(path, markdown) {
          const others = run.vault.notes.filter((note) => note.path !== path);
          if (markdown === null) {
            delete files[path];
            run.vault.notes = others;
            await run.index.applyChanges({ paths: [path], renames: new Map() });
            return;
          }
          files[path] = markdown;
          run.vault.notes = [...others, { path, ...noteContent(path, markdown) }];
          run.reader.stamps.set(path, { mtime: 2000 + ++changes, size: markdown.length });
          await run.index.sync([path], undefined, semantic);
        },
        unload() {
          handle.dispose();
          settle.dispose();
        },
      },
      dispose() {
        handle.dispose();
        settle.dispose();
        run.index.dispose();
      },
    };
  };
}

module.exports = { builtInBackend };
