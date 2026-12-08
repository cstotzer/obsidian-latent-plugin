# 0001. Layers enforced by lint; Node and Electron only in the desktop adapter

- Status: Accepted (Christoph, 2026-12-05)
- Date: 2026-12-05
- Capabilities: all (plugin-settings, diagnostics-logging, index-scope, embedding-model, vault-index, retrieval, public-api, mcp-endpoint, query-view)

## Context

Latent runs on desktop (Electron) and mobile (the app's web view). Node and Electron modules (`fs`, `http`, `crypto`, `child_process`, `electron`) do not exist on mobile: one static import of them anywhere in the bundle stops the plugin from loading on a phone. Some features need them on desktop (the MCP endpoint's HTTP server, the file log sink).

The public API (`api.v1`, the `obsidian-latent` types package) is a contract with other plugins. If domain code leaks Obsidian, transformers.js or storage types into it, a library update turns into an API change. `docs/architecture.md` sets out the layers; Copilot Agents' ADR 0011 (hexagonal light, enforced by ESLint per folder) works for a desktop-only plugin of similar size. A rule kept by convention is broken the first time it is inconvenient, so it has to be checked by a tool from the first line of code.

## Decision

The layers of `docs/architecture.md` are enforced by ESLint from the `scaffold` change on, one block per folder, with tests that prove each rule fires:

| From | May import | Must not import |
|---|---|---|
| `src/core/` | `src/core/` | `src/api/`, `src/ui/`, `src/adapters/`, `packages/obsidian-latent/`, `obsidian`, Node built-ins, `electron`, `@huggingface/transformers`, `@modelcontextprotocol/sdk`, `@codemirror/*`; no `import()` types, dynamic `import()` or `require()` |
| `src/adapters/obsidian/` | `obsidian`, `src/core/` | other adapters, `src/api/`, `src/ui/`, `packages/obsidian-latent/`, Node built-ins, `electron` |
| `src/adapters/embedding/` | `@huggingface/transformers`, `src/core/` | other adapters, `src/api/`, `src/ui/`, `packages/obsidian-latent/`, Node built-ins, `electron` |
| `src/adapters/desktop/` | Node built-ins, `electron`, `@modelcontextprotocol/sdk`, `src/core/` | other adapters, `src/api/`, `src/ui/`, `packages/obsidian-latent/` |
| `src/api/` | `src/core/`, `packages/obsidian-latent/` (the only layer that may) | `src/adapters/`, `src/ui/`, `obsidian`, Node built-ins, `electron` |
| `src/ui/` | `obsidian`, `src/api/`, `src/core/` | `src/adapters/`, `packages/obsidian-latent/` (reaches the API through `src/api/`), Node built-ins, `electron` |
| `src/main.ts` | everything, except static imports of Node built-ins and `electron`, and `packages/obsidian-latent/` | — |
| `packages/obsidian-latent/` | its own files | anything under `src/`, `obsidian`, Node built-ins, `electron` |

Also:

- Only `src/main.ts` may sit directly in `src/`; no file imports `src/main.ts`.
- Node built-ins mean every name in `node:module`'s `builtinModules`, with and without the `node:` prefix. They are loaded only in `src/adapters/desktop/`, and only lazily behind `Platform.isDesktop`: the composition root reaches the desktop adapter through a dynamic load, never a top-level import. How that lazy load is bundled is decided in the change that adds the first desktop adapter (L11).
  - How the desktop adapter is loaded and tested, and that it does not import `obsidian`: see [0002](0002-settings-and-logging-follow-copilot-agents.md); ADR 0002 sets the gate to `Platform.isDesktopApp`.
- `@huggingface/transformers` is used only in `src/adapters/embedding/`; `@modelcontextprotocol/sdk` only in `src/adapters/desktop/`.
  - Which embedding files may import it (only `src/adapters/embedding/worker/`, also `onnxruntime-web`), and that `src/adapters/embedding/` does not import `obsidian`: see [0003](0003-model-files-come-only-through-requesturl.md).
- `no-console` is an error in `src/` and `packages/`: everything logs through the logger.
- Two more guards back the lint rule for mobile: the plugin's `tsconfig.json` has `types: []` (no Node globals in plugin code), and a test fails if the bundle imports a Node built-in or `electron` from outside the desktop adapter. esbuild's `platform: browser` sets the target environment but is not a guard: every Node built-in is external, so esbuild never rejects one.
- Folder rules resolve relative imports against the importing file (a local ESLint rule, adapted from Copilot Agents' `folder-boundaries`); package bans use `@typescript-eslint/no-restricted-imports`.

A new folder under `src/` gets a lint block and a case in the architecture tests in the change that adds it.

## Alternatives considered

- Convention and review only: the mobile break shows only on a phone, after a release.
- `no-restricted-imports` path patterns only: they match import strings, not resolved folders, so `../adapters/x` is allowed or denied depending on nesting depth.
- A Node-free bundle check alone (no lint): it fails late (at build or test) and does not cover the layer rules that protect the API.
- Separate bundles for desktop and mobile: Obsidian loads one `main.js` per plugin on every platform.

## Consequences

- Core logic and the API mapping are testable under `node:test` without Obsidian, transformers.js or Node-only modules.
- Desktop-only features need a port in core and an adapter in `src/adapters/desktop/` loaded lazily; L11 relaxes the bundle test for that adapter only.
- Every change that adds a folder or an outside library updates `eslint.config.mjs` and `tests/architecture-rules.test.cjs`.
- `src/api/` cannot use `obsidian` directly; if `public-api-v1` needs Obsidian types in the contract, that is a new ADR.

## Amendment (Accepted, 2026-12-08, public-api-v1)

- Status: Accepted (2026-12-08, Christoph at public-api-v1 gate P: "go UPDATE-1, all accepted", 19:46:58Z). The decision table above holds its rule since then (the `packages/obsidian-latent/` entries of the rows `src/adapters/*`, `src/api/`, `src/ui/` and `src/main.ts`); this section stays as the record.

The table names `packages/obsidian-latent/` types as allowed for `src/api/` and forbidden for `src/core/`, and says nothing for `src/ui/`, `src/adapters/` and `src/main.ts`, so the folder rule allows them (known gap L-4, the package half). With `public-api-v1` the package holds the contract and its helpers, and only the API layer maps core to it.

- Only `src/api/` imports `packages/obsidian-latent/`.
- `src/core/`, `src/ui/`, `src/adapters/` (every system) and `src/main.ts` must not import it. `src/ui/` and `src/main.ts` reach the API through `src/api/`.
- `eslint-rules/folder-boundaries.mjs` reports those imports, naming this amendment; fixture lines under `tests/fixtures/architecture/` and cases in `tests/architecture-rules.test.cjs` prove that the rule fires for `src/ui/`, `src/adapters/obsidian/` and `src/main.ts` and that `src/api/` may still import the package.

Folded into the table on acceptance; the rows read: `src/ui/` must not import `packages/obsidian-latent/`; `src/adapters/*` must not import it; `src/main.ts` may import everything except static Node built-ins, `electron` and `packages/obsidian-latent/`.
