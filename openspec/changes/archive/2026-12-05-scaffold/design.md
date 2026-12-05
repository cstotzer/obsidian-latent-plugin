# Design: scaffold

## Context

The repo holds planning files, the CI and release workflows, Dependabot and the version check script (`.github/scripts/check-versions.mjs`), but no code and no `package.json`. CI's `check` and `test` jobs switch on as soon as `package.json` exists; `docs/ci-and-releases.md` ("What the scaffold must provide") lists what they then need. `docs/architecture.md` describes the target layers and libraries. Copilot Agents (`../obsidian-github-copilot-integration`) is the model to copy from: its `build.js` (esbuild part), `eslint.config.mjs` with `eslint-rules/folder-boundaries.mjs`, `tests/helpers/load-source.cjs` and its architecture and externals tests. Its SDK patches and desktop-only assumptions do not apply: Latent must load on mobile. See proposal.md for why.

## Goals / Non-Goals

**Goals:**

- `npm ci`, `npm run lint`, `npm run typecheck`, `npm test` and `npm run build:release` pass on Windows, macOS and Linux, and `dist/main.js` loads in Obsidian on desktop and mobile.
- The layer rules and the "Node only in `src/adapters/desktop/`" rule are enforced by lint and proven by tests before any feature code exists.
- A local loop: build, copy into the dev vault, check in a dev Obsidian instance.

**Non-Goals:**

- Any behaviour beyond loading and unloading. No settings, no view, no command, no log output.
- A Web Worker entry point (L2), the desktop adapter's lazy load (L11), the API report (L9).

## Decisions

### Decision 0 (Accepted). What Christoph accepted

Christoph, 2026-12-05, scaffold BRIEF thread ("all as recommended, except use `/Users/chrigu/Projects/data-engineering-wiki-latent` as vault"):

1. **Planning location:** the maintainer's planning folder `latent/`, the same change runbook as Copilot Agents, base `main`, squash merge. Context only; nothing to build.
2. **npm workspaces:** the plugin at the repo root, `packages/obsidian-latent` as a skeleton: `package.json` (`name` `obsidian-latent`, `"private": true` until L12), its own `tsconfig.json`, `src/index.ts` with no exports, and a lint block so it imports nothing from `src/`. One committed `package-lock.json` covers both.
3. **License MIT** for the plugin and the types package: `LICENSE`, `license` fields, a README line.
4. **TypeScript `~6.0`.** typescript-eslint 8.74 declares `typescript >=4.8.4 <6.1.0`; TypeScript 7 (7.0.2 today) has no JavaScript API yet, so typescript-eslint cannot use it. Dependabot ignores `typescript` `>=6.1.0`, with a comment saying why and when to drop the rule (when typescript-eslint supports the newer line).
5. **`eslint-plugin-obsidianmd`**, its recommended config next to the architecture rules (how: Decision 6).
6. **Dev vault** `/Users/chrigu/Projects/data-engineering-wiki-latent`: `copy-to-obsidian.sh.sample` with a placeholder path, a local ignored `copy-to-obsidian.sh` that copies to `<vault>/.obsidian/plugins/latent`; `npm run build` builds and copies, `npm run dev` watches and copies. The "plugin loads" check uses Copilot Agents' dev instance with `DEV_OBSIDIAN_VAULT` set to this vault. A shared `.mcp.json` (Decision 5).
7. **Versions and mobile check:** `manifest.json` `id` `latent`, `name` `Latent`, `isDesktopOnly: false`, `version` `0.0.1`, `minAppVersion` the current public Obsidian release (Decision 8); `package.json` `0.0.1`; `versions.json` maps it. Mobile load check "(human, mobile), after the merge": the maintainer cuts the test pre-release `0.0.2-beta.1` with the Release workflow and installs it with BRAT on a phone, which also tries the release workflow once.

### Decision 1 (Accepted, Q1). Test harness: copy Copilot Agents' `load-source.cjs`

Accepted by Christoph on 2026-12-05 (gate P: "go as recommended").

`tests/helpers/load-source.cjs` transpiles a `src/` file with TypeScript's `transpileModule` to CommonJS, resolves relative imports to `src/` (`<path>.ts`, then `<path>/index.ts`) and takes every module named in `mocks` from the mocks. Tests are `.cjs` files under `tests/`, run by `node --test tests/`. Paths are built with `node:path` and compared after `path.relative`, so the tests run the same on Windows.

Alternatives: Node's built-in type stripping needs `.ts` extensions in every import and module mocks behind `--experimental-test-module-mocks`; vitest or jest add a second runner and their own transform for what one helper does. The harness is the same as Copilot Agents', so code and habits carry over.

### Decision 2 (Accepted, Q2). esbuild settings

Accepted by Christoph on 2026-12-05 (gate P: "go as recommended").

