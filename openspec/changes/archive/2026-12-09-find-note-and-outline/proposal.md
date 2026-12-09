# Proposal: find-note-and-outline

## Why

A client outside Obsidian (an MCP client, an agent of Copilot Agents) has no link resolver and no headings. It knows "the Q3 plan" or an alias, not `Projects/2026/Q3 Plan.md`, and before `readSection` it needs the note's headings to pick a section. Inside Obsidian the quick switcher solves the first and the metadata cache the second, but a caller that reads either itself sees every note, excluded ones included, and would have to re-implement Latent's index scope. **`findNote`** and the **outline** of `readSection` answer both inside the user's index scope, with no index needed, so they work from the first minute and on every device. `search` stays the question "what is about this"; `findNote` is "which note is called this".

This change is L8b of the roadmap: the second half of L8, split at the link-graph brief (Christoph, 2026-12-09). `link-graph` (L8a, `links`) merged as PR 25 (`0.13.0`).

## What Changes

- A new call **`findNote(query, { limit?, signal? })`** finds notes by a half-remembered name. It matches the query with Obsidian's quick switcher matcher (`prepareFuzzySearch`) against each in-scope Markdown note's **title** (file name without `.md`), its **aliases** (frontmatter `aliases`, as Obsidian parses them) and its **path** (without `.md`).
- **One hit per note**, with its best match; best score first, on a tie title before alias before path, then by path. At most `limit` hits (10 by default, 1 to 50).
- **A hit** has `path`, `title`, `link` (Obsidian's link text, as on every hit), `matchedOn` (`'title' | 'alias' | 'path'`, an open enum) and `alias` (the alias that matched, only when `matchedOn` is `alias`). **No score.**
- **Aliases are names**: they are always searched and returned, also when `aliases` is not on the returnable-properties list, because Obsidian treats them as names of the note (links resolve to them, the quick switcher shows them). Recorded in [ADR 0012](../../../docs/adr/0012-aliases-are-names-not-properties.md) (Accepted), and the index-scope spec says so.
- **No index needed.** `findNote` works while the index builds, without the model and on every device; it answers from Obsidian's file list and metadata cache. An empty or too long query (over 1,000 characters) is `invalid-argument`.
- **Outline.** `readSection(locator, { outline: true })` adds `outline`: the headings of the **whole note** (also when the locator names one section), in document order, never cut by `maxChars`. Each entry is `{ level, heading, line, locator }` in a flat list: `line` from 0, and `locator` the section's ready locator (path, heading path, `headingOrdinals` where a heading name repeats, lines), the one a read of that section returns, so `readSection` accepts it as it is.
- **Privacy.** `findNote` asks the index scope about every note before its names are matched (`pending` is out) and again before a hit is returned; excluded and undecided notes appear in no hit. A read of an excluded or undecided note answers `excluded`, with or without `outline`.
- **Detection.** Callers detect the two with **`supports('find-note')`** and **`supports('outline')`**. `apiVersion` stays `1.0.0`.
- **Test tools.** The fake answers `findNote` and the outline with its own matcher; the fixture gains aliases; the conformance suite gains a find-note group and an outline group.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `retrieval`: finding a note by name (what is matched, order, aliases as names, limit, privacy, errors, works without the index, log line) and the outline of a section read (whole note, entries and their locators, not cut, privacy, log line).
- `index-scope`: the returnable-properties requirement says that a note's aliases are names, matched and returned by a name lookup whatever "Returnable properties" says (ADR 0012); every other use of `aliases` still follows the list.
- `public-api`: `findNote` and the outline through the API, the features `find-note` and `outline`, the `API call` line for `findNote`, the fake's `findNote` and outline, and the suite's find-note and outline cases.

## Public API (additive)

Main entry (`obsidian-latent`, report `etc/obsidian-latent.api.md`):

- `LatentV1.findNote(query: string, options?: FindNoteOptions): Promise<FindNoteResponse>` (new call)
- `FindNoteOptions { limit?; signal? }` (new type)
- `FindNoteResponse { results }` (new type)
- `NoteMatch { path; title; link; matchedOn; alias? }` (new type)
- `MatchedOn = 'title' | 'alias' | 'path' | (string & {})` (new type, an open enum)
- `ReadSectionOptions.outline?: boolean` (new optional option)
- `SectionText.outline?: readonly OutlineEntry[]` (new optional result field, present only when asked)
- `OutlineEntry { level; heading; line; locator }` (new type)
- `Feature` gains `'find-note'` and `'outline'` (values of an open enum)

Testing entry (`obsidian-latent/testing`, report `etc/obsidian-latent-testing.api.md`):

- `ConformanceGap` gains `'find-note'` and `'outline'` (new values)
- The new main-entry types re-exported
- No new fake option or control: the fake reads aliases from the notes' frontmatter, as it reads properties now.

All additive: no name is renamed, removed or retyped, no meaning or default changes, and no existing call behaves differently (a read without `outline` answers exactly as before). **`apiVersion` stays `1.0.0`** ([ADR 0011](../../../docs/adr/0011-api-version-stays-1-0-0-until-latent-1-0-0.md)); the roadmap's "API `1.1.0`" is superseded by it. One existing spec scenario uses `supports('outline')` as an example of an unknown feature; it changes to another name.

## Settings

None. No stored key is added, renamed or removed; `SETTINGS_VERSION` stays 1.

## Log output

- `retrieval`, debug: one `Find note` line per call with `limit`, the number of candidates (in-scope notes), hits returned, hits per `matchedOn`, hits dropped by the last scope check, and the time.
- `retrieval`, debug: `Find note refused` with the code (and the `not-ready` reason); warn: `Find note failed` with the code and the error's kind, as the related, read and links calls do.
- `retrieval`, debug: the existing `Section read` line gains `outline` (asked or not) and `entries` (the outline's length, 0 when not asked).
- `public-api`, debug: the existing `API call` line for `call: 'findNote'` with the count `results` (or its error code); `readSection`'s line is unchanged.

Never a query, a path, a title, an alias or a heading, at any level. The new adapters log nothing of their own.

## Out of scope

- `where` and `scope` on `findNote`, and a score on its hits (additive later).
- Fuzzy matching on headings; a nested outline tree; an outline call of its own.
- Title lookup in "Search notes" (the query view, L10); the MCP tools `find_note` and `outline` (L11); publishing the package (L12); Copilot Agents' `vault_find_note`.
- Any `apiVersion` change, and any change to existing calls, options, fields, codes or defaults; the index scope's rules and the returnable-properties list (beyond the sentence on aliases, ADR 0012).

## Known gaps

Fixes, partly fixes or finds none of the open known gaps. Findings that are not fixed here are reported with the change, not filed as gaps.

## Impact

- Code: `src/core/ports/fuzzy-match.ts` and `src/core/ports/note-names.ts` (new ports), `src/adapters/obsidian/fuzzy-match.ts` and `src/adapters/obsidian/note-names.ts` (new adapters), `src/core/retrieval/find-note.ts` (new service), `src/core/retrieval/request.ts` (`validateFindNote`, `outline` in `validateReadSection`), `src/core/retrieval/read-section.ts` (the outline), `src/api/latent-v1.ts`, `src/api/mapping.ts`, `src/main.ts` (wiring); `packages/obsidian-latent/src/v1.ts`, `index.ts`, `testing/fake.ts`, `testing/markdown.ts`, `testing/requests.ts`, `testing/fixture.ts`, `testing/conformance.ts`, `testing/index.ts`; both API reports; `tests/helpers/conformance-backend.cjs`, `tests/helpers/obsidian-stub.cjs`.
- Docs: `docs/api.md`, `AGENTS.md`, `docs/architecture.md`; ADR 0012 Accepted.
- No dependency, no setting, no migration; release-worthy (changes `main.js`): `0.14.0` at ARCHIVE, the BRAT beta `0.14.0-beta.N` cut at gate V.
