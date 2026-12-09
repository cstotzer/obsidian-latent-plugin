# Design: find-note-and-outline

## Context

See proposal.md for why. What exists on `main` at `8b89b1c` (PR 25, `0.13.0`, API `1.0.0`):

- `src/core/retrieval/` holds `SearchService`, `RelatedService`, `SectionReader` and `LinksService`, each with `start()`, a check in `request.ts`, one debug line per call through `logger.forSource('retrieval')`, refusals at debug, failures at warn, and `SearchError` codes with fixed messages. `LinksService` is the model for a call that needs no index: it asks `IndexScope.decide` per note, answers `not-ready` `starting` only before `start()`, and checks every hit with the scope again before returning it (`dropped`).
- `SectionReader.readSection` reads the note through `NoteReader.read`, asks the scope before and after, finds the section with `headingTree` (`src/core/vault-index/sections.ts`: heading path and ordinals per heading, after `checkConsistency`), and returns `{ locator, text, stale, truncated? }`; the locator's `lines` are the extent's (`linesOf`: from the heading to the last non-blank line before the next heading of the same or a higher level). `ReadSectionOptions` has `maxChars` and `signal`.
- `NoteContent` carries `title` (`file.basename`), `aliases` (`parseFrontMatterAliases`) and `headings` (`text`, `level`, `line` from 0, offsets). Aliases feed the keyword index (boost 3) and the embedded text header, whatever the returnable list says. `VaultNotes` gives `markdownPaths`, `facts` (tags and frontmatter from the metadata cache) and `exists`; it never reads note content.
- Nothing in `src/` calls `prepareFuzzySearch`. The installed `obsidian` types (1.16.0) export `prepareFuzzySearch(query): (text) => SearchResult | null` with `SearchResult { score: number; matches: SearchMatches }`; a higher (less negative) score is a better match. Core cannot import `obsidian` (ADR 0001), and the testing entry imports nothing of Obsidian.
- `src/api/latent-v1.ts` runs every call through `answer()` (`API call` debug line, `toLatentError`, unload); `FEATURES` is `search`, `related`, `read-section`, `events`, `link`, `settle`, `scopes`, `links`; `API_VERSION` is `'1.0.0'` (ADR 0011, Accepted). `mapping.ts` maps field by field and adds `link` from the `LinkText` port.
- The fake (`packages/obsidian-latent/src/testing/`) parses notes with its own Markdown model (`markdown.ts`: headings with paths, ordinals, `own` and `extent` lines; frontmatter properties). The conformance fixture has six notes, among them `Notes/Pipeline.md` with `# Week 1`, `## Notes`, `# Week 2`, `## Notes`, `## Notes`, and no aliases. `tests/helpers/obsidian-stub.cjs` already has a `parseFrontMatterAliases`.

All facts the brief listed (section 2) still hold. Local `main` was at `84e71dc` and was fast-forwarded to `origin/main` `8b89b1c` before the branch was cut.

## Goals / Non-Goals

**Goals:**

- One new call and one new read option over two narrow ports, so that core never sees Obsidian and `prepareFuzzySearch` lives in one adapter.
- Every outline entry's locator is exactly the locator a read of that section returns, built by the same code.
- Nothing about `search`, `related`, `links` or a read without `outline` changes.

**Non-Goals:**

- A name index or any cache across calls (Q2).
- `where`, `scope` or a score on `findNote`; fuzzy matching on headings; a nested outline.
- Anything in the query view, the MCP endpoint or Copilot Agents.

## Decisions

### Accepted picks (Christoph, 2026-12-09)