One entry, `src/main.ts`, to `dist/main.js`:

| Option | Value | Why |
|---|---|---|
| `format` | `cjs` | Obsidian loads `main.js` as CommonJS on every platform |
| `platform` | `browser` | The bundle runs in Electron's renderer and the mobile web views; this sets the target environment. It is not a mobile guard: every Node built-in is in `external`, so esbuild never rejects one. The guards are lint, `tsconfig`'s `types: []` and the bundle test (Decision 7) |
| `target` | `es2018` | What Obsidian's sample plugin uses; safe for the oldest mobile web views Obsidian supports. L2 may raise it if transformers.js needs it |
| `external` | `obsidian`, `electron`, `@codemirror/*`, `@lezer/*`, and every Node built-in with and without `node:` (from `node:module`'s `builtinModules`) | Obsidian provides the first four (one instance each); built-ins stay external so L11's desktop adapter can load them lazily |
| `minify` / `sourcemap` | `build:release`: minified, no source map. `build` and `dev`: not minified, inline source map | As Copilot Agents |
| `metafile` | on | The bundle test reads it (Decision 7) |

`build.js` exports `EXTERNALS` and `buildOptions(production)` so the test builds with the same options. `--production` is `build:release`; `--watch` (for `dev`) runs an esbuild context and, after each successful rebuild, runs `copy-to-obsidian.sh` when it exists. Copilot Agents' separate `watch-and-copy.js` is not copied: one watcher is enough, and its `npm run dev` does not rebuild on source changes.

The Web Worker entry is left to L2, which decides how the worker and onnxruntime-web's `.wasm` ship.

### Decision 3 (Accepted, Q3). The `obsidian` stub for tests

Accepted by Christoph on 2026-12-05 (gate P: "go as recommended").

`tests/helpers/obsidian-stub.cjs` exports only what L0 imports: a `Plugin` class whose constructor stores `app` and `manifest`, with no-op `onload` and `onunload`. `tests/plugin-load.test.cjs` loads `main.ts` with it, constructs the default export with a fake `app` and the parsed `manifest.json`, and calls `onload` and `onunload` (awaited). Later changes add what they import; the stub never grows ahead of use.

### Decision 4 (Accepted, Q4). Copy and adapt `folder-boundaries.mjs`

Accepted by Christoph on 2026-12-05 (gate P: "go as recommended").

`no-restricted-imports` matches import strings, not resolved paths: `'../adapters/x'` from `src/core/` and from `src/ui/foo/` point at different folders, so path patterns per block miss or over-match. Copilot Agents' rule resolves each relative import against the importing file and needs no resolver. Latent's copy knows its layers: `core`, `api`, `ui`, `adapters/<system>`, `entry` (`src/main.ts`) and `package` (`packages/obsidian-latent/`). Forbidden: core → api, ui, adapters; api → ui, adapters; ui → adapters; an adapter → ui, api, another adapter; every folder → `src/main.ts`; `package` → anything under `src/`. Package bans (`obsidian`, Node built-ins, `electron`, `@huggingface/transformers`, `@modelcontextprotocol/sdk`) stay `@typescript-eslint/no-restricted-imports`. Details and the per-folder table: [ADR 0001](../../../docs/adr/0001-layers-and-node-only-in-the-desktop-adapter.md), accepted by Christoph on 2026-12-05 ("Accept ADR 0001").

### Decision 5 (Accepted, Q5). `.mcp.json` in the repo

Accepted by Christoph on 2026-12-05 (gate P: "go as recommended").

Shared, as in Copilot Agents: `obsidian-ui` through `npx -y @playwright/mcp@0.0.86 --cdp-endpoint http://127.0.0.1:9222 --output-dir .ui-checks` (the same pinned version). A session started in the Latent folder then gets the UI tools without local setup. `.ui-checks/` is already ignored.

### Decision 6 (Accepted, Q6). ESLint 10 with `eslint-plugin-obsidianmd`'s recommended config, type-checked

Accepted by Christoph on 2026-12-05 (gate P: "go as recommended").

The recommended config of `eslint-plugin-obsidianmd` 0.6.0 includes typescript-eslint's `recommendedTypeChecked` for `.ts` files, so it **needs type information**: `parserOptions.projectService` on, with `allowDefaultProject: ["eslint.config.mjs"]`. It also lints `package.json`, `manifest.json` and `LICENSE` by name, so `lint` stays `eslint .` from the root. It already contains `@eslint/js` and typescript-eslint's recommended sets; they are not added again. Its `no-unsupported-api` rule checks API use against `manifest.json`'s `minAppVersion`, which is what makes newer `obsidian` types safe (Decision 8). Only `.ts` files get typed rules; `tests/**/*.cjs`, `build.js` and `eslint-rules/*.mjs` are Node scripts with Node globals (the plugin's own test and tooling globs already treat them that way).

