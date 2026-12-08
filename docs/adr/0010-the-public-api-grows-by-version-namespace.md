# 0010. The public API grows by version namespace

- Status: Accepted (2026-12-08, Christoph at public-api-v1 gate P: "go UPDATE-1, all accepted", 19:46:58Z)
- Date: 2026-12-08
- Capabilities: public-api, mcp-endpoint, query-view (and every capability whose results the API returns: retrieval, vault-index, index-scope)

## Context

Latent exists to be built on: other plugins (Copilot Agents first) use one index per vault through a contract instead of reading a plugin's internals, as consumers of Smart Connections do. A contract is only worth something if it does not break, and other plugins update on their own schedule: a caller may be months older or newer than the Latent it talks to. Each caller bundles its own copy of the `obsidian-latent` helpers, so a class check (`instanceof`) fails across plugins. Results may be serialized (the MCP endpoint, a worker, the Obsidian CLI) and are sent to language models, so they must be plain data and must not carry internals. `public-api-v1` ships the first version; the rules have to hold from its first release on, not from the npm release (L12), or the report guards nothing until then.

## Decision

1. **Versions side by side.** The plugin instance carries `api = { versions: [1], v1 }`. A breaking change ships as `v2` next to `v1` (`versions: [1, 2]`); `v1` stays for at least one plugin major version and six months, and its deprecated calls log one warning per session. Callers ask for a version (`getAPI(app, 1)`).
2. **Within a major version the contract only grows** (minor versions of `apiVersion`, a semver string independent of the plugin version): calls, optional options, optional result fields, `supports()` features and values of open enums may be added. Nothing is renamed, removed or retyped; no meaning or default changes; no optional input becomes required.
3. **The callers' side of the deal**, published in the README ("API stability") and `docs/api.md`: ignore unknown result fields; treat an unknown `state` as not ready and an unknown error code or reason as a failure; check `supports()` before using a feature newer than `1.0`.
4. **Errors by code, not class.** Every rejection is an `Error` named `LatentError` with a stable `code` (open enum) and, for `not-ready`, a `reason`; messages are fixed texts, not contract, and never echo the input. Callers use `isLatentError(e)`.
5. **Plain data only.** Inputs and outputs are JSON values: no class instances, typed arrays, functions or Obsidian objects; no chunk ids, vectors, storage keys or model details. Envelopes, not bare arrays, so fields can be added.
6. **The report is the guard.** The `obsidian-latent` package's types are the contract; `@microsoft/api-extractor` writes `packages/obsidian-latent/etc/obsidian-latent.api.md`, and CI fails on any difference until the report is updated on purpose (`npm run api:report`). Every change to the contract is named in its change's proposal. The conformance suite (L9b) adds the behavioural guard.
7. **Latent's own surfaces use the API.** The query view (L10) and the MCP endpoint (L11) reach the index through `api.v1` (the same object other plugins get), not through core services, so they cannot offer what other plugins cannot rely on, and every capability they need lands in the contract first.

## Alternatives considered

- Hold the API at `0.x` until the npm release (L12): the report would guard nothing while Copilot Agents already builds on it.
- One unversioned `api` object with feature flags only: a breaking change would have no place to go.
- A `window.latent` global (Omnisearch's way): reachable by any script, no version, no cleanup on unload.
- Error classes checked with `instanceof`: fail across plugins, each of which bundles its own copy.
- The query view and the MCP endpoint on core services: faster to build, but they would drift from what other plugins get.

## Consequences

- Every change that touches `src/api/` or `packages/obsidian-latent/` updates the report and names the change in its proposal; review reads the report's diff.
- A field once shipped in v1 stays until v2; adding one needs care (an optional field, documented).
- L10 and L11 may need API additions (as `1.x` minors behind `supports()`) before they can use a new core capability.
- A script that refuses removals within a major, and the deprecation warnings, come when the first deprecation does.
