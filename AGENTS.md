# AGENTS.md

Guidance for AI coding agents (Claude Code, GitHub Copilot, Codex, …) working in this repository. Keep this file short: it is loaded on every task. Architecture details live in `docs/architecture.md`.

## Project

**Latent** (plugin id `latent`): an Obsidian plugin that keeps a semantic index of the vault and offers it to other plugins through a stable, versioned API (`api.v1`, npm types package `obsidian-latent`), to agents outside Obsidian through an MCP endpoint (desktop), and to the user through a simple query view. Desktop (Windows, macOS, Linux) and mobile (iOS, Android). Its first consumer is the Copilot Agents plugin.

Status: planning. No code yet; the first OpenSpec change (`scaffold`) creates the build, lint, tests and release setup. Commands below apply once it is merged.

## Where things are

| Document | Answers |
|---|---|
| `docs/architecture.md` | How the code is built (target until the first changes land) |
| `docs/ci-and-releases.md` | What CI checks, what the workflows expect from the repo, how a release is cut |
| `docs/adr/` | Why: decisions that span capabilities or constrain future changes |
| `openspec/specs/` | What the plugin does, one spec per capability |
| `openspec/config.yaml` | Capability names and rules for OpenSpec artifacts |

The product spec (goals, capabilities, build order) and the known-gaps register live outside this repo, in the maintainer's planning folder, and are updated there after each merge. A change does not edit them: it lists the known gaps it fixes, partly fixes or finds in its proposal and `tasks.md`.

## Commands (after `scaffold`)

```bash
npm install              # Install dependencies
npm test                 # node --test tests/ (also runs in CI)
npm run lint             # ESLint: architecture rules (errors) + recommended rules
npm run typecheck        # tsc --noEmit
npm run api:check        # API report of the obsidian-latent types package (fails on unplanned API changes)
npm run build            # Build + copy to the local dev vault
npm run build:release    # Production build only (used by CI)
npm run dev              # Watch mode with auto-copy to the vault
```

## Pitfalls

- **The public API is a contract.** `api.v1` and the `obsidian-latent` types package only grow within a major version: add calls, optional options, optional result fields, `supports()` features, values of open enums. Never rename, remove, retype or change a meaning or default. A breaking change ships as `api.v2` next to `v1`. The API report (`api:check`) must show every change, and the conformance suite runs against every backend.
- **No internals across the API.** Results carry paths, headings, line ranges, snippets, scores and requested metadata; never chunk ids, vectors, storage keys or model details. Errors carry a stable `code`; check them with `isLatentError()`, never `instanceof` (each plugin bundles its own copy of the helpers).
- **Privacy boundary.** Content excluded by the user's rules is never read, embedded, stored, returned, or served by the API, the MCP endpoint or the query view. Exclusion wins over inclusion. Content reaches language models through consumers, so treat every exposed field as sent to a model.
- **Desktop vs mobile.** Node and Electron APIs (`http`, `fs`, `crypto`, `electron`) are desktop only: load them only in `src/adapters/desktop/` behind `Platform.isDesktop`, never at module top level of shared code. The MCP endpoint and file logging are desktop only.
- **Model download.** Fetch model files through Obsidian's `requestUrl` (OS proxy and certificate store), verify SHA-256, and load them from the local cache; transformers.js never downloads on its own (`allowRemoteModels` off). A copied offline model folder must work.
- **Embeddings run in a worker** so indexing never blocks the editor.
- **Logging:** log through `logger.forSource('<capability>')`, never `console.*` in `src/`. Never log note content, snippets or the MCP token.
- **Settings versions:** renaming, moving or removing a stored setting needs a migration step, a raised settings version and a test. A new setting with a default needs neither.

## Manual checks in Obsidian

Agents run manual checks themselves in a dedicated dev vault (never a personal vault), following the Copilot Agents setup (`../obsidian-github-copilot-integration/docs/ui-checks.md`) until this repo has its own. Mobile checks are marked "(human, mobile)". Record what was checked and how in the change's `tasks.md`.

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
