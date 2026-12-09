# 0012. Aliases are names, not properties

- Status: Accepted (Christoph, the maintainer, 2026-12-09 20:13:15Z, gate P of find-note-and-outline, D1 "a": "accept ADR 0012 and add the index-scope delta", `cmsg_01JFeYtwwdns7gBVg3jASaW5QfexRWBtAJLeHsZN5CEeXZ`)
- Date: 2026-12-09
- Capabilities: retrieval, public-api, index-scope (the returnable-properties list), and later mcp-endpoint and query-view

## Context

A note's frontmatter `aliases` are stored like any other property, and the index scope has a list "Returnable properties": a property not on it is never returned and never used in a filter (index-scope spec, "Returnable properties"). Until now Latent used aliases only inside the index (the keyword index weighs them as it weighs the title, and the embedded text header holds them), and returned none.

`findNote` (change `find-note-and-outline`) finds a note by a half-remembered name. Obsidian itself treats aliases as names of a note: links resolve to them, the quick switcher matches and shows them, the link suggester offers them. A lookup that ignored aliases would miss the names users give their notes on purpose; a lookup that matched them but did not say which alias matched would leave a caller guessing why a note was found. Christoph decided on 2026-12-09 (find-note-and-outline BRIEF, pick 2, 19:35:19Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5QeufQQcsWkp3TzNAwhKGkR`) that `findNote` always searches aliases and returns the matched alias, whatever the returnable list says. That decision constrains every later surface that finds notes by name (the MCP tool `find_note`, title lookup in the query view), so it is recorded here.

## Decision

1. A note's aliases (frontmatter `aliases`, as Obsidian's `parseFrontMatterAliases` reads them) are **names of the note**, like its title and its path, not properties in the sense of "Indexed properties" and "Returnable properties".
2. A surface that finds notes by name (`findNote` today; the MCP endpoint and the query view when they offer it) matches aliases and may return the alias that matched, also when `aliases` is not on the returnable list.
3. Only aliases get this treatment. Every other frontmatter property follows the returnable list exactly as before; a filter on `aliases` (`where: { property: 'aliases', … }`) still needs `aliases` on the returnable list, and search hits still carry no aliases.
4. The privacy boundary is unchanged: an alias of an excluded or undecided note is never matched, returned or logged, and no alias is ever logged at any level.

## Alternatives considered

- Search aliases only when `aliases` is on the returnable list: consistent with the list, but a default install (empty list) would not find a note by its alias, unlike Obsidian's own quick switcher, and users would have to know an internal setting to get the expected behaviour.
- Search aliases always but never show the matched alias: the caller sees a hit it cannot explain, and the name is only hidden, not protected (the hit already proves the alias matches the query).

## Consequences

- A caller of `findNote` sees aliases of in-scope notes even with an empty returnable list; `docs/api.md` says so, and so does the doc comment of `NoteMatch.alias`.
- A user who keeps something sensitive in an alias of an in-scope note exposes it to callers by name lookup; excluding the note remains the way to keep it private, as for its title and path.
- The index-scope spec says so: its "Returnable properties" requirement names aliases as names of the note, matched and returned by a name lookup whatever the list says, while every other use of `aliases` still follows the list (delta in `find-note-and-outline`).
- The MCP endpoint (L11) and the query view (L10) follow this rule when they find notes by name.
