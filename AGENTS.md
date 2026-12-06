# AGENTS.md

Guidance for AI coding agents (Claude Code, GitHub Copilot, Codex, …) working in this repository. Keep this file short: it is loaded on every task. Architecture details live in `docs/architecture.md`.

## Project

**Latent** (plugin id `latent`): an Obsidian plugin that keeps a semantic index of the vault and offers it to other plugins through a stable, versioned API (`api.v1`, npm types package `obsidian-latent`), to agents outside Obsidian through an MCP endpoint (desktop), and to the user through a simple query view. Desktop (Windows, macOS, Linux) and mobile (iOS, Android). Its first consumer is the Copilot Agents plugin.

Status: the `scaffold` and `settings-and-logging` changes have landed: the build, lint rules, tests and CI setup, the settings store and tab, and the diagnostic log (desktop file, mobile file, developer console). The `embedding-runtime` change adds the embedding model: pinned files, download and cache, the embedding worker and the command "Latent: Test the embedding model" (go/no-go on desktop and phone); the `embedding-threads` change makes the worker use up to four WebAssembly threads where the device allows (one thread, with the reason, elsewhere). No index code yet.

## Where things are

| Document | Answers |
|---|---|
| `docs/architecture.md` | How the code is built today; parts not built yet are marked as target |
| `docs/ci-and-releases.md` | What CI checks, what the workflows expect from the repo, how a release is cut |
| `docs/adr/` | Why: decisions that span capabilities or constrain future changes |
| `openspec/specs/` | What the plugin does, one spec per capability |
| `openspec/config.yaml` | Capability names and rules for OpenSpec artifacts |

The product spec (goals, capabilities, build order) and the known-gaps register live outside this repo, in the maintainer's planning folder, and are updated there after each merge. A change does not edit them: it lists the known gaps it fixes, partly fixes or finds in its proposal and `tasks.md`.

## Commands

```bash
npm install              # Install dependencies
npm test                 # node --test tests/ (also runs in CI)
npm run lint             # ESLint: layer rules (errors) + eslint-plugin-obsidianmd recommended rules (runs in CI)
npm run typecheck        # tsc --noEmit for the plugin and for packages/obsidian-latent (runs in CI)
npm run build            # Build + copy to the local dev vault (needs copy-to-obsidian.sh)
npm run build:release    # Production build only (used by CI)
npm run test:model       # Opt-in: transformers.js on the real model files in .models/ (downloads ~125 MB once; not in CI)
npm run dev              # Watch mode with auto-copy to the vault
```

`npm run api:check` (API report of the `obsidian-latent` types package, fails on unplanned API changes) does not exist yet; the `public-api-v1` change adds it, and CI runs it only if it exists.

Local setup: copy `copy-to-obsidian.sh.sample` to `copy-to-obsidian.sh` (git-ignored) and set the vault path. Use a dedicated dev vault, never a personal one.

## Pitfalls

