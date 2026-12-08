# 0009. A section read returns the heading with everything under it

- Status: Accepted (2026-12-08, Christoph at related-and-read gate P: "go UPDATE-1, all accepted", 12:33:52Z)
- Date: 2026-12-08
- Capabilities: retrieval, public-api, mcp-endpoint, query-view

## Context

ADR 0005 says how a section is identified (path, heading texts with ordinals) and that `readSection` re-resolves a locator by that identity and reports `stale`. It does not say **what text** a read returns. The indexed section of `section-index` runs from its heading to the **next heading of any level** (`splitSections`), so a heading with sub-headings is indexed as a short section of its own text and one section per sub-heading; a heading with no body has no indexed section at all.

`related-and-read` (L7b) adds `readSection` as a core call. L9 publishes it in `api.v1`, L11 as the MCP tool `read_section`, L8 adds the outline option on top of it, and consumers store locators and read them later. Within `api.v1` the meaning of a call cannot change (AGENTS.md, "The public API is a contract"), so the extent of the returned text, what is removed from it, and how an excluded note answers are fixed the day L9 ships. Christoph chose the extent at the related-and-read BRIEF (pick 7, 2026-12-08).

## Decision

1. **Extent.** A section read returns the heading line with everything under it, up to the next heading of the same or a higher rank (as many `#` or fewer), or the note's end: the part of the note Obsidian folds under that heading. It is therefore larger than the indexed section whenever the heading has sub-headings, and it exists for a heading with no body of its own. A locator with no heading path returns the whole body; an empty heading path returns the text before the first heading (`not-found` when there is none). Headings are those of Obsidian's metadata cache, so a `#` line inside a code block is not a boundary.
2. **Text boundary.** The text is the Markdown as written, minus the frontmatter and minus comments (`%%…%%` and `<!--…-->`, the same comments the index removes); embeds, links, code and math stay as written; line endings are `\n`. No properties are returned with the text (a later `fields` option may add returnable ones).
3. **Lines.** The returned locator carries the current line range of the returned extent (0-based, inclusive, from the heading line to the last non-blank line). A locator's line range counts as unchanged for `stale` when it equals either the extent's lines or the indexed section's own lines, so a locator from `search` and one from `readSection` both work.
4. **Excluded before not found.** A read of a note that is out of scope or undecided answers `excluded` before the note is read or its headings are looked at, also when no note exists at that path, so a caller cannot learn an excluded note's headings from `not-found`. A path that is not a Markdown note answers `not-found`.
5. **No guessing.** A heading path that is not in the note answers `not-found`; no other section, and no section found by lines, is returned in its place.

## Alternatives considered

- The indexed section's text (up to the next heading of any level) — rejected (pick 7): it cuts a topic short at its first sub-heading, and a heading with no body would have nothing to read.
- The rendered text (embeds resolved, links as their text, as snippets show them) — rejected: a consumer cannot rebuild the Markdown or the links from it, and resolving embeds reads other notes that may be excluded.
- Leaving comments in — rejected: comments are private remarks by convention, and the index already treats them as not part of the note's content.
- Answering `not-found` for an excluded note — rejected: one code for "excluded" and "no such heading" would still let a caller tell them apart by asking for a heading that surely exists (the note's first one) and one that does not.

## Consequences

- L9 maps `readSection` and `SectionText { locator, text, stale, truncated? }` to `api.v1` with this extent; changing it later needs `api.v2` or a new option.
- L8's outline lists every heading of a note; each is readable, also a heading with no body, while `related` for such a heading answers `not-found` (it has no stored vectors of its own).
- L11's `read_section` returns the same text, so an MCP client sees no frontmatter and no comments.
- A long section (a heading with many sub-headings) can be large; `maxChars` (default 20,000) cuts it at a line boundary and says `truncated`.