Its peers: `eslint >=9.19.0`, `typescript-eslint ^8.35.1`. Three plugins it bundles (`@microsoft/eslint-plugin-sdl`, `eslint-plugin-import`, and `eslint-plugin-react` through sdl) do not declare ESLint 10 yet; its README says linting works and `npm install` prints `ERESOLVE overriding peer dependency` warnings, and `npm ls` exits non-zero. Pick: **ESLint 10** (as Copilot Agents), accepting the warnings and recording them as a known gap and an `AGENTS.md` pitfall. Alternative: ESLint 9.39 (the `maintenance` tag) for a clean `npm ls`, at the cost of a different ESLint major than Copilot Agents and a forced major update later. If `npm ci` itself fails in CI on the peer conflict, APPLY stops and reports (it is not worked around with `legacy-peer-deps` without a decision).

`no-console` is an error in `src/**` and `packages/**` (nothing logs before L1's logger). Build scripts and tests may log.

### Decision 7 (Accepted). The bundle test builds in memory and reads esbuild's metafile

Accepted by Christoph on 2026-12-05 (gate P: "go as recommended").

`tests/bundle.test.cjs` builds with `buildOptions(true)` in memory (`write: false`, `metafile: true`), as Copilot Agents' externals test does, so it needs no prior `npm run build:release` and runs in `npm test` on all three systems. It asserts:

- `EXTERNALS` holds exactly the list in Decision 2;
- no input in the metafile imports a Node built-in (with or without `node:`) or `electron`. In L0 there is no desktop adapter, so the allowed set is empty;
- the output's only `require(...)` is `obsidian` (a text check on the built code, as a second line).

Deviation from the brief, which expected the test to read the built `dist/main.js`: building in memory removes the "build first" ordering and checks the same code. CI's `check` job still builds `dist/main.js` and checks it exists.

How L11 relaxes it: the desktop adapter's Node imports become allowed only for metafile inputs under `src/adapters/desktop/`, and only as `require-call` or `dynamic-import` kinds reached from a lazy load behind `Platform.isDesktop`; a static `import-statement` of a built-in from any input still fails. L11 changes this test and the ADR together.

### Decision 8 (Accepted). `minAppVersion` `1.15.1`, `obsidian` types `1.16.0`

Accepted by Christoph on 2026-12-05 (gate P: "go as recommended").

The current public Obsidian release is **1.15.1** on desktop and mobile (both 2026-11-12, obsidian.md changelog); 1.16.0 (2026-12-02) is early access. `minAppVersion` is `1.15.1`. The `obsidian` npm package has no 1.15 release (1.14.4, then 1.16.0 on 2026-12-03), so the types are pinned exactly to `1.16.0`, the first at or above `minAppVersion`; `obsidianmd/no-unsupported-api` reports any API newer than `minAppVersion`.

### Decision 9 (Accepted). TypeScript configuration

Accepted by Christoph on 2026-12-05 (gate P: "go as recommended").

- Root `tsconfig.json` for `src/`: `strict`, `noEmit`, `target` `ES2022`, `lib` `["ES2022", "DOM"]`, `module` `ESNext`, `moduleResolution` `bundler` (TypeScript 6 deprecates `node`/`node10` resolution; esbuild is the bundler), `isolatedModules`, and `types: []` so Node's globals (`process`, `Buffer`, `require`) do not type-check in plugin code: one of the three mobile guards, with lint and the bundle test. L11 gives `src/adapters/desktop/` Node types (its own `tsconfig` or a triple-slash reference) without widening the rest.
- `packages/obsidian-latent/tsconfig.json`: the same base, `include: ["src"]`, `declaration` settings left to L9.
- `typecheck` runs both: `tsc --noEmit -p tsconfig.json && tsc --noEmit -p packages/obsidian-latent/tsconfig.json`. ESLint's `projectService` finds the nearest `tsconfig.json` per file, so both are typed for lint too.

### Decision 10 (Accepted). Folders exist only where this change puts a file

Accepted by Christoph on 2026-12-05 (gate P: "go as recommended").

L0 creates `src/main.ts`, `packages/obsidian-latent/src/index.ts`, `tests/`, `eslint-rules/`. The other `src/` folders of `docs/architecture.md` are not created and get no `.gitkeep`: the lint blocks match by glob and apply as soon as a file appears, and the architecture tests use fixture files under `tests/fixtures/architecture/` that mirror every folder. `docs/architecture.md` marks which folders exist.

### Decision 11 (Accepted). Package names and scripts

Accepted by Christoph on 2026-12-05 (gate P: "go as recommended").

Root `package.json`: `name` `latent-plugin`, `"private": true` (the plugin is never published to npm), `version` `0.0.1`, `license` `MIT`, `"type": "commonjs"`, `workspaces: ["packages/*"]`, `engines.node` from `.nvmrc` (`>=24`). Scripts:

| Script | Command |
|---|---|
| `test` | `node --test tests/` |
| `lint` | `eslint .` |
| `typecheck` | as Decision 9 |
| `build:release` | `node build.js --production` |
| `build` | `node build.js && bash ./copy-to-obsidian.sh` |
| `dev` | `node build.js --watch` |

No `api:check` (L9; CI runs it with `--if-present`). `build` and `dev` need the local copy script and are not run in CI.

## Libraries considered

All are dev dependencies; L0 has no runtime dependency.

| Need | Library and version line | Chosen / rejected | Why |
|---|---|---|---|
| Bundler | `esbuild` `^0.28.2` | Chosen | Obsidian's sample plugin and Copilot Agents use it; one dependency, fast. Rejected: rollup (more plugins for the same result), vite (a dev server Obsidian cannot use) |
| Type checker and transpiler | `typescript` `~6.0.3` | Chosen (Decision 0, pick 4) | typescript-eslint 8 supports `<6.1.0`; TypeScript 7 has no JS API |
| Linter | `eslint` `10.16.0`, `@eslint/js` `10.0.1`, `typescript-eslint` `8.74.0`, `globals` `17.15.0` | Chosen | As Copilot Agents (Decision 6 for the ESLint 10 trade-off) |
| Obsidian guideline lint | `eslint-plugin-obsidianmd` `0.6.0` | Chosen (pick 5) | Obsidian's own rules, the ones the community plugin review applies |
| Obsidian types | `obsidian` `1.16.0` (exact) | Chosen | Decision 8 |
| Node types | `@types/node` `^24` (24.19.4) | Chosen | Build scripts and tests only (Node 24 per `.nvmrc`); `types: []` keeps them out of `src/`. Dependabot ignores its major updates (task 3.2), accepted by Christoph on 2026-12-05 |
| Test runner | `node:test` | Chosen | Built in; same as Copilot Agents. Rejected: vitest, jest (a second runner and transform) |

## Log points

No log points. There is no logger yet. L1 adds it: `logger.forSource('<capability>')` behind a sink port in `src/core/`, the desktop file sink in `src/adapters/desktop/` (`rotating-file-stream` 3.2.x) and a mobile sink in `src/adapters/obsidian/`. L0's part is `no-console` as an error in `src/` and `packages/`, so nothing logs around the logger later.

## Platform differences

- **Desktop vs mobile:** the bundle is the same; it must not load Node or Electron. Three guards check that: lint (folder rules and package bans), `tsconfig`'s `types: []`, and the bundle test. esbuild's `platform: browser` only sets the target environment; with every built-in external it rejects none. Mobile loading can only be checked by hand ("(human, mobile)", after the merge).
- **Windows, macOS, Linux:** tests use `node:path`, compare relative paths and never depend on line endings; ESLint fixtures are read through `node:path`. `build` and `dev` use `bash ./copy-to-obsidian.sh` and are macOS/Linux dev conveniences (as in Copilot Agents); CI runs neither.

## Evidence table (baseline requirements this change touches)

None. There is no code and no spec yet.

## Architecture

Adds `src/main.ts` (entry) and `packages/obsidian-latent/` (package skeleton). No ports, no adapters. Lint blocks exist for every folder of `docs/architecture.md`. [ADR 0001](../../../docs/adr/0001-layers-and-node-only-in-the-desktop-adapter.md) (Accepted by Christoph on 2026-12-05) records the layer rules, modelled on Copilot Agents' ADR 0011.

## Risks / Trade-offs

- [`eslint-plugin-obsidianmd` peer warnings on ESLint 10; `npm ls` fails] → linting works per its README; recorded as a known gap and pitfall. If `npm ci` fails, APPLY stops (Decision 6).
- [TypeScript pinned below 6.1] → Dependabot ignore with a comment; drop it when typescript-eslint supports the next line.
- [The `obsidian` types are newer than `minAppVersion`] → `obsidianmd/no-unsupported-api`.
- [Typed lint is slower] → negligible at this size; `projectService` caches per tsconfig.
- [UI checks depend on Copilot Agents' dev instance] → known gap; documented in `AGENTS.md`.
- [The mobile load is only checked after the merge] → an empty plugin with no Node imports, three automated guards (lint, `types: []`, the bundle test); the BRAT pre-release closes it.

## Migration Plan

None: no settings, no stored data. Rollback is reverting the squash commit; CI's `check` and `test` then skip again.

## Open Questions

None. Decisions 1 to 11, the Dependabot ignore for `@types/node` majors and ADR 0001 were accepted by Christoph on 2026-12-05 (gate P: "go as recommended"; "Accept ADR 0001").
