# 0004. Index scope is decided in one place

- Status: Accepted (Christoph, 2026-12-07)
- Date: 2026-12-07
- Capabilities: index-scope, vault-index, retrieval, public-api, mcp-endpoint, query-view

## Context

Latent's product principle "Private by rule": the user decides what is indexed, and content excluded by the user's rules is never read, embedded, stored, returned or served, by any surface (`openspec/config.yaml`). Indexed content reaches language models through consumers (Copilot Agents first), so a note that slips through one surface is sent to a model and cannot be taken back.

The `index-scope` change adds the user's include and exclude rules (folder, glob, tag, property), Obsidian's "Excluded files" and two property allowlists. Later changes add several surfaces that touch notes: the index and its sync (L5, L6), retrieval and the `links` and `readSection` calls (L7), the public API and its types package (L9), the MCP endpoint (L11) and the query view. If each surface checked scope its own way, the rules would drift (a folder compared case-insensitively here and case-sensitively there, a tag rule forgotten in one call), and a note excluded in the settings could still be returned by one call.

## Decision

1. **One decision.** Whether a note is in scope is decided only by core's index-scope service (`src/core/index-scope/`, `IndexScope.decide`). Every surface that reads, embeds, stores, returns or serves a note asks it and never re-implements a rule, a path check or Obsidian's "Excluded files".
2. **Unknown is out.** A note the service cannot decide yet (its metadata not read, Obsidian's excluded files not readable) is treated as out of scope by every surface.
3. **Leaving scope removes.** A note that leaves scope is removed from the index and from every store derived from it, not hidden at query time. The service announces each change that may move notes (rules, the toggle, Obsidian's list); the index sync diffs and removes.
4. **Excluded is not "not found".** A request for an excluded path (for example `readSection` or `links` with a path) answers with the API's `excluded` error, distinct from `not-found`, and carries no content of that note. The exact error shape is the public API's (L9).
5. **Properties by allowlist.** Only properties named in "Indexed properties" are embedded, and only those in "Returnable properties" are returned by any surface; the service exposes both lists, and no surface returns a property it does not list.

## Alternatives considered

- Each surface filters with a shared helper but its own call sites — rejected: nothing stops a new call from forgetting the check, and the "unknown is out" rule would be re-decided per surface.
- Filter only at query time (keep excluded notes in the index, hide them in results) — rejected: excluded content would be read, embedded and stored, which the constraint forbids, and one missed filter would expose it.
- Answer `not-found` for an excluded path — rejected: callers (and models) would retry or guess other paths; `excluded` tells them the user chose this.

## Consequences

- L5 to L11 depend on `IndexScope` (decide, count, the scope-changed event, the property allowlists) and get no other way to learn scope.
- A rule change costs a re-decision over the vault and removals in the index (L6), not a full rebuild.
- The public API (L9) gains an `excluded` error code; adding it later is additive.
- A bug in the one decision affects every surface at once; it is also fixed at once, and the decision has its own tests.
