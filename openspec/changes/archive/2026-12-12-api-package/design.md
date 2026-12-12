# Design: api-package

## Context

`packages/obsidian-latent` holds the contract of `api.v1` (`src/v1.ts`), three helpers (`access.ts`, `errors.ts`) and the testing entry (`src/testing/`: the fake and the conformance suite). It is an npm workspace of the repo, `private`, version `0.0.1`, with no `main`, `types`, `exports` or `files`. `npm run api:types` runs `tsc -p packages/obsidian-latent/tsconfig.api.json`, which writes per-file declarations to `dist-types/` (git-ignored); api-extractor reads them and compares them with the two reports in `etc/`. Latent's own code reaches the package only by relative source path (`src/api/*.ts` import `../../packages/obsidian-latent/src`; the tests transpile it with `loadSource`), so nothing in Latent depends on how the package resolves by name.

The consumer is Copilot Agents: esbuild bundles its plugin (`format: 'cjs'`, `platform: 'node'`); its tests transpile TypeScript to CommonJS and load packages with Node's `require` by name (`tests/helpers/load-source.cjs`); its `tsconfig.json` sets `module: CommonJS` and no `moduleResolution`, which TypeScript 6 resolves as `bundler` with the conditions `require` and `types`. Both repos need Node 24.

## Goals / Non-Goals

**Goals**
- The package builds to JavaScript and declarations for both entries and packs to one `.tgz` with one command.
- Installed from that file, offline, both entries load and type-check by name; the main entry carries no test code.
- `npm test` proves it on every OS in CI.
- The package's version follows the plugin's (pick 2) and the version check enforces it.

**Non-Goals**
- Publishing anywhere; lifting `private` (L12).
- Any API change; any change to `main.js`.
- A CommonJS build (Q2).

## Accepted decisions

1. **The consumer gets the package as a packed file it commits** (Copilot Agents `semantic-index-port`, pick A, Christoph 2026-12-11: "Latent makes `obsidian-latent` packable, Kinetic commits the `.tgz` under `vendor/`"). Latent commits no `.tgz`.
2. **Full PROPOSE flow, not the fast track** (pick 1, Christoph 2026-12-11, "YES AND YES").
3. **The package's version follows Latent's plugin version**, `0.17.1` now, bumped with each release-worthy ARCHIVE (pick 2 A, Christoph 2026-12-11, same message). Declined: its own semver from `0.1.0`; `1.0.0` like `apiVersion`.

## Decisions

### Q1. Build tool (Proposed)

**Pick: esbuild bundles each entry to one JavaScript file; `tsc` writes the declarations, as today.** Two esbuild builds (`src/index.ts` → `dist/index.js`, `src/testing/index.ts` → `dist/testing/index.js`), `bundle: true`, `format: 'esm'`, `platform: 'neutral'`, `target: 'es2020'`, no minify (the consumer minifies), no source map, no externals (the package imports nothing), no `splitting`. Bundling settles the imports without file extensions (`from './errors'`): plain `tsc` output would keep them, and Node's ES module loader refuses an extensionless relative import. Each entry is self-contained: the testing entry carries its own copy of the few runtime helpers it takes from `../errors` (no shared chunk, no state, `isLatentError` checks the `code`, never `instanceof`), and the main entry's file holds nothing of `testing/` by construction.

| Considered | Why not |
| --- | --- |
| `tsc` alone, per-file JavaScript | Keeps extensionless relative imports; would need `.js` extensions in every source import, which Latent's `loadSource` (resolves `<path>.ts`) and the plugin build do not expect |
| tsup | A new dev dependency (bundles esbuild and rollup-plugin-dts) for what esbuild and api-extractor already do here |
| unbuild | New dependency (rollup, mkdist); no gain for two entries |
| rollup (+ plugins) | Several new dependencies; esbuild is already pinned and used by `build.js` |

**Libraries: none added.** esbuild `^0.28.2`, TypeScript `~6.0.3` and `@microsoft/api-extractor` `7.60.2` are dev dependencies already.