Christoph, 2026-12-09, in the find-note-and-outline BRIEF thread, after asking to go through the important picks one by one (19:29:54Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5FPjKQMJN7BccqggkNhqac2`): pick 1 "a" at 19:31:13Z (`cmsg_01JFeYtwwdns7gBVg3jASaW5X4551QGtWbBrnPM7oH6rF3`, "clearly below the threshold"); pick 2 "a" at 19:35:19Z (`cmsg_01JFeYtwwdns7gBVg3jASaW5QeufQQcsWkp3TzNAwhKGkR`); pick 3 "a" at 19:36:11Z (`cmsg_01JFeYtwwdns7gBVg3jASaW52q1vX5tKDWW2EtuDFpxnnC`); pick 4 "a" at 19:39:01Z (`cmsg_01JFeYtwwdns7gBVg3jASaW5DEmfUPvyv4of8Q55VFDGYD`). Picks 5 to 10 were named routine and kept as recommended, with no objection. They are accepted and not reopened here:

1. **Size.** One change, about 10 to 11 tasks, `0.14.0`, API `1.0.0` (no further split).
2. **Aliases are names.** `findNote` always searches aliases and returns the matched alias, also when `aliases` is not on the returnable-properties list. Recorded in [ADR 0012](../../../docs/adr/0012-aliases-are-names-not-properties.md) (Accepted at gate P, see below), because it constrains the MCP endpoint and the query view too.
3. **Matching.** Obsidian's `prepareFuzzySearch` over title, aliases and path; one hit per note with its best match; best score first, on a tie title before alias before path, then by path; `matchedOn` says which.
4. **Outline entry.** `readSection(locator, { outline: true })` adds the whole note's headings as a flat list of `{ level, heading, line, locator }`, `line` from 0, `locator` ready for `readSection` (heading path, ordinals for repeated names, lines); not cut by `maxChars`.
5. **Options.** `findNote(query, { limit, signal })`, 10 by default, 1 to 50; no `where` or `scope`.
6. **Answer.** `{ results: [{ path, title, link, matchedOn: 'title' | 'alias' | 'path', alias? }] }`, an open enum, no score; no index needed; an empty query is `invalid-argument`.
7. **Privacy and logging.** `IndexScope` asked for every note; excluded and undecided notes in no hit or count; an excluded locator answers `excluded` with or without the outline. Source `retrieval`: one debug line per `findNote` call with counts and the time; the read's line gains the outline flag and count. Source `public-api`: the existing `API call` line for `findNote`. Never a query, path, title, alias or heading.
8. **API, fake, suite.** `supports('find-note')`, `supports('outline')`; additive only; the fixture gains aliases; suite groups for `findNote` and the outline; `docs/api.md` and both API reports.
9. **Out.** UI in "Search notes" (L10), the MCP tools (L11), Kinetic's `vault_find_note`, fuzzy matching on headings.
10. **Release.** No new library or setting; release-worthy `0.14.0`, beta `0.14.0-beta.N` at gate V, light phone check.

The runs file's picks row and the brief agree; no pick differs. The brief expected no ADR; pick 2 is recorded as ADR 0012 because the brief names it as the example of a decision that constrains later surfaces (see Q10).

### Accepted at gate P (Christoph, 2026-12-09)

Christoph, 2026-12-09, in the find-note-and-outline gate P REVIEW thread: D1 "a" at 20:13:15Z (`cmsg_01JFeYtwwdns7gBVg3jASaW5QfexRWBtAJLeHsZN5CEeXZ`): accept ADR 0012 and add the index-scope delta. The routine items (Q1 to Q10 as proposed, no `partial` on `findNote`, `not-ready` `starting` before `start()`) were put to him as kept unless he objected; he did not object. Q1 to Q10 below and the two former open questions are therefore accepted by Christoph on 2026-12-09.

### Q1 (Accepted). The matcher port and what order the suite may assert

A new port `src/core/ports/fuzzy-match.ts`:

```ts
/** Prepares a query once; the matcher answers a score (higher is better) or null for no match. */
export interface FuzzyMatch {
  prepare(query: string): (text: string) => number | null;
}
```

The adapter `src/adapters/obsidian/fuzzy-match.ts` (`ObsidianFuzzyMatch`) calls `prepareFuzzySearch(query)` once per call and returns `result?.score ?? null`. A score only orders the names of one call; it is never returned (pick 6) and never logged. Core (`find-note.ts`) runs the prepared matcher over each candidate's title, aliases and path and keeps, per note, the best name: highest score; between equal scores title, then alias (in frontmatter order), then path. Notes are then sorted by that score (descending), then by the kind (title < alias < path), then by path (code-unit order, as `orderNeighbours` does), and cut at `limit`.

The fake gets its own matcher in the testing entry (no `obsidian`): the query and the name are lower-cased, accents folded as `tokenize` folds them, and spaces in the query ignored; a name matches when the query's characters appear in it in order. Score bands: exact equal name 4, prefix 3, contiguous substring 2, in-order letters 1, minus a small penalty for gaps (`gaps / (name length + 1)`), so an exact title always wins. Its order differs from Obsidian's beyond these bands, which is allowed.

What the **conformance suite** asserts on every backend (both matchers satisfy these): a query equal to a fixture note's title (`Lakehouse`) has that note first with `matchedOn` `title`; a query equal to an alias (`Q3 roadmap`) returns its note with `matchedOn` `alias` and the alias text; a query only a folder matches (`Projects`) returns `Projects/Plan.md` with `matchedOn` `path` and no `alias`; each path at most once; `limit` 1 gives one hit; the excluded note is never returned by its title, alias or folder; plain JSON and exact keys. What **only Latent's own tests** assert (`tests/retrieval-find-note.test.cjs`, over a scripted `FuzzyMatch` fake whose scores the test sets): the full order with ties (title before alias before path, then path), best alias of several, title over an equal alias.

### Q2 (Accepted). Where the names come from, and the cost

A new port `src/core/ports/note-names.ts`:

```ts
export interface NoteName {
  readonly path: string;
  /** The file name without `.md`. */
  readonly title: string;
  /** As Obsidian reads them; empty while the note's metadata is not read yet. */
  readonly aliases: readonly string[];
}
export interface NoteNames {
  /** Every Markdown note of the vault, from Obsidian's file list and metadata cache; no note content. */
  list(): NoteName[];
}
```

The adapter `src/adapters/obsidian/note-names.ts` (`ObsidianNoteNames`) walks `vault.getMarkdownFiles()` once and, per file, takes `file.basename` and `parseFrontMatterAliases(metadataCache.getFileCache(file)?.frontmatter ?? null)`, keeping trimmed non-empty strings. A separate port rather than a fourth `VaultNotes` method keeps the many `VaultNotes` fakes unchanged and keeps "aliases as Obsidian reads them" in an adapter (`parseFrontMatterAliases` is an `obsidian` function).

Per call: one pass over all Markdown notes, `IndexScope.decide(path)` per note before any name is matched (`pending` is out), then the prepared matcher on 2 + aliases names per in-scope note. That is what the quick switcher does on every keystroke; on a vault of 10,000 notes it is a few milliseconds plus `decide` (already done per note by `IndexScope.count`). Nothing is cached across calls, so a rename, a new alias or a new exclude rule is seen by the next call. A note whose metadata is not read yet has no aliases; it is matched on its title and path if the scope lets it through (a tag or property rule leaves it `pending`, so it is out). The answer does not say so (pick 6 fixes the shape `{ results }`; this only happens in the first seconds after start), see Open Questions.

### Q3 (Accepted). Query rules

The query is trimmed; empty after trimming or longer than 1,000 characters (`MAX_QUERY_LENGTH`, the search limit, with the existing `QUERY_TOO_LONG_MESSAGE`) is `invalid-argument`; a non-string query or non-object options too. Case is ignored (both matchers lower-case). An alias that is not a string, or empty after trimming, is dropped by the adapter. `parseFrontMatterAliases` (Obsidian 1.15.1, read from the app bundle in VERIFY-1) reads only the key `aliases`, matched in any case; a list gives one alias per string, a text gives one alias (trimmed, never split at commas), and the singular key `alias` is not read (corrected in UPDATE-2 to match Obsidian, Christoph's go, 2026-12-09). Several matching aliases: the best one; on equal scores the first in the frontmatter. A title and an alias that match equally: the title (`matchedOn` `title`, no `alias`). The path is matched without `.md`, so `Projects/Plan` and not `Projects/Plan.md`; folder names in it find notes by folder.

### Q4 (Accepted). The answer types

Main entry `v1.ts`:

```ts
export type MatchedOn = 'title' | 'alias' | 'path' | (string & {});
export interface FindNoteOptions { readonly limit?: number; readonly signal?: AbortSignal }
export interface NoteMatch {
  readonly path: string; readonly title: string; readonly link: string;
  readonly matchedOn: MatchedOn;
  /** The alias as written; present only when `matchedOn` is `alias`. Shown whatever "Returnable properties" says (ADR 0012). */
  readonly alias?: string;
}
export interface FindNoteResponse { readonly results: readonly NoteMatch[] }
// LatentV1: findNote(query: string, options?: FindNoteOptions): Promise<FindNoteResponse>
```

A hit carries a plain `path`, as a `links` hit does, not a `locator`: it names a note, never a section, and `readSection({ path })` takes it directly. No `partial` (pick 6, and see Open Questions). `link` is `LinkText.linkText(path)`, the same as a search hit of the note at note level.

### Q5 (Accepted). The outline

`SectionReader.resolve` already builds `headingTree(note)` (after `checkConsistency`) for the extent. With `outline: true` it builds the outline from the same tree and the same note, so the text and the outline come from one read:

- one entry per `HeadingNode`, in document order: `level`, `heading` (the last step's text, as Obsidian's cache gives it), `line` (the heading's line, from 0), and `locator` = `{ path, headings: node.headings.map(text), headingOrdinals? (only when some ordinal > 1), lines }`, where `lines` = `linesOf(text, extent of that node)` with `extentOf`'s rule (to the next heading of the same or a higher level). This is exactly the locator a read of that section returns (`run()` builds it the same way), so the entry reads back with `stale` false and an equal locator. The locator-building code is shared, not copied.
- The text before the first heading gets no entry (it is not a heading; a caller reads it with `headings: []`). A note without headings has `outline: []`.
- Headings inside code blocks or frontmatter: none, because Obsidian's cache does not list them and the read uses the cache (ADR 0005, ADR 0009).
- A heading with nothing under it still gets an entry; reading it returns its heading line (the read finds sections by `headingTree`, not by `splitSections`).
- Not cut by `maxChars` and not limited in length (a note's headings are short; a note with thousands of headings is the caller's to page through).
- Present only when `outline: true`. `outline: false` or absent answers exactly as today. Any other value is `invalid-argument`.
- If the named section is not found (`not-found`), the read fails as today; no outline is returned.

Types: core `ReadSectionOptions.outline?: boolean`, `ReadSectionRequest.outline: boolean`, `SectionText.outline?: OutlineEntry[]`; main entry `ReadSectionOptions.outline?: boolean`, `OutlineEntry { readonly level: number; readonly heading: string; readonly line: number; readonly locator: Locator }`, `SectionText.outline?: readonly OutlineEntry[]` (doc comment: check `supports('outline')` first). `mapSection` maps each entry field by field through `mapLocator`.

### Q6 (Accepted). Errors

- `findNote`: `invalid-argument` for a bad query, `limit` (not an integer in 1 to 50) or options; `aborted` (checked before and after the pass and between notes every few hundred); `not-ready` reason `starting` before `start()` (as `links` and the read do: before the layout is ready Obsidian's file list may be incomplete), and **never `not-ready` otherwise** (it answers what the metadata cache knows); `internal` for anything unexpected, logged at warn. Never `excluded` or `not-found`: a lookup that finds nothing answers `{ results: [] }`.
- The read with `outline`: unchanged codes; `invalid-argument` for an `outline` that is not a boolean; `excluded` for an excluded or undecided note with or without `outline` (the scope check runs before the read, as now); `not-ready` `loading` when the cache does not match the text, as now.

### Q7 (Accepted). Fake and suite

- Fixture (`testing/fixture.ts`): `Projects/Plan.md` gains `aliases: [Q3 roadmap]` in its frontmatter, `Private/Secret.md` gains frontmatter with `aliases: [Passwords]`. Neither adds a word a search case depends on (the alias goes into the keyword index header on Latent's backend; the suite's search cases use `Lakehouse`, `pipeline` and `zebrafinch`; checked again in APPLY by running the suite). `aliases` is not added to `returnableProperties`, so the suite proves pick 2.
- The fake (`testing/fake.ts`, `markdown.ts`, `requests.ts`): aliases from the parsed frontmatter as Obsidian 1.15.1 reads them (the key `aliases` in any case, the first such key in frontmatter order; each string of a list, or a text as one alias, trimmed and never split at commas; non-strings and blanks dropped; `alias` not read; corrected in UPDATE-2 to match Obsidian, Christoph's go, 2026-12-09); `findNote` with `checkFindNote` (the same refusals and messages as Latent); its matcher (Q1); `failNext` and `unload` as for every call; `readSection` with `outline` from its own `headings` (`path`, `level`, `extent` lines), each locator read back by its own `readSection`. No new option or control.
- Suite (`testing/conformance.ts`): gaps `find-note` and `outline`; group `find-note` (the cases of Q1 plus `invalid-argument` for `''`, 1,001 characters, `limit` 0/51/1.5) and group `outline` (whole note from the `Week 1` locator: five entries in order; the last has ordinals `[1, 2]`; every entry's locator reads back with `stale` false and its text starts with `#`; no `outline` key without the option; `excluded` for `Private/Secret.md` with `outline: true`). The suite reaches the excluded note on Latent's backend through the fixture's exclude rule (`folder: Private`), as the other privacy cases do; no case needs `control`.
- Latent's backend (`tests/helpers/conformance-backend.cjs`): a `FindNoteService` over the real `ObsidianNoteNames` and `ObsidianFuzzyMatch` adapters on a fake app built from the fixture's files; `tests/helpers/obsidian-stub.cjs` gains a stand-in `prepareFuzzySearch` (in-order letters, a score that ranks exact over prefix over the rest), which the adapter test also uses; its `parseFrontMatterAliases` stand-in follows the same alias rule as the fake (key `aliases` in any case, a text as one alias, `alias` not read).
- `tests/api-conformance-catches.test.cjs` gains a backend whose `findNote` returns the excluded note for its alias (the case fails naming it) and one with `supports('find-note')` and `supports('outline')` false listing both as unsupported (skipped with the reason).

### Q8 (Accepted). Spec

- `retrieval`: ADDED "A note is found by its name", "A found note says which name matched", "Found notes are ordered by how well a name matches", "Aliases are searched and shown whatever the returnable properties say", "A find-note call returns at most the asked number of notes", "Finding a note needs no index", "Excluded or undecided notes are never found", "An invalid find-note request is refused", "A find-note call can be stopped and fails with a stable code", "Find-note calls log counts and times", "A section read can list the note's headings", "An outline entry's locator reads its section back", "The outline is whole and present only when asked". MODIFIED "An excluded note is never read" (with or without the outline; the existing scenario kept, one added), "An invalid related or read request is refused" (`outline`; scenario kept, one added), "Section reads log counts and times" (outline flag and count; scenario kept, one added).
- `index-scope`: MODIFIED "Property allowlists say which properties may be embedded and returned" (one added sentence: aliases are names, matched and returned by a name lookup whatever "Returnable properties" says, ADR 0012; the text tightened to stay under the validator's length limit, meaning unchanged; both scenarios kept, "Aliases in a name lookup" added, which also shows that a search hit and a filter still follow the list).
- `public-api`: ADDED "Find note answers through the API as in core", "A find-note answer has a fixed shape", "The outline is read through the API as in core", "The fake finds notes", "The fake lists outlines", "The conformance suite checks find note", "The conformance suite checks the outline". MODIFIED "The API says what it supports" (the two features; the scenario that used `supports('outline')` as an unknown feature now uses `heading-search`; all other scenarios kept, one added) and "API calls are logged without content" (titles and aliases named; every scenario kept, `findNote` added).

### Q9 (Accepted). Docs

- `docs/api.md`: a section "Find a note" (example: `if (v1.supports('find-note')) { const { results } = await v1.findNote('q3 roadmap'); }` with a hit `{ path: 'Projects/Plan.md', title: 'Plan', link: 'Plan', matchedOn: 'alias', alias: 'Q3 roadmap' }`, then `readSection({ path: hit.path }, { outline: true })` and `readSection(outline[1].locator)`), the order rules, aliases shown whatever the returnable list says (ADR 0012), no score, works without the index, `matchedOn` is an open enum; the `outline` option in "Read a section" with `supports('outline')`; both feature names in the `supports()` list; the fake's aliases from frontmatter.
- `AGENTS.md`: status line with `find-note-and-outline`; a pitfall line: `prepareFuzzySearch` only in `src/adapters/obsidian/fuzzy-match.ts` and `parseFrontMatterAliases` for name lookup only in `src/adapters/obsidian/note-names.ts`, re-checked after an Obsidian update with `tests/obsidian-fuzzy-match.test.cjs`, `tests/obsidian-note-names.test.cjs` and a look in the dev vault (the first `findNote` hit equals the quick switcher's first suggestion for the same text); aliases are names (ADR 0012); never a query, title or alias in a log.
- `docs/architecture.md`: the two ports and adapters, `find-note.ts` in the retrieval table, the API row, `main.ts`'s wiring, the "Today" line.

### Q10 (Accepted). ADR 0012

Pick 2 affects more than one capability (retrieval, public-api, the meaning of index-scope's returnable list) and constrains the MCP endpoint and the query view, so it is drafted as [ADR 0012](../../../docs/adr/0012-aliases-are-names-not-properties.md), accepted by Christoph, the maintainer, on 2026-12-09 (gate P, D1 "a"). It does not contradict an accepted ADR. The index-scope spec says so too: a delta to its returnable-properties requirement (Q8), chosen at gate P over leaving the spec unchanged.

### Where the code goes

| Folder | File | What |
| --- | --- | --- |
| `src/core/ports/` | `fuzzy-match.ts` (new) | `FuzzyMatch` (Q1) |
| `src/core/ports/` | `note-names.ts` (new) | `NoteName`, `NoteNames` (Q2) |
| `src/adapters/obsidian/` | `fuzzy-match.ts` (new) | `ObsidianFuzzyMatch` over `prepareFuzzySearch`; logs nothing |
| `src/adapters/obsidian/` | `note-names.ts` (new) | `ObsidianNoteNames` over `getMarkdownFiles`, `getFileCache`, `parseFrontMatterAliases`; logs nothing |
| `src/core/retrieval/` | `find-note.ts` (new) | `FindNoteService` (`start()`, `findNote()`), `orderMatches` |
| `src/core/retrieval/` | `request.ts` | `validateFindNote`, `FindNoteOptions`, `FindNoteRequest`, `DEFAULT_FIND_LIMIT = 10`, `MAX_FIND_LIMIT = 50`; `outline` in `validateReadSection` |
| `src/core/retrieval/` | `read-section.ts` | `OutlineEntry`, the outline, the shared locator builder, two more fields on the debug line |
| `src/api/` | `latent-v1.ts`, `mapping.ts` | `findNote`, `FEATURES` + `find-note`, `outline`; `mapFindNote`, outline in `mapSection` |
| `src/` | `main.ts` | one `ObsidianFuzzyMatch`, one `ObsidianNoteNames(this.app)`, one `FindNoteService` (scope, names, matcher, `now`, `logger.forSource('retrieval')`), started with the others |
| `packages/obsidian-latent/src/` | `v1.ts`, `index.ts`, `testing/*` | types (Q4, Q5), fake, fixture, suite (Q7) |

No new top-level `src/` folder, so no new lint block. Nothing under `src/adapters/desktop/`.

### Libraries

| Library | Decision | Why |
| --- | --- | --- |
| Obsidian's `prepareFuzzySearch` | **Chosen** (pick 3) | Ships with `obsidian`, is the quick switcher's matcher, so results match what users see; no bundle cost |
| Obsidian's `prepareSimpleSearch` | Rejected (pick 3) | Needs every word, finds no typo or abbreviation |
| `fuse.js`, an `fzf` port | Rejected | A second fuzzy matcher with a different order than the quick switcher, plus bundle size; the fake needs only a simple matcher of its own |
| `minisearch` fuzzy option | Rejected | It is the keyword index's, built for content terms; names need no index and no tokenizing |

No dependency is added.

### Log points

| Source | Level | Text | Details | Redaction |
| --- | --- | --- | --- | --- |
| `retrieval` | debug | `Find note` | `limit`, `candidates` (in-scope notes), `hits`, `matched: { title, alias, path }`, `dropped`, `ms` | counts only; never the query, a path, a title or an alias |
| `retrieval` | debug | `Find note refused` | `code`, `reason` (only `not-ready`) | no input |
| `retrieval` | warn | `Find note failed` | `code`, `kind` (the error's name) | no message, no input |
| `retrieval` | debug | `Section read` (changed) | adds `outline` (boolean), `entries` (count) | never a heading |
| `public-api` | debug | `API call` (existing) | `call: 'findNote'`, `ms`, `results` or `code`/`reason` | as today |

Logged where the call ends or its error is translated, as the links call does. The adapters log nothing. Excluded notes are not counted in `candidates` (a count of in-scope notes only), so the line reveals nothing about excluded ones.

### Platforms

Both ports and adapters use only `obsidian` functions available on desktop and mobile; no Node or Electron API. Same behaviour on Windows, macOS, Linux, iOS and Android; paths are vault paths with `/`.

## Risks / Trade-offs

- [`prepareFuzzySearch`'s score scale is undocumented] → Core only compares scores within one call and never returns one; the adapter test pins the shape (`{ score: number, matches }` or `null`); AGENTS.md says to re-check after an Obsidian update.
- [The fake's order differs from Obsidian's] → The suite asserts only order properties both matchers satisfy (Q1); Latent's own tests pin the rest against a scripted matcher.
- [Aliases visible with an empty returnable list] → Decided by Christoph (pick 2), recorded in ADR 0012; aliases of excluded notes are never matched.
- [A pass over every note per call on a huge vault] → Linear, no I/O, the quick switcher's own cost; measured in the debug line (`ms`). A cache can be added later without a contract change.
- [Fixture aliases change keyword scores on Latent's backend] → The suite's search cases do not use the alias words; APPLY runs the whole suite after the fixture change.

## Migration Plan

None: no setting, no stored data, no index format change (`CHUNKER_VERSION` and `FORMAT_VERSION` unchanged). Rollback is reverting the change.

## Evidence

Facts checked on 2026-12-09:

- `origin/main` at `8b89b1c` (PR 25, `0.13.0`); local `main` was at `84e71dc` and was fast-forwarded; `feat/find-note-and-outline` cut from `8b89b1c`; no open PR, no such branch before.
- `node_modules/obsidian/obsidian.d.ts`: `export function prepareFuzzySearch(query: string): (text: string) => SearchResult | null;` and `interface SearchResult { score: number; matches: SearchMatches }`.
- `grep prepareFuzzySearch src/` finds nothing.
- `src/adapters/obsidian/note-reader.ts`: `aliases: parseFrontMatterAliases(frontmatter) ?? []`, `title: file.basename`.
- `src/core/retrieval/read-section.ts`: `run()` builds the returned locator from `headings` (texts, ordinals only when one is > 1) and `linesOf(text, extentOf(...))`.
- `src/api/latent-v1.ts`: `FEATURES` has eight names, `API_VERSION = '1.0.0'`.
- `openspec/specs/public-api/spec.md`, "The API says what it supports": the scenario "A feature of a later version" uses `supports('outline')` and must change.
- `tests/helpers/obsidian-stub.cjs` has `parseFrontMatterAliases`, no `prepareFuzzySearch`.
- Obsidian 1.15.1's `parseFrontMatterAliases`, read from the app bundle in VERIFY-1 (2026-12-09): `D2(o,/^aliases$/i)` (the key `aliases` in any case), a string → `[e.trim()]` (one alias, not split at commas); the key `alias` is never read.

Requirement → test:

| Requirement | Test |
| --- | --- |
| A note is found by its name; ordered; aliases whatever the returnable list | `tests/retrieval-find-note.test.cjs` (scripted matcher), suite group `find-note` |
| At most the asked number; invalid request refused | `tests/retrieval-request.test.cjs`, `tests/retrieval-find-note.test.cjs`, suite |
| Needs no index | `tests/retrieval-find-note.test.cjs` (no store, no keyword index, no embedder in its deps) |
| Excluded or undecided never found (also between match and return) | `tests/retrieval-find-note.test.cjs`, suite, `tests/api-conformance-catches.test.cjs` |
| Stopped, stable codes, `starting` | `tests/retrieval-find-note.test.cjs` |
| Find-note logs | `tests/retrieval-find-note.test.cjs` (recording log: source, level, counts, no query, path, title or alias) |
| Section read lists the headings; excluded with outline; invalid `outline`; read log | `tests/retrieval-read-section.test.cjs`, `tests/retrieval-request.test.cjs`, suite group `outline` |
| Through the API: shape, features, plain data, unload, log line | `tests/api-v1.test.cjs` |
| The fake finds notes and lists outlines | `tests/api-fake.test.cjs`, `tests/api-fake-requests.test.cjs` |
| The adapters | `tests/obsidian-fuzzy-match.test.cjs`, `tests/obsidian-note-names.test.cjs` |
| Contract only grows | `npm run api:check` (report diffs read and committed) |

## Open Questions

None. Both former open questions were accepted by Christoph on 2026-12-09 at gate P (kept as proposed, no objection):

- No `partial` flag on `findNote` (pick 6's shape): in the first seconds after start, a note whose metadata Obsidian has not read yet is found by title and path only. Left out; an optional `partial` can be added later without breaking anyone.
- `not-ready` `starting` before `start()` (Q6) where the brief expected "never": for consistency with `links` and the read, and because Obsidian's file list may be incomplete before the layout is ready.

## Findings (for the report, not filed as gaps)

- The index-scope spec's "Returnable properties" sentence ("A property not in a list SHALL NOT be used for that purpose") could have been read as forbidding aliases in name lookup; ADR 0012 explains why it does not apply. Fixed in this change: ADR 0012 accepted and the index-scope delta added (gate P, D1 "a").
- VERIFY-1 W1: the plan said a comma text is split into aliases and the fake and test stub followed that (the stub also read `alias`), while Obsidian 1.15.1 keeps a text as one alias and reads only `aliases` in any case. Fixed by UPDATE-2 (Q3, Q7, public-api "The fake finds notes", tasks 1.1, 4.1, new 4.3).
- L11 (MCP `find_note`, `outline`) and L10 (title lookup in "Search notes") should follow ADR 0012 and reuse `FindNoteService`.