- **The public API is a contract.** `api.v1` and the `obsidian-latent` types package only grow within a major version: add calls, optional options, optional result fields, `supports()` features, values of open enums. Never rename, remove, retype or change a meaning or default. A breaking change ships as `api.v2` next to `v1`. The API report (`api:check`) must show every change, and the conformance suite runs against every backend.
- **No internals across the API.** Results carry paths, headings, line ranges, snippets, scores and requested metadata; never chunk ids, vectors, storage keys or model details. Errors carry a stable `code`; check them with `isLatentError()`, never `instanceof` (each plugin bundles its own copy of the helpers).
- **Privacy boundary.** Content excluded by the user's rules is never read, embedded, stored, returned, or served by the API, the MCP endpoint or the query view. Exclusion wins over inclusion. Content reaches language models through consumers, so treat every exposed field as sent to a model.
- **Desktop vs mobile.** Node and Electron APIs (`http`, `fs`, `crypto`, `electron`) are desktop only: load them only in `src/adapters/desktop/` behind `Platform.isDesktopApp` (the Electron app; `Platform.isDesktop` is the UI mode, not the runtime), never at module top level of shared code. `main.ts` reaches the folder only through `await import('./adapters/desktop')`, and the folder does not import `obsidian` ([ADR 0002](docs/adr/0002-settings-and-logging-follow-copilot-agents.md)). The MCP endpoint and the desktop log file are desktop only; mobile logs to a file in the plugin folder.
- **Model download** ([ADR 0003](docs/adr/0003-model-files-come-only-through-requesturl.md)). Every model and runtime file comes through Obsidian's `requestUrl` (`src/adapters/obsidian/request-url-fetcher.ts`, OS proxy and certificate store), on the main thread, never Node `http`/`https`, never `fetch`, never from the worker. `src/core/embedding/catalog.ts` pins each file's size, SHA-256 and addresses (`urls`, tried in order, one per file for now: Hugging Face at commit `536a9f2…`, whose large files redirect to `us.aws.cdn.hf.co`, and jsDelivr at the exact ONNX Runtime version for the `.wasm`; the list is kept for `model-download`'s mirror URL setting). Latent hosts no copy of its own. `ensureModelFiles` downloads in 8 MiB ranges, hashes incrementally and commits only a verified file; a mismatch discards it. Complete files live in IndexedDB (`latent-model-cache`, keyed by checksum, outside the vault); a copied offline model folder is `model-download`'s import. **To add a model or update the runtime:** a new `ModelEntry` pinned to a new commit, or a new `RUNTIME_WASM` (URL, size, SHA-256) after a transformers.js or ONNX Runtime update; `tests/embedding-catalog.test.cjs` fails until `RUNTIME_WASM` equals the installed `onnxruntime-web`'s `.wasm`, and `npm run test:model` re-checks pooling, the token cut and the smoke test on the real files.
- **Embeddings run in a worker** so indexing never blocks the editor. The worker (`src/adapters/embedding/worker/`, a second esbuild entry built first and put into `main.js` as the string `__LATENT_EMBEDDING_WORKER__`) is the only place `@huggingface/transformers` and `onnxruntime-web` are imported (lint; `tests/bundle.test.cjs` checks 4 and 5); `src/adapters/embedding/` imports no `obsidian`. The worker never fetches: `allowRemoteModels` off, browser and file caches off, files answered from IndexedDB through `env.customCache`, `env.fetch` and the global `fetch` refused and logged (the global one lets through exactly one address: the Blob URL of the worker's own thread glue, logged at debug; every other address, other `blob:` URLs included, is refused), the `.wasm` passed as `wasmBinary` (ONNX Runtime aliased from its WebGPU to its WebAssembly-only build in `build.js`), on up to 4 threads where `SharedArrayBuffer` and a threads probe allow it (`chooseThreads` in core: half the logical cores, 1 to 4), else one thread with the reason logged and shown in the self-test. Obsidian desktop starts workers with Node integration (`process`, `require` exist there), so `build.js` wraps the worker bundle in a function that shadows the Node globals (`WORKER_HIDDEN_GLOBALS`); without it transformers.js takes its Node path and refuses the `wasm` device (bundle test check 4). ONNX Runtime's thread workers (`em-pthread`, started from the glue's own Blob URL) cannot be wrapped: the glue is an ES module that reads `globalThis`, so `build.js` embeds `ort-wasm-simd-threaded.mjs` as `__LATENT_ORT_THREAD_GLUE__` with `globalThis.process?.versions?.node` replaced by `false` (`patchThreadGlue`, the same patch transformers.js applies for Deno; the build fails unless exactly two occurrences were replaced). **After every transformers.js or onnxruntime-web update** re-check `patchThreadGlue`'s count, bundle checks 4b (glue) and 6 (allowlist of `http(s)` addresses), `npm run test:model` including `tests-model/threads.test.cjs` (1 thread and 4 threads give the same vectors), and the thread line (`Embedding threads`, `count` 4 on a desktop, no `worker_threads` error) of the self-test in the dev Obsidian. A failed threaded load is retried once in a fresh worker with one thread (ONNX Runtime allows no second initialization in a worker). The token cap is set through `setTokenCap` (transformers.js 4.3.2's `model_max_length` is a read-only getter over a private field): re-check it after every transformers.js update with `npm run test:model`. The worker is created lazily on the first request and stopped on unload; `npm ci` also installs `onnxruntime-node` (about 290 MB) and `sharp`, which never reach a bundle.
- **TypeScript stays below 6.1** (`~6.0`): typescript-eslint 8 supports `<6.1.0`, and TypeScript 7 has no JavaScript API yet. Dependabot ignores `>=6.1.0`; drop that rule when typescript-eslint supports the next line.
- **`eslint-plugin-obsidianmd` on ESLint 10:** three plugins it bundles do not declare ESLint 10 yet. `npm install` prints `ERESOLVE overriding peer dependency` warnings and `npm ls` exits non-zero; linting works. Do not add `legacy-peer-deps` to hide it. If `npm ci` itself ever fails on a peer conflict, stop and decide (ESLint 9.39 is the fallback).
- **Typed lint needs a tsconfig:** a `.ts` file that is in no `tsconfig.json` fails with "was not found by the project service". Node scripts (`build.js`, `tests/**/*.cjs`, `eslint-rules/`, `.github/scripts/`) are linted without type information. A new `src/` folder needs a lint block in `eslint.config.mjs`, a fixture under `tests/fixtures/architecture/` and its lines in `tests/architecture-rules.test.cjs` ([ADR 0001](docs/adr/0001-layers-and-node-only-in-the-desktop-adapter.md)).
- **Mobile guards:** esbuild's `platform: 'browser'` is not one. Lint, `tsconfig.json`'s `types: []` and `tests/bundle.test.cjs` are; do not add `@types/node` to `types` for plugin code. The desktop files start with `/// <reference types="node" />`, which puts Node's types in the whole type program, so `no-restricted-globals` (`process`, `Buffer`, `global`, `__dirname`, `__filename`, `setImmediate`) is the guard for Node globals everywhere else in `src/`. The bundle test's one exception is `src/adapters/desktop/` (and packages reached only from it): static reach from `main.ts` must find no Node built-in, every edge into that folder is a dynamic import from `main.ts`, and the bundle must load where only `obsidian` can be required.
- **Logging:** log through `logger.forSource('<capability>')` (the source is the capability name), never `console.*` in `src/` (the console sink is the one exception). To add a log source: get the `Log` from the logger where it is wired in `main.ts`, log where errors are translated, pass errors and objects as details (not text in the message), and test each log point with the recording log fake (`tests/helpers/recording-log.cjs`: source, level, text, redaction). Redaction in core replaces credentials and the value under the keys `content`, `text`, `body`, `snippet`, `excerpt`, `markdown`, `chunk`, `passage` and `query` (any depth, any case) with its length; the guard sees only details, so never put note content, snippets, query text or the MCP token into a message string (register the token with `logger.addSecret`). Keep `rotating-file-stream` on 3.2.x in classical mode (`rotate`); its `maxFiles` mode with an absolute path writes under the working directory, and 4.x needs Node 22.
- **Settings:** a capability that owns settings adds a `SettingsSection` in `src/core/<capability>/settings.ts` (`keys`, `read` with a per-field fallback that names the fields that fell back, `write`; sections never share a key) and one line in `main.ts`'s `sections`; it adds a group module `src/ui/settings/<capability>-group.ts` (`info` with `order`, and `definitions(context)`) and one line in `main.ts`'s `groups`. Controls use the stored key as `key`; rows for one platform use `visible`. One call-to-action button per group at most; deleting or discarding uses the warning style and a confirmation dialog; every other button keeps the default style. Test the section on its own and the group with a fake context (`tests/diagnostics-group.test.cjs` is the model).
- **Settings versions:** renaming, moving or removing a stored setting needs a migration step in `src/core/settings/migrations.ts` (append to `MIGRATIONS`, raise `SETTINGS_VERSION`) and a test (`tests/settings-migrations.test.cjs`). A new setting with a default needs neither.

## Manual checks in Obsidian

Agents run manual checks themselves in a dedicated dev vault (never a personal vault): `/Users/chrigu/Projects/data-engineering-wiki-latent`, the one `copy-to-obsidian.sh` copies into. Latent has no dev-instance script of its own yet; it uses the one of Copilot Agents (`../obsidian-github-copilot-integration/docs/ui-checks.md` for setup and risks) with `DEV_OBSIDIAN_VAULT` pointing at the dev vault:

1. `npm run build` here (copies into `<vault>/.obsidian/plugins/latent/`).
2. `DEV_OBSIDIAN_VAULT=<dev vault> npm --prefix ~/Projects/obsidian-github-copilot-integration run dev:obsidian -- start` (if a dev instance already runs with another vault, stop and ask; if the vault is open in the normal Obsidian, ask the human to close it).
3. Click, look and screenshot with the `obsidian-ui` tools from `.mcp.json` (screenshots to `.ui-checks/`, git-ignored); reload with `... run dev:obsidian -- reload`; `browser_console_messages` for errors.
4. `... run dev:obsidian -- stop` when done.

Mobile checks are marked "(human, mobile)". Record what was checked and how in the change's `tasks.md`.

## Workflow (OpenSpec)

- Plan and build changes with OpenSpec; use the skills (`openspec-propose`, `openspec-apply-change`, `openspec-verify-change`, `openspec-archive-change`, `openspec-explore`) rather than editing specs ad hoc.
- Specs live in `openspec/specs/<capability>/spec.md`, named exactly as in `openspec/config.yaml`.
- Keep changes small enough for one agent session (about 10 to 15 tasks); split further if a change still looks too big.
- Before archiving a change, run the verify workflow (`openspec-verify-change`), and again after every fix. Archive only when it reports no critical issues and every warning is fixed or accepted by the human.
- A decision in a change's `design.md` that affects more than one capability or constrains future changes becomes an ADR in `docs/adr/` with status Proposed. Only the maintainer accepts ADRs.
- Place code per `docs/architecture.md`. When a change alters structure, update it in the same change.
- Branches are named `<type>/<change-name>` (for example `feat/hybrid-search`).

## Releases

BRAT pre-releases first (`x.y.z-beta.N`), community plugin list later. The plugin version and the API version are independent: the plugin can go to 2.x while the API stays v1. Do not bump versions inside OpenSpec changes. `main` only ever carries a stable version; a BRAT pre-release is cut by hand with the Release workflow and its version lives only in the released `manifest.json` (`docs/ci-and-releases.md`). CI (`CI / result`) must be green before a merge; it runs the tests on Windows, macOS and Linux, so keep tests free of OS-specific paths and line endings.
