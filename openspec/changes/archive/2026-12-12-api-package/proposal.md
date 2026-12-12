# Proposal: api-package

## Why

Copilot Agents is the first plugin that will call `api.v1` (its change `semantic-index-port`). It needs the package's types and helpers (`getAPI`, `whenReady`, `isLatentError`) in its build, and the fake and the conformance suite (`obsidian-latent/testing`) in its tests. Today the only way is to copy source files out of a Latent checkout, which drifts with every API change: `packages/obsidian-latent/package.json` is `private`, version `0.0.1`, with no `main`, `types`, `exports` or `files`; only declarations are built (`dist-types/`, git-ignored, for api-extractor); and Latent itself reaches the package's source by relative path, so nothing proves the package works when installed by name.

A packed file (`obsidian-latent-<version>.tgz`), cut from Latent's `main` and committed in the consumer's repository, gives a reproducible install with no npm account, no registry and no network, and keeps the package the single source of the contract. Publishing to npm can come later without changing the package's shape.

## What Changes

- **A build of the package**: JavaScript for the main entry (`.`) and the testing entry (`./testing`), one ES module file per entry, and one rolled-up declaration file per entry, made from the same declaration build that `npm run api:check` reads (design Q1 to Q3).
- **The package's `package.json`**: version `0.17.1` (it follows Latent's plugin version, Christoph's pick 2), `type: module`, `exports` for `.` and `./testing` with `types` first (L9b follow-up F1), `main` and `types` fallbacks, `files` (the build output, a README, the LICENSE), `sideEffects: false`, still `private` (blocks an accidental `npm publish`), no dependency and no peer dependency (design Q4). A short README in the package folder; the repo's LICENSE is copied in at build time.
- **One script, `npm run api:pack`**: builds the package and packs it to `packages/obsidian-latent/packed/obsidian-latent-<version>.tgz` (git-ignored). Latent commits no `.tgz` (design Q5).
- **An install check in `npm test`** (`tests/api-package.test.cjs`, on Windows, macOS and Linux in CI): packs into a temporary folder, installs the `.tgz` into an empty temporary project with no network, checks the packed file list, loads both entries with `import` and `require`, runs the conformance suite against the fake from the installed package, type-checks a file importing both entries against the installed declarations, and bundles a file importing only the main entry to prove it holds no test code (design Q6).
- **The version rule** (pick 2): `.github/scripts/check-versions.mjs` also checks that the package's version, and its entry in `package-lock.json`, equal `manifest.json`'s version; every release-worthy ARCHIVE bumps it with the other files (design Q7, [ADR 0014](../../../docs/adr/0014-the-api-package-follows-the-plugin-version-and-ships-as-a-packed-file.md), accepted by Christoph on 2026-12-11).
- **Docs**: `docs/api.md` (install the `.tgz`, import both entries by name; replaces "import it by path from a checkout"), `docs/architecture.md`, `docs/ci-and-releases.md`, `AGENTS.md` (commands, status, the public-API pitfall, the version files), `openspec/config.yaml`'s task rule on version files.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `public-api`: ADDED "Another plugin installs the package from a packed file", "The installed package is reached by name with its types", "A plugin that imports only the main entry carries no test code" and "The package's version follows Latent's version". No existing requirement changes.

## Out of scope

- Publishing to npm or GitHub Packages; lifting `private`; a `.tgz` on the GitHub release (L12).
- Any change to `api.v1`, its types, `apiVersion` or the two API reports.
- The plugin's build: `main.js` stays as on `main` (design Q6, task 7.1).
- The consumer's `vendor/` folder and its port (Copilot Agents `semantic-index-port`).
- A CommonJS build of the package (design Q2).
- L11, L12.

## Public API

**No call, option, field, event, feature name or default changes.** `apiVersion` stays `1.0.0` (ADR 0011); both API reports (`etc/obsidian-latent.api.md`, `etc/obsidian-latent-testing.api.md`) stay as they are, and `npm run api:check` shows no diff. **The package becomes installable**: it gets a version that follows the plugin, `exports` for its two entries, built JavaScript and declarations.

## Settings

None.

## Log output

None. The package has no logger and runs in the caller's plugin; the build and pack script prints to the console like `build.js`. Latent's runtime logging is untouched.

## Known gaps

None open is fixed, partly fixed or found. It settles the L9b follow-up F1 (`./testing` in the package's `exports`) and the package half of L12. Findings that are not gaps are in design.md ("Evidence").

## Impact

- New: `packages/obsidian-latent/build.mjs` (build and pack), `packages/obsidian-latent/README.md`, `tests/api-package.test.cjs`, `docs/adr/0014-…` (Accepted).
- Changed: `packages/obsidian-latent/package.json`, `api-extractor.json` and `api-extractor.testing.json` (declaration rollup on), root `package.json` (script `api:pack`), `package-lock.json` (the workspace's version), `.gitignore`, `eslint.config.mjs` (a block for the script, ignores for the output), `.github/scripts/check-versions.mjs` and its test, docs as above.
- No dependency added (TypeScript, esbuild and api-extractor are dev dependencies already). No setting, no migration, no log point.
- **Not release-worthy**: `main.js`, `styles.css`, `manifest.json` and the production dependencies do not change. No plugin version bump, no BRAT beta; the PR says "No release".