### Q2. Module format (Proposed)

**Pick: ES modules only** (`type: module`, `.js` files). esbuild (the consumer's bundler) reads ES modules and the `exports` map. Node 24's `require()` loads an ES module without top-level await (stable since Node 22.12 and 20.19), so the consumer's CommonJS tests `require('obsidian-latent/testing')` as they are; the install check proves both `import` and `require` (Q6). A second CommonJS build would double the outputs, need `.d.cts` declarations for correct types under `node16`/`nodenext`, and buy only runtimes older than Node 20.19, which no known consumer uses. The package has no module state, so a dual-package hazard would not matter either way; it is simply not needed. A later consumer on an old runtime is a new change.

### Q3. Declarations (Proposed)

**Pick: one rolled-up `.d.ts` per entry, written by api-extractor from the one `tsc` declaration build.** `api-extractor.json` and `api-extractor.testing.json` turn `dtsRollup` on with `untrimmedFilePath` `<projectFolder>/dist/index.d.ts` and `<projectFolder>/dist/testing/index.d.ts`. `tsc -p tsconfig.api.json` still writes `dist-types/` once; api-extractor reads it for the report and the rollup in the same run, so `npm run api:check` and the package read the same declarations. Per-file declarations would carry the same extensionless imports as the JavaScript (`from '../errors'`), which TypeScript refuses under `node16`/`nodenext` resolution in a `type: module` package; a rollup has no relative import. The testing rollup inlines the contract types it re-exports (structurally identical to the main entry's, so a caller mixes both); the main rollup names nothing of `testing/`. The reports do not change (`npm run api:check` shows no diff): the rollup is a second output of the same analysis.

### Q4. The package's `package.json`, README and LICENSE (Proposed)

```json
{
  "name": "obsidian-latent",
  "version": "0.17.1",
  "private": true,
  "description": "Types and helpers for the Latent plugin API (api.v1)",
  "license": "MIT",
  "author": "Christoph Stotzer",
  "type": "module",
  "sideEffects": false,
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
    "./testing": { "types": "./dist/testing/index.d.ts", "default": "./dist/testing/index.js" },
    "./package.json": "./package.json"
  },
  "files": ["dist/index.js", "dist/index.d.ts", "dist/testing/index.js", "dist/testing/index.d.ts", "README.md", "LICENSE"]
}
```

- `types` first in each condition; `default` serves `import` and `require` alike (Q2). No `engines` (the code runs in any ES2020 runtime; only `require()` of it needs Node 20.19+, said in the README). No `dependencies`, no `peerDependencies`.
- `main` and `types` are the fallback for resolvers that ignore `exports`; such resolvers (TypeScript's deprecated `node10`) get the main entry only, said in the README.
- `files` lists the four built files by name, so a stray file in `dist/` never ships.
- `private: true` stays: `npm pack` works, `npm publish` refuses (L12 lifts it).
- **Risk: `type` and `sideEffects` sit in the package.json nearest to the sources that `build.js` bundles into `main.js`.** esbuild reads both for files under the folder. The sources are already ES modules and every import from `src/api/` uses a value, so `main.js` should not change; task 7.1 compares it byte for byte with `main`'s. If it differs, APPLY drops `sideEffects` first (it matters little for one-file entries), and `type` only if needed, then compares again; a remaining difference is a stop.
- **README** (`packages/obsidian-latent/README.md`, committed): what the package is, how to install the `.tgz` (`npm install ./vendor/obsidian-latent-<version>.tgz`), the two entries, Node 20.19+ for `require()`, a link to `docs/api.md` on GitHub.
- **LICENSE**: the build copies the repo's `LICENSE` into the package folder (git-ignored there), so there is one licence text.

### Q5. Script and output (Proposed)

**Pick: `packages/obsidian-latent/build.mjs`, run as `npm run api:pack` from the root.** It runs, each step failing the script on error: `tsc -p packages/obsidian-latent/tsconfig.api.json`; api-extractor on both configs **without `--local`** (it fails when a report differs, so a pack never carries an unreported API change; it writes the rollups); the two esbuild builds; the LICENSE copy; then `npm pack -w obsidian-latent --pack-destination packages/obsidian-latent/packed` and prints the path. It exports `buildPackage()` and `packPackage({ destination })` for the install check. Node APIs only (`node:child_process` with `process.execPath` and npm's own CLI script, `node:fs`, `node:path`; esbuild and api-extractor through their JavaScript APIs, TypeScript through `tsc`'s script), no shell syntax, so it runs on Windows, macOS and Linux. The npm CLI path comes from `process.env.npm_execpath` (set under `npm run` and `npm test`), else the script stops with a message to run it through npm.

- Output: `packages/obsidian-latent/dist/` (already ignored by `.gitignore`'s `dist/`, `*.js`, `*.d.ts`), `packages/obsidian-latent/packed/` and `packages/obsidian-latent/LICENSE`, added to `.gitignore`; `packages/obsidian-latent/dist/` and `packed/` added to ESLint's global ignores. `packed/` is not in `files`, so a pack never holds an older pack.
- `api:types` stays on `dist-types/`; `api:check` and `api:report` also write the rollups now (a second output of the same run, nothing more to keep in step).
- A lint block for `build.mjs` (Node script, no type information), like `build.js`.

### Q6. The install check (Proposed)

**Pick: `tests/api-package.test.cjs`, in `npm test`** (so it runs on Windows, macOS and Linux in CI's `test` job; no new CI step). One `before` packs into a fresh temporary folder (`fs.mkdtempSync(os.tmpdir())`), creates an empty project there (`{"private": true}`), and installs the file with `npm install <tgz> --offline --no-audit --no-fund --ignore-scripts --no-package-lock` (offline works: the package has no dependency). Then:

1. **File list**: the installed package folder holds exactly `package.json`, `README.md`, `LICENSE`, `dist/index.js`, `dist/index.d.ts`, `dist/testing/index.js`, `dist/testing/index.d.ts`; the package's `version` equals `manifest.json`'s; it has no `dependencies` or `peerDependencies`; the `.tgz` name is `obsidian-latent-<manifest version>.tgz`; `node_modules` holds no other package.
2. **Runtime, both ways**: from the project, `createRequire` → `require('obsidian-latent')` and `await import('obsidian-latent')` give `getAPI`, `whenReady`, `isLatentError` as functions and `LATENT_API_READY_EVENT` as a string; `getAPI({ plugins: {} }, 1)` is undefined; the set of runtime exports equals the one of the source entry. The same for `obsidian-latent/testing` (`createFakeLatent`, `runConformance`).
3. **The suite on the installed fake**: `runConformance('installed fake', () => …createFakeLatent…, { test: t.test })` from the installed package, every case passes.
4. **Types**: a TypeScript program (the `typescript` API, no emit) over a file in the project that imports from both entries and uses the contract types (`LatentV1`, `Hit`, `FakeLatent`), checked three times, each with `strict` and `types: []` and no `lib` (TypeScript's default includes DOM, which the declarations need for `AbortSignal`): `module: esnext` + `moduleResolution: bundler`, `module: commonjs` with no `moduleResolution` (the consumer's setting, TypeScript 6's default `bundler` in CommonJS mode), and `module: nodenext`; no diagnostics. A wrong import (`obsidian-latent/testing/fake`) fails, to show the `exports` map holds.
5. **No test code in a main-only bundle**: an esbuild bundle (in memory, `format: 'cjs'`, as the consumer builds) of a file importing `getAPI` and `isLatentError` from `obsidian-latent` contains none of `createFakeLatent`, `runConformance`, `failNext`, `conformance` (names from `src/testing/index.ts`).

Run outside npm (no `npm_execpath`, for example `node --test tests/api-package.test.cjs`), the test fails at once with a message to run it through `npm test`; it never hangs. Temporary folders are removed in `after`. No network, no real time, paths with `node:path`. **Time**: tsc, two api-extractor runs, esbuild and an offline install, about 10 to 20 s once per `npm test`; measured and recorded by APPLY. If it is more than 30 s on CI, the design moves it to its own CI step (an UPDATE, not APPLY's choice).

**`main.js` unchanged**: not in the test (it would need `main`'s build); task 7.1 builds `npm run build:release` on `main` and on the branch and compares `dist/main.js` byte for byte.

### Q7. The version rule (Proposed)

The package's version is `0.17.1` in this change (pick 2), and `package-lock.json`'s entry for the workspace (`packages["packages/obsidian-latent"].version`) follows. From then on every release-worthy ARCHIVE sets it with the other four files (`package.json`, `package-lock.json`, `manifest.json`, `versions.json`). `check-versions.mjs` `checkRepo` gains: when `packages/obsidian-latent/package.json` exists, its `version` must equal `manifest.json`'s, and when `package-lock.json` exists and has that workspace entry, its `version` too; each mismatch is an error naming both versions. Tests in `check-versions.test.mjs`: agreeing versions pass; a package left behind fails; a lock entry left behind fails; a repo without the package folder passes (the fixtures stay as they are). The `--release` check is unchanged (a beta's version lives only in the released `manifest.json`; the package is not part of a release).

This constrains every future release-worthy change, so it is an ADR (Q9).

### Q8. Docs (Proposed)

- `docs/api.md`: the intro says the package is installed from a packed file (`npm run api:pack` in Latent, or the file a maintainer hands over) and not published to npm yet; "Testing your plugin" replaces "import it by path from a checkout" and the `<latent>/packages/obsidian-latent/src` imports with `obsidian-latent` and `obsidian-latent/testing`; a short "Install" section: commit the `.tgz` (for example under `vendor/`), `npm install ./vendor/obsidian-latent-<version>.tgz`, Node 20.19+ when a test `require`s it, the file name says which Latent it came from.
- `docs/architecture.md`: the `packages/obsidian-latent/` row and the folder sentence ("private, not published yet" → "built and packed by `build.mjs`, `private`, not published"); the build section names `build.mjs`, its outputs and `packed/`; the testing section names `tests/api-package.test.cjs`.
- `docs/ci-and-releases.md`: line 63 says the package is packed by `npm run api:pack` and not published by the workflows (L12); the stable-release row and "Release-worthy changes" name the package's `package.json` among the bumped files; `check-versions` checks it.
- `AGENTS.md`: the commands table gains `npm run api:pack`; the status line names this change; the public-API pitfall says the install check (`tests/api-package.test.cjs`) proves the packed package and that `type`/`sideEffects` sit over sources `main.js` bundles; "Releases" lists five version files.
- `openspec/config.yaml`: the tasks rule on release-worthy bumps lists the package's `package.json`.
- The repo README says nothing on how to install the package; it stays.

### Q9. ADR (accepted by Christoph on 2026-12-11)

**[ADR 0014](../../../docs/adr/0014-the-api-package-follows-the-plugin-version-and-ships-as-a-packed-file.md), accepted by Christoph on 2026-12-11** (cmsg_01JFeYtwwdns7gBVg3jASaW5NKu3k86XcLbixJxc58PGxd, his gate P go): the package's version follows the plugin's, and consumers get it as a packed file, not from a registry, until L12. It constrains every release-worthy change (one more file to bump) and how consumers install it. ADR 0011 covers `apiVersion`, not the package's version, and stays as it is.

### Q10. Logging (Proposed)

**No log points.** The package has no logger and runs in the caller's plugin; `build.mjs` prints its steps and the `.tgz` path to the console, like `build.js`. Latent's runtime logging (source `public-api`) is untouched.

## Architecture

No folder in `src/` changes; no port. `packages/obsidian-latent/` gains `build.mjs`, `README.md` and the git-ignored `dist/`, `packed/` and `LICENSE`. `src/` still reaches the package only by relative source path; nothing in `src/` imports the built output. ADR 0001's layers are untouched. `docs/architecture.md` is updated (Q8).

Platforms: the build and the check run on Windows, macOS and Linux (CI). The package itself runs wherever the consumer's plugin runs, desktop and mobile: it imports neither Obsidian nor a Node module (main spec).

## Risks / Trade-offs

- **`type`/`sideEffects` change `main.js`** → byte comparison in 7.1, fallback in Q4.
- **npm's pack rules change** (for example the root `.gitignore`'s `dist/`, `*.js`, `*.d.ts` starting to hide `files` entries) → the install check's exact file list fails.
- **`require(esm)` behaviour** → the check loads both entries with `require` on Node 24 on every OS.
- **api-extractor's rollup differs from what callers expect** (inlined types in the testing entry) → the type check imports both entries in one file and uses a fake as `LatentV1`.
- **Check time in `npm test`** → measured; moved to its own CI step through an UPDATE if above 30 s.

## Migration

None. No setting, no stored data. A consumer that copied sources switches to the `.tgz` in its own change.

## Evidence

### Facts checked on 2026-12-11

| Fact | How |
| --- | --- |
| `origin/main` at `fd3269d` (PR 30, `0.17.1`); no `chore/api-package`; no open PR | `git fetch`, `git branch -a`, `gh pr list` |
| Package `private`, `0.0.1`, no `main`/`types`/`exports`/`files`/`type`; no README or LICENSE in the folder | `packages/obsidian-latent/package.json`, `ls` |
| Package sources import each other without extensions; nothing imports `obsidian` or Node | `grep "from '"` over `src/` (only `./…` and `../…`) |
| `dist-types/` git-ignored and read by api-extractor; `dtsRollup` off | `.gitignore`, `api-extractor*.json` |
| `npm pack --dry-run -w obsidian-latent` today: 19 files, all TypeScript sources and tsconfigs, `obsidian-latent-0.0.1.tgz` | ran it (writes nothing) |
| npm 11.20 packs a workspace's `files` entries even when the root `.gitignore` ignores `dist/`, `*.js`, `*.d.ts` | scratch workspace outside the repo, `npm pack --dry-run -w p` |
| TypeScript 6.0.3 with `module: commonjs` and no `moduleResolution` resolves as `bundler`, conditions `require`, `types` | `tsc --traceResolution` in a scratch folder |
| Copilot Agents: `type: commonjs`, Node `>=24`, esbuild `format: 'cjs'`, tests `require` packages by name | its `package.json`, `build.js`, `tests/helpers/load-source.cjs` |
| `.nvmrc` 24 in both repos; local Node 26.13.1, npm 11.20.0 | `cat .nvmrc`, `node -v` |
| ESLint ignores `dist/` (root), `packages/obsidian-latent/dist-types/` | `eslint.config.mjs` |
| Release assets are `dist/main.js`, `manifest.json`, `styles.css` only | `.github/workflows/release.yml` |

### Requirement → test

| Requirement / scenario | Test |
| --- | --- |
| Installed into an empty project with no network | `tests/api-package.test.cjs` `before` (offline install) and check 1 |
| The main entry loads with its types | checks 2 and 4 |
| The testing entry runs the conformance suite on the fake | checks 2, 3 and 4 |
| A plugin that imports only the main entry | check 5 |
| What the packed file holds | check 1 |
| The API is the same as before | `npm run api:check` (no report diff), in every task group |
| One command from the repository root | checked by hand in task 7.1 (`npm run api:pack`; CI runs `buildPackage`/`packPackage` through the test, not the script entry) |
| The versions agree | check 1 (name and version); `check-versions.test.mjs` |
| A bump that forgets the package | `check-versions.test.mjs` (package and lock entry left behind) |

### Findings

- **F1. The PM runbook names four version files** (C12, ARCHIVE brief): with pick 2 it is five. Belongs to WRAP-UP (PM repo), not this change.
- **F2. Copilot Agents' install** (`vendor/`, `package.json` dependency `file:vendor/obsidian-latent-<v>.tgz`, refreshing the file after a Latent release) belongs to its `semantic-index-port`.
- **F3. Attaching the `.tgz` to Latent's GitHub release** and lifting `private` belong to L12.
- No new known gaps.
