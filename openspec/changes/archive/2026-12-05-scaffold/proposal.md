# Proposal: scaffold

## Why

Every later change (settings and logging next, then the embedding spike on a phone) needs a plugin that builds, loads on desktop and mobile, and is checked by CI on Windows, macOS and Linux. Today the repo has the CI and release workflows (PR 1) but no `package.json`, so their `check` and `test` jobs are skipped. The architecture rules must hold from the first line of code, because the public API is a contract with other plugins and Node APIs must never reach mobile; adding them later would mean moving code that already broke them.

Planning for Latent lives in the maintainer's planning folder (`latent/`: product, roadmap, known gaps), runs the same OpenSpec change runbook as Copilot Agents, and targets `main` (trunk-based, squash merge). Nothing in this repo changes for that; it is context for the reviewer.

## What Changes

- An npm workspace: the plugin at the repo root (Obsidian expects `manifest.json` there) and `packages/obsidian-latent` as a **skeleton** of the future types package (`"private": true`, no exports; the API arrives with `public-api-v1`). One committed `package-lock.json` covers both.
- MIT license for the plugin and the types package (`LICENSE`, `license` fields, a README line).
- `manifest.json` (`id` `latent`, `name` `Latent`, `isDesktopOnly: false`, version `0.0.1`, `minAppVersion` `1.15.1`), `package.json` at `0.0.1`, and `versions.json` mapping them, so `.github/scripts/check-versions.mjs` passes. This sets the first version; it is not a bump.
- The CI contract of `docs/ci-and-releases.md`: scripts `lint`, `typecheck`, `test`, `build:release` (writes `dist/main.js`), plus `build` and `dev` for local work. CI's `check` and `test` jobs start running. No `api:check` yet.
- An empty plugin: `src/main.ts` with a `Plugin` subclass whose `onload` and `onunload` do nothing yet.
- A mobile-safe bundle: esbuild keeps Obsidian, Electron, CodeMirror, Lezer and Node built-ins external, and a test fails if the bundle loads a Node built-in or Electron.
- Lint from the first commit: Obsidian's guideline linter (`eslint-plugin-obsidianmd`, recommended rules), the layer rules of `docs/architecture.md` per folder, Node built-ins only in `src/adapters/desktop/`, `no-console` in `src/` and `packages/`, with tests for the rules.
- A `node:test` harness that transpiles `src/` like Copilot Agents' `load-source.cjs`, with a minimal `obsidian` stub.
- Local dev setup: `copy-to-obsidian.sh.sample` (copies to `<vault>/.obsidian/plugins/latent`), `npm run build` builds and copies, `npm run dev` watches and copies, and a shared `.mcp.json` (`obsidian-ui`) for UI checks through Copilot Agents' dev Obsidian instance.
- Dependabot keeps TypeScript below 6.1 (typescript-eslint 8 supports `<6.1.0`).
- Docs: `docs/architecture.md`, `AGENTS.md`, `README.md`, `docs/ci-and-releases.md` where they change; one ADR for the layer rules (accepted by Christoph on 2026-12-05).

## Capabilities

### New Capabilities

None. This change is tooling only; `.openspec.yaml` sets `skip_specs: true`.

### Modified Capabilities

None.

Settings (plugin-settings): none added or changed. Log output (diagnostics-logging): none; there is no logger yet. Public API (public-api): none; the types package skeleton exports nothing.

## Out of scope

- Any capability: settings, logger, model, index scope, vault index, retrieval, API surface, MCP endpoint, query view (L1 to L11).
- `api:check`, api-extractor, the conformance suite and publishing `obsidian-latent` (L9, L12).
- Latent's own `dev:obsidian` script: the "plugin loads" check borrows Copilot Agents' dev instance (known gap, below).
- A version bump or a release. The maintainer cuts a test pre-release `0.0.2-beta.1` after the merge (mobile check).
- Edits to `.github/workflows/*` (none needed: the workflows already switch on when `package.json` appears). `.github/dependabot.yml` gains ignore rules.

## Known gaps

The register is empty. This change finds:

- **New: Latent has no own dev Obsidian instance script.** UI checks use Copilot Agents' `scripts/dev-obsidian.mjs` with `DEV_OBSIDIAN_VAULT` set to Latent's dev vault. It works, but its `status` and `reload` look for the plugin id `copilot-agents` (they report "copilot-agents loaded: false" and wait up to ten seconds for it), and Latent's checks depend on another repo. Status: open, found in `scaffold`.
- **New: `eslint-plugin-obsidianmd` declares no ESLint 10 support in three bundled plugins.** `npm install` prints `ERESOLVE overriding peer dependency` warnings and `npm ls` exits non-zero; linting works. Status: open (accepted risk, design.md Decision 6), until the plugin's dependencies declare ESLint 10.

## Impact

- New files: `package.json`, `package-lock.json`, `LICENSE`, `manifest.json`, `versions.json`, `tsconfig.json`, `build.js`, `eslint.config.mjs`, `eslint-rules/folder-boundaries.mjs`, `copy-to-obsidian.sh.sample`, `.mcp.json`, `src/main.ts`, `packages/obsidian-latent/{package.json,tsconfig.json,src/index.ts}`, `tests/**`, `docs/adr/0001-layers-and-node-only-in-the-desktop-adapter.md`.
- Changed: `.github/dependabot.yml`, `.gitignore` (if the review finds an untracked config file), `docs/architecture.md`, `AGENTS.md`, `README.md`, `docs/ci-and-releases.md`.
- Dev dependencies only; no runtime dependency.
- CI: `check` and `test (ubuntu/windows/macos)` start running on this PR.
