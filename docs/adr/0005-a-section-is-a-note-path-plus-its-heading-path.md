# 0005. A section is a note path plus its heading path

- Status: Accepted (Christoph, 2026-12-07)
- Date: 2026-12-07
- Capabilities: vault-index, retrieval, public-api, mcp-endpoint, query-view

## Context

Latent indexes sections, and every result points at one (product principle "A contract, not internals": results carry paths, headings and line ranges, never chunk ids, vectors or storage keys; `docs/architecture.md`, "Data identity"). The `section-index` change (L5) builds the first index. Later changes depend on how a section is identified:

- L6 (`index-sync`) persists the index and diffs it against the vault after edits, renames and restarts, so it needs a key that survives a restart and a re-chunking.
- L7 (`retrieval`) answers `readSection(locator)` by finding the section again in the current note, possibly after lines moved.
- L9 (`public-api`) publishes `Locator { path, headings?, lines? }` to other plugins, which may store it; the contract only grows within `api.v1`.

A note can hold two sibling headings with the same text (`## Notes` under each week, or twice under one parent), text before its first heading, and sections longer than the model's limit, which `section-index` splits into parts. Without one rule, L6 might key by line, L7 might re-resolve by the first matching heading, and L9 might publish a locator two sections share.

## Decision

1. **Identity.** A section is identified by the note's vault path (with extension) and its heading path: the texts of its heading and of every heading above it, outermost first. Nothing else is part of the identity: not the line range, not a hash, not a chunk number.
2. **The preamble.** Text before a note's first heading is a section with an empty heading path. A note without headings has exactly that one section, unless its body is empty; a note with an empty body has no section and is still indexed.
3. **Duplicate siblings.** Each heading-path element carries its ordinal among the siblings with the same text under the same parent, in document order, starting at 1. The ordinal is part of the identity; when it is 1 for every element it may be left out wherever the identity is written down (store keys, a published locator), so the common case reads as plain heading texts. Headings are siblings when they have the same nearest enclosing heading of a lower level (a skipped level does not create a parent).
4. **Parts.** A long section split into parts keeps the section's identity; each part adds its part number (1, 2, …). A part is an indexing detail: a result points at the section, and L7 decides how parts are merged into one hit.
5. **Line ranges are hints.** Each section and part records its line range (0-based, inclusive) as of indexing. Consumers use it to scroll; `readSection` re-resolves by path and heading path and reports `stale` when the lines no longer match (L7).
6. **Empty headings.** A heading with no body has no section of its own; it appears only in the heading paths of the sections under it.
7. **Text compared as written.** Heading texts are compared exactly as Obsidian's metadata cache gives them (no case folding, no trimming beyond Obsidian's). Renaming a heading changes the identity of its section and of every section under it.

## Alternatives considered

- Key by line range — rejected: every edit above a section changes it, so L6 would re-embed or lose sections on every edit, and a stored locator would point at the wrong text.
- Key by a content hash — rejected: an edit to the section changes its identity, so a consumer's stored locator breaks on any edit; the hash is kept, but only to tell L6 whether to re-embed.
- An internal chunk id — rejected by the product principle: it would leak across the API and break on re-chunking or a model change.
- Encode duplicates in the heading text (`Notes (2)`) — rejected: it collides with a real heading named `Notes (2)`.
- Merge duplicate siblings into one section — rejected: two different places in the note would share one result and one locator.

## Consequences

- L6 keys persisted sections by path, heading path with ordinals, and part; a heading rename is a delete plus an add.
- L7's `readSection` re-resolves by path, heading texts and ordinals, and uses the line range only as a hint and for `stale`.
- L9's `Locator.headings` carries the heading texts; the ordinals, when any is above 1, need a field of their own in the locator (additive, L9 decides its name). The published locator of the common case stays `{ path, headings, lines }`.
- A heading rename moves the section's identity, which a consumer sees as the old locator answering `not-found` or `stale`; that is the accepted cost of readable locators.
