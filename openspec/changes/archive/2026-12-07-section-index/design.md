# Design: section-index

## Context

See proposal.md for why. What exists (`origin/main` at `f114667`, `0.3.0`):

- `index-scope` (ADR 0004): `IndexScope` in `src/core/index-scope/scope.ts` with `decide(path)`, `decideFacts(facts)`, `count()` (`inScope`, `total`, `pending`), `properties()` (lower-cased `indexed` and `returnable` sets) and `subscribe(listener)` for `changed` `{ cause: 'rules' | 'obsidian-excluded-files' | 'properties' }`. A decision is `pending` exactly when it needs metadata Obsidian has not read. The `VaultNotes` port (`markdownPaths()`, `facts(path)`) reads only the metadata cache, never a note's text, and says so in its header.
- `embedding-model`: the `Embedder` port (`load(entry)`, `embed(texts, { maxTokens })` returning `vectors`, `tokens` per text and `ms`), the worker host with limits of 180 s per load and 60 s per batch, `DEFAULT_MODEL` (384 dimensions, `maxTokens` 512, CLS pooling, normalized, empty `passagePrefix`), `ModelDownloads` (state `ready` when every file is stored; `refresh()` reads the cache), the `Sha256Factory` port over `@noble/hashes`. The self-test measured 9.2 sections/s at 256 tokens on desktop with 4 threads.
- Settings: groups ordered by `TabGroupInfo.order` ("Embedding model" 100, "Index scope" 200, "Diagnostics" 900); a group subscribes through `onShow` (Obsidian bypasses `display()` of a declarative tab); `SettingsContext` is all a group may use. One call-to-action per group.
- Logging: `logger.forSource(...)`; redaction replaces the values under `content`, `text`, `body`, `snippet`, `excerpt`, `markdown`, `chunk`, `passage`, `query` with their length (a guard, not a licence to log them).
- The lint block `src/core/**/*.ts` covers any new core folder; `src/ui/**/*.ts` any new UI folder. Core may use web globals such as `TextEncoder` (only Node globals are banned).
- Obsidian (`obsidian.d.ts` 1.16.0, see Evidence): `CachedMetadata.headings` (`heading`, `level` 1–6, `position`), `sections` (`type`: `heading`, `paragraph`, `list`, `code`, `table`, `blockquote`, `callout`, `html`, `yaml`, …, with `position`), `frontmatter`, `frontmatterPosition`, `tags`; `getAllTags(cache)`, `parseFrontMatterAliases(frontmatter)`, `Vault.cachedRead(file)`, `MetadataCache.on('resolved')` (fired when all files are resolved, and again after later changes), `Workspace.onLayoutReady`. `Pos` has `start`/`end` `Loc` with `line` (0-based), `col`, `offset`.

## Goals / Non-Goals

**Goals:** the chunker, the embedded text and the hash as pure core; an in-memory store with a contract L6 can persist; a build run that asks the scope before every read, skips undecided notes, batches, cancels and refuses without the model; the scope-change reaction; a status shaped like the API sketch's `IndexStatus`; the "Index" group, the command and a progress notice; log points; ADR 0005 (Accepted at gate P, 2026-12-07); docs.

**Non-Goals:** reading or embedding outside a build; any persistence; vault events (`modify`, `rename`, `delete`, metadata `changed`); search or any reader of the store (L7); mapping the status to `api.v1` (L9); a setting for the budget or the header.

## Accepted picks

Christoph accepted these twelve picks on 2026-12-07 ("Christoph, 2026-12-07, section-index BRIEF thread": typed "Go with all as recommended" at 11:06:11Z). Every fact behind them was re-checked at PROPOSE (Evidence); none changed.

| # | Pick | Where it lands |
|---|---|---|
| 1 | One change of about 14 tasks; split into `section-chunking` and `section-index` above 15 | 14 tasks, no split |
| 2 | No chunking library: Obsidian's metadata cache and `cachedRead`; `@langchain/textsplitters`, `chonkie`, `mdast-util-from-markdown`, `markdown-it` rejected | D2, Libraries |
| 3 | A section per heading H1–H6; preamble without heading path; no frontmatter; empty headings only in paths; ordinals for duplicate siblings; no merging | D2, ADR 0005 |
| 4 | Long sections split at block boundaries by a character budget estimated in core and measured; cut texts counted at debug; exact token counts rejected; one over-budget block not split | D3 (Q1) |
| 5 | Embedded text: header with title, aliases, tags, heading path, only "Indexed properties"; light cleanup; never logged | D4 (Q2) |
| 6 | SHA-256 of the embedded text through the `Sha256Factory` port; Web Crypto and FNV/`xxhash-wasm` rejected | D5 |
| 7 | In-memory store in core, flat `Float32Array`, contract L6 can persist, no vector library | D7 (Q4) |
| 8 | By hand only (button and command, desktop and phone); waits for the metadata cache; scope before read; `pending` skipped and counted; batches; cancel; refuses without the model, never downloads | D8 (Q5) |
| 9 | Scope change: removal at once, running build cancelled, entered notes wait, status counts them; L6 before L7 | D9 |
| 10 | Core status shaped like `IndexStatus` with an event; group "Index" at 300 with a status line, "Build index" (CTA) and "Cancel"; progress notice; no settings, no migration | D10 (Q6) |
| 11 | Logging under `vault-index`: counts at info, failures at warn, paths of failed notes at debug, out-of-scope notes only as counts, no text | D11 |
| 12 | ADR 0005 Proposed; German/English fixture and about 5 German dev-vault notes at VERIFY; `0.4.0` and `0.4.0-beta.1` at ARCHIVE | ADR 0005 (accepted by Christoph on 2026-12-07, gate P), D12, tasks 6.1, 6.2 |

## Decisions

Status: D1 to D12 carry out the accepted picks. Where a decision settles one of the brief's open questions (Q1 to Q7), it gives the pick and its reasons; Christoph accepted Q1 to Q7 as proposed and ADR 0005 on 2026-12-07 at section-index gate P ("Accept all incl. ADR 0005", 13:53:29Z), together with the gate P findings applied in UPDATE-1. Those decisions are marked "accepted by Christoph on 2026-12-07". ADR 0005 is **Accepted**. UPDATE-3 applied the gate V findings of VERIFY-1 (D2 steps 2, 5 and 7: setext and indented headings; D4: an unclosed `%%`; D11: the detail `inputLength`; D8: one sentence on what a build removes); Christoph gave the go for them on 2026-12-07 at section-index gate V ("Go UPDATE-3", 15:14:48Z). ADR 0005 is unchanged by them (it does not say how a heading is written). UPDATE-4 applied the gate V findings of VERIFY-2 to D4 (W1: comments follow the cache's `comment` blocks, an inline `%%` pairs only inside its block; W2: `math` blocks untouched like code); Christoph gave the go on 2026-12-07 at section-index gate V ("Run update 4", 15:49:56Z). ADR 0005 is unchanged by them.

### D1. Folders, ports and files (Q3 for the port) — accepted by Christoph on 2026-12-07

New core folder `src/core/vault-index/` (capability name), covered by the existing `src/core/**` lint block; no new lint block or fixture (the architecture fixtures already prove a nested core folder). New UI folder `src/ui/vault-index/`, covered by `src/ui/**`.

| File | Holds |
|---|---|
| `src/core/vault-index/sections.ts` | `splitSections(note)`: boundaries, heading paths with ordinals, line ranges, block list per section (D2) |
| `src/core/vault-index/parts.ts` | `CHAR_BUDGET`, `HEADER_CAP`, `splitParts(section, header)` (D3) |
| `src/core/vault-index/embedded-text.ts` | `composeHeader(note, headingPath, indexed)`, `cleanBody(text)`, `formatPropertyValue(value)` (D4) |
| `src/core/vault-index/hash.ts` | `textHash(text, sha256)` over `TextEncoder` and the `Sha256Factory` port (D5) |
| `src/core/vault-index/store.ts` | `SectionStore` (the contract) and `MemorySectionStore` (D7) |
| `src/core/vault-index/status.ts` | `IndexStatus`, `IndexState`, `IndexErrorCode`, `RunSummary` (D10) |
| `src/core/vault-index/status-message.ts` | the texts of the status line and the notice (pure, like `download-message.ts`) |
| `src/core/vault-index/vault-index.ts` | `VaultIndex`, the one service: `build()`, `cancel()`, `status()`, `subscribe()`, `refreshNotIndexed()`, `METADATA_WAIT_MS` (30 s), the scope reaction, the log points (D8, D9, D11) |
| `src/core/vault-index/settings.ts` | `vaultIndexTabGroup` (`vault-index`, "Index", 300); no section (D10) |
| `src/core/ports/note-reader.ts` | `NoteReader` (below) |
| `src/adapters/obsidian/note-reader.ts` | `ObsidianNoteReader` over `vault.getAbstractFileByPath`, `cachedRead`, `metadataCache.getFileCache`, `getAllTags`, `parseFrontMatterAliases`, `metadataCache.on('resolved')`, `workspace.onLayoutReady` |
| `src/ui/settings/vault-index-group.ts` | the group (D10) |
| `src/ui/vault-index/build-notice.ts` | the progress notice (D10) |

**Q3 pick: a new port `NoteReader`, not an extension of `VaultNotes`.** `VaultNotes` is the scope's port and promises "no note content"; mixing a text read into it would make every scope fake carry text and blur the one place that may read text. `NoteReader` is used only by `VaultIndex`, after the scope said yes.

```ts
export interface NoteHeading { readonly text: string; readonly level: number; readonly line: number; readonly offset: number; readonly endOffset: number }
export interface NoteBlock { readonly type: string; readonly startLine: number; readonly endLine: number; readonly startOffset: number; readonly endOffset: number }
export interface NoteContent {
  readonly path: string;
  readonly title: string;                       // TFile.basename
  readonly aliases: readonly string[];          // parseFrontMatterAliases
  readonly tags: readonly string[];             // getAllTags, '#' kept as Obsidian gives them
  readonly frontmatter: Readonly<Record<string, unknown>> | null;
  readonly text: string;                        // cachedRead
  readonly headings: readonly NoteHeading[];    // from cache.headings, document order
  readonly blocks: readonly NoteBlock[];        // from cache.sections without 'yaml' and 'heading'
  readonly bodyStart: number;                   // offset after frontmatterPosition, 0 without frontmatter
}
export type NoteRead =
  | { readonly kind: 'note'; readonly note: NoteContent }
  | { readonly kind: 'no-metadata' }            // getFileCache is null: skipped and counted, not a failure
  | { readonly kind: 'missing' };               // no such file any more: skipped and counted
export interface NoteReader {
  /** True once the layout is ready and every Markdown file has a metadata cache entry. */
  metadataReady(): boolean;
  /** Calls `listener` on Obsidian's next `resolved`; the result stops listening. */
  onMetadataResolved(listener: () => void): () => void;
  /** Reads one note; rejects only on a read error (counted as failed). */
  read(path: string): Promise<NoteRead>;
}
```

"Metadata ready" uses only documented names (no undocumented `metadataCache.resolved` flag): the layout is ready (`workspace.layoutReady`, else `onLayoutReady`) and no Markdown file lacks a cache entry. Otherwise the build waits, once, for the next `resolved` event **or `METADATA_WAIT_MS` (30 s), whichever comes first** (cancellable), and then goes on whether or not every file has an entry: a note still without a cache entry is skipped as `no-metadata` (D8 step 6). The wait is bounded so a file that never gets an entry, or a `resolved` that already fired with nothing left to change, cannot hold the build at "Waiting for Obsidian's metadata." until the user cancels.

### D2. Section boundaries and identity (pick 3, ADR 0005) — accepted pick

`splitSections(note)` works on offsets, not lines:

1. The body is `text[bodyStart..]`; frontmatter is never in a section.
2. Each heading starts a section that runs from the end of the heading's own line(s) to the start of the next heading, of any level, or the end of the text. The preamble runs from `bodyStart` to the first heading. An ATX heading's own line is the line at its offset (`endOffset` of the heading's position). A setext heading (a text line underlined with `===` or `---`) covers its underline line too, so the section's body starts after the underline. **Rule chosen for `endOffset`** (the cache's end for a setext heading is not yet observed): the body starts at the end of the heading's position, and when the heading is not an ATX line (step 7), the line that follows is a setext underline (only `=` or only `-`, up to 3 spaces in front, trailing spaces allowed) and the heading's own lines hold no underline yet, the body starts after that underline line. So the rule holds whether Obsidian's `endOffset` includes the underline or stops before it; APPLY-2 writes it so, and VERIFY-2 confirms which of the two the cache gives (task 6.1 b).
3. A section whose body is only whitespace after cleanup (D4) has no section of its own (a body of only `![[diagram.png]]` or `%%note%%` included); its heading stays in the heading path of the headings under it, and a heading with no body and no children appears nowhere. The same holds for the preamble. A note left with no section at all (empty, only frontmatter, or a body that is only whitespace, comments or embeds after the cleanup) is still indexed: it is stored with no sections (D7, ADR 0005 point 2).
4. Heading path: the stack of the nearest enclosing headings of a lower level (a skipped level does not create a parent, ADR 0005 point 3). Each element is `{ text, ordinal }`; `ordinal` counts siblings with the same `text` under the same parent, from 1, in document order.
5. Line range: `[first line of the section's first block, last line of its last block]`, 0-based, inclusive (the API sketch's `lines`). The preamble's and a section's range exclude the heading line (for a setext heading, its text line and its underline).
6. The blocks of a section are the cache's `sections` entries whose start offset lies in it (types other than `heading` and `yaml`).
7. **Consistency check.** The cache and the text disagree (the note changed between Obsidian's parse and the read) when a heading's or block's offset lies beyond the text, or when a heading is not where the cache says. A heading is where the cache says when its offset is at a line start (offset 0, or the character before it is `\n`) and its own line(s) `text[offset..endOffset]` are a heading as Markdown writes it: an **ATX line** (up to 3 spaces, 1 to 6 `#`, then a space, a tab or the line end), or a **setext heading** (a text line followed by a line of only `=` or only `-`, up to 3 spaces in front, trailing spaces allowed; the underline may lie inside `endOffset` or be the next line, step 2). Anything else fails the note with the kind `stale-metadata` (D8), and the next build reads it again. The check is structural: it does not compare `heading.heading` with the line's text (inline formatting and closing `#`s make that fragile). (VERIFY-1 saw that Obsidian lists setext headings and ATX headings indented by 1 to 3 spaces with the offset at the line start; the earlier check "the text at a heading's offset starts with `#`" failed every such note.)

### D3. Long sections and the character budget (pick 4, Q1) — accepted by Christoph on 2026-12-07: 1,500 characters, header counted, greedy by blocks

**Q1 pick:** `CHAR_BUDGET = 1500` characters per embedded text, header included; `HEADER_CAP = 400` characters (D4). A section is split greedily: blocks are appended in order while header + body stay within the budget; the next block starts a new part. A part therefore holds whole blocks only. A block longer than the budget on its own is one part and is not split inside (a long code block, a long table): the embedder cuts it at 512 tokens, and the cut is counted. Parts are numbered from 1; a section that fits is a single part with no number.

**How it was found** (Evidence, "Budget measurement"): the model's own tokenizer (`tokenizer.json` of the pinned commit, loaded with transformers.js 4.3.2 in Node from `.models/`) over the dev vault's 227 notes split at headings, the self-test fixture's 5 German and 12 English sections, and 8 German paragraphs written for the measurement. After the D4 cleanup, slices of 1,500 characters of vault text took 364 tokens at the median, 424 at p95, 466 at p99 and 500 at most, all under 512; at 1,600 characters 3 of 207 slices went over 512, at 1,800 characters 8 of 184. German prose runs 4.4 to 4.8 characters per token (1,500 characters ≈ 310 to 340 tokens), English prose about 4.9 to 5.3; code 2.3 to 3.2 and URL- or HTML-heavy text down to about 2.3, so such blocks can exceed 512 tokens and are cut and counted. A higher budget would cut ordinary prose; a lower one would split German sections the model could take whole.

**Exact token counts rejected** (pick 4): a round trip to the worker's tokenizer per batch, and the main thread would need the 25 MB tokenizer or a second protocol message. The embedder's returned `tokens` per text catch what is still cut: a text with `tokens >= maxTokens` counts as cut.

### D4. The embedded text (pick 5, Q2) — accepted by Christoph on 2026-12-07: English labels, one line per field

**Q2 pick:**

```
Title: Lakehouse
Aliases: Datenplattform, Lake House
Tags: architecture, data/storage
Section: Konzepte > Vorteile
summary: Ein Überblick über das Lakehouse-Muster

<cleaned body>
```

- Labels in English (`Title`, `Aliases`, `Tags`, `Section`), each field on its own line, in this order; a field with no value is left out (no `Section` line for a preamble). English labels because the model is multilingual and the labels are short, fixed tokens; no labels at all would make a bare tag list read like body text.
- Lists (aliases, tags, list properties) joined with `, `; tags without `#`, in the order Obsidian gives them, duplicates (case-insensitive) dropped.
- Heading path joined with ` > `, heading texts only; ordinals are identity, not meaning, and are left out (spec).
- Properties: only names in `IndexScope.properties().indexed` (case-insensitive), in the order the frontmatter holds them, under the name as written in the frontmatter (`name: value`). Values: text as is (trimmed); number as `String(n)`; boolean `true`/`false`; a list of scalars joined with `, ` (nested lists and objects inside it left out); a date or datetime is text in the frontmatter and is written as stored; `null`, empty text, an empty list and an object are left out.
- One blank line, then the body.
- The header is capped at `HEADER_CAP` (400 characters): property lines are dropped from the end first, then aliases and tags are shortened to whole items; the title and the heading path are kept (cut at 200 characters each).
- **Cleanup of the body** (pick 5): comments follow the blocks Obsidian's cache gives (D1, `NoteBlock.type`), not a text search across the note. **UPDATE-4 (VERIFY-2, W1):** a block of type `comment` is dropped whole: it is what the cache gives for an `%%` that opens a block, with or without a closing `%%`, and for an unclosed one it runs to the end of the note, where the cache lists no later heading, so no later section exists (D2 step 3 for a section whose body was only that block). Outside `comment` blocks, an inline `%%…%%` is removed only when its closing `%%` lies in the same block (paragraph, list, quote, callout, table); an `%%` with no closing `%%` in its block stays as written (`Sichtbar. %%intern`, `100%% sicher`), and an `%%` never pairs with one in a later block. Inside fenced or inline code `%%` is untouched. **UPDATE-4 (W2):** a block of type `math` (`$$…$$`) is left untouched like code: no comment, link or embed cleanup inside it. Inline `$…$` math gets no text-based exemption: an `%%` inside it follows the inline rule (removed only when it closes in the same block), which keeps the rest of the note; recognising inline math by text would bring back a parser the cache already replaces. `<!-- … -->` is removed when it closes; an unclosed `<!--` is left as written (it is kept in the text; not reported by VERIFY-1, and Obsidian's handling of it was not checked); `![[…]]` and `![…](…)` removed; `[[target|alias]]` → `alias`, `[[target#heading]]` → `target#heading`, `[[target]]` → `target`; Markdown links `[text](url)` → `text`; code (fenced and inline) kept as written, and the cleanup does not touch text inside fenced code; runs of more than two newlines collapsed. Nothing else is removed. The part split (D3) measures the cleaned text.
- The embedded text is never logged (D11); the protocol already carries texts under the redacted key `text`.

### D5. Content hash (pick 6) — accepted pick

`textHash(text, factory)`: `TextEncoder` to UTF-8, one `update`, `hex()`. Over the whole embedded text, so a change of title, aliases, tags, allowed properties or heading path changes it. Stored per part; nothing in this change reads it back except tests; L6 diffs by it. No new code outside core: the existing `NobleSha256Factory` is passed in from `main.ts`.

### D6. Embedding (picks 4, 8) — accepted picks

Through the existing `Embedder` port with `maxTokens: DEFAULT_MODEL.maxTokens` (512) and the empty passage prefix. The build loads the model once at its start (`load(entry)`; an `alreadyLoaded` answer is fine). Vectors are unit length already (the worker normalizes).

### D7. The store (pick 7, Q4) — accepted by Christoph on 2026-12-07

**Q4 pick:** an interface in core, `SectionStore`, and one implementation, `MemorySectionStore`; L6 adds a persistent one behind the same interface (or wraps this one).

```ts
export interface HeadingStep { readonly text: string; readonly ordinal: number }
export interface StoredSection {
  readonly path: string;
  readonly headings: readonly HeadingStep[];   // [] for the preamble
  readonly part: number | null;                 // null when the section is one part
  readonly lines: readonly [number, number];    // hint (ADR 0005)
  readonly hash: string;                        // D5
}
export interface SectionStore {
  readonly modelId: string;
  readonly dimensions: number;
  /** Replaces all sections of one note; `vectors` holds sections.length × dimensions floats, row-major. */
  putNote(path: string, sections: readonly StoredSection[], vectors: Float32Array): void;
  removeNote(path: string): boolean;
  hasNote(path: string): boolean;
  paths(): string[];
  sectionsOf(path: string): readonly StoredSection[];
  counts(): { readonly notes: number; readonly sections: number };
  /** For L7: every section with a view on its vector (no copy). */
  forEach(visit: (section: StoredSection, vector: Float32Array) => void): void;
  clear(): void;
}
```

- **Layout:** one `Float32Array` of `capacity × 384`, grown by doubling (from 1,024 rows); a row index per section; a `Map<path, rows[]>`. `putNote` puts a note's rows in place when the count is the same, else frees the old rows and appends. Freed rows are reused by later puts of the same size and **compacted** (rows moved down, indexes rewritten) when more than a quarter of the used rows are free. Memory: 1,536 bytes of vectors per section (10,000 sections ≈ 15 MB plus metadata).
- `putNote` refuses a `vectors` length that is not `sections.length × dimensions` (programming error, throws).
- **A note with no section** (D2 step 3) is stored as `putNote(path, [], new Float32Array(0))`, which the length rule allows (0 × 384 = 0): it takes no row, counts in `counts().notes` (not in `sections`), `hasNote` is true, so `notIndexed` does not count it after a build, and the scope reaction removes it like any note.
- `putNote` is called once per note, after all its sections are embedded (at once for a note with none), so a note is in the store whole or not at all (cancel, failure).
- **What L6 will persist** (for its design, not built here): per note its sections (`StoredSection`) and their vectors, plus `modelId`, `dimensions` and a chunking version (budget, header layout, cleanup) so a change of either re-embeds. Recorded as finding F2.

### D8. The build (pick 8, Q5) — accepted by Christoph on 2026-12-07

`VaultIndex.build(): Promise<BuildResult>`:

1. **Joins or refuses.** While a build runs, `build()` returns the running build's promise and starts nothing (Q5 pick: no restart; a restart would throw away the work done, and the scope reaction already cancels when the input changed). The command shows "A build is running." when it joined.
2. **Model check.** `ModelPresence.isReady()` (a narrow interface over `ModelDownloads`: `refresh()` then `state().kind === 'ready'`). Not ready: the result is `{ outcome: 'refused', reason: 'model-missing' }`, the status is unchanged, and the caller shows the notice "Download or import the embedding model in Latent's settings ("Embedding model") first." Nothing is downloaded.
3. **State `indexing`** without `progress` (the status line reads "Waiting for Obsidian's metadata."); info line "Index build started".
4. **Waits for metadata** (`NoteReader.metadataReady()`, else the next `resolved` or `METADATA_WAIT_MS` 30 s, whichever comes first, once; D1), cancellable; debug line `Waiting for Obsidian's metadata` with `ms`. Then the build goes on; a note still without a cache entry is skipped as `no-metadata` in step 6. **Only now** `progress` is set to `0 of total`, where `total` is `scope.count().inScope` after the wait. `total` stays fixed for the run; `done` counts every note decided in scope during this build once it is stored, skipped (`no-metadata`, `missing`) or failed, so a build with skipped or failed notes still ends at `total of total`; `done` is capped at `total` in the status (a note that enters scope during the run cannot push it past, and a scope change cancels the build anyway).
5. **Loads the model** (`embedder.load(DEFAULT_MODEL)`); a failure ends the build with `model-load-failed`.
6. **Per note**, in `markdownPaths()` order: `scope.decide(path)` **immediately before** the read. Out of scope: counted (`outOfScope`), never read, never named. `pending`: counted as skipped `pending`. In scope: `reader.read(path)`; `no-metadata` and `missing` are counted as skipped by that reason; a rejected read or a failed split (`stale-metadata`, an exception) counts as failed (warn with the kind; path at debug). Otherwise the note's parts are composed (D2–D5) and queued; a note with no section (D2 step 3) is stored at once with no sections (D7), after the same re-decision as in step 7.
7. **Batches of 16 texts** (Q5 pick: 16 keeps a batch at phone speed, about 1.5 sections/s at ~350 tokens, near 11 s, well inside the host's 60 s limit, while giving the worker enough texts per call on desktop). A batch can hold parts of several notes; a note is put into the store when its last part is embedded. **Immediately before `putNote`, `scope.decide(path)` is called again**: when the note is no longer in scope (any reason, `pending` included), its vectors are dropped and it is counted under `outOfScope`, with no path and no log line naming it. So a note excluded by the scope change that cancels a build (D9) is not stored by the batch in flight after the removal pass ran. Texts with `tokens >= 512` are counted as cut (debug line with path and part).
8. **A failed batch** (an `embed` rejection, a worker crash): the notes with parts in it are counted as failed (warn: count and failure kind), their other parts dropped; the build goes on. **Three failed batches in a row** end the build with `embedding-failed`.
9. **Yielding:** the main thread only reads and splits between batches and waits while the worker embeds, so no extra yield is needed; the cancel flag is checked before each read and each batch.
10. **Cancel** (`cancel()`, or a scope change, D9): the build stops after the batch in flight; notes completed stay (Q5 pick: keep, no roll back, because every stored note is whole and still in scope, and throwing them away would waste minutes on a phone). After a cancel the state is `ready` when the store holds at least one note, else `idle` (so a first build cancelled after 42 stored notes is `ready`, not "Not built yet."); `lastRun.outcome` is `cancelled` with `by: 'user' | 'scope-change'`, so the status line can still say "Cancelled after 42 of 214 notes."
11. **End:** `ready`, `updatedAt` set, `lastRun` with the counts; info line "Index build finished". A thrown error outside the cases above ends the build with `internal` (error line).

**Error codes (Q5 pick)** in `status.error.code`: `model-load-failed`, `embedding-failed`, `internal`. `model-missing` is a refusal, not a status error, so a ready index does not turn into an error because the model was removed.

A build also removes stored notes that are gone from the vault (deleted or renamed since an earlier build, `removeGone` before step 6) or that step 6 decides are no longer in scope, without waiting for a scope event; such removals are counted, never named (consistent with "Excluded notes are never read" and F1).

**On unload** `dispose()` cancels a running build, ends the scope subscription and drops the listeners; nothing is written after that.

### D9. Scope changes (pick 9, ADR 0004) — accepted pick

`VaultIndex` subscribes to `IndexScope.subscribe`. On every `changed` (any cause, `properties` included, because "Indexed properties" changes what is embedded but leaves scope alone, so only the cancel applies):

1. A running build is cancelled (`by: 'scope-change'`).
2. Every stored path is decided again (`scope.decide(path)`); each one that is not in scope (any reason, `pending` included: unknown is out) is removed. One info line "Notes removed after a scope change" with the count; no path.
3. `counts`, `notIndexed` and `updatedAt` are updated and the status is announced.

Notes that entered scope wait for the next build. Notes whose allowed properties changed keep their old embedded text until the next build (L6 re-embeds by hash). **L6 must land before L7 serves anything**: until then a note renamed into an excluded folder, edited or deleted after a build stays in memory as it was (finding F1).

### D10. Status, the group and the notice (pick 10, Q6) — accepted by Christoph on 2026-12-07

**Q6 pick:**

```ts
export type IndexState = 'idle' | 'indexing' | 'ready' | 'error';
export type IndexErrorCode = 'model-load-failed' | 'embedding-failed' | 'internal';
export interface IndexStatus {
  readonly state: IndexState;
  readonly progress?: { readonly done: number; readonly total: number };   // while indexing, after the metadata wait; notes (D8 step 4)
  readonly counts: { readonly notes: number; readonly sections: number };  // what the store holds
  readonly notIndexed: number | null;      // in-scope notes not in the store; null until first counted
  readonly updatedAt?: string;             // ISO time of the last change of the store's contents
  readonly error?: { readonly code: IndexErrorCode; readonly message: string };
  readonly lastRun?: RunSummary;           // outcome, by, notes, sections, skipped by reason, failed, cut, ms, sectionsPerSecond
}
```

- After a cancel the state is `ready` when the store holds a note, else `idle` (D8 step 10); the line still shows the cancel from `lastRun`.
- State names: `indexing`, `ready` and `error` as in the API sketch's `IndexState`; `idle` ("not built in this session") has no sketch equivalent, because the sketch's `disabled`/`starting` describe an automatic index; L9 maps `idle` (finding F4). Progress counts notes (what the user thinks in); `counts.sections` rises as notes are stored.
- `updatedAt` is set whenever the store's contents change: at the end of a finished or cancelled build that stored at least one note, and after a scope removal that removed at least one.
- `notIndexed` counts notes whose decision is in scope and that the store lacks; `pending` notes are not counted (they are not known to be in scope). It is computed in one pass (`markdownPaths`, `decide`, `hasNote`) after a build, after a scope change and when the group renders (`refreshNotIndexed()`), never per keystroke and never at load.
- Events through the core `Emitter`: `subscribe(listener)` gets every new status.

**Group** `vault-index-group.ts`, `info` = `vaultIndexTabGroup` (`{ id: 'vault-index', heading: 'Index', order: 300 }`, in core like the other groups), rows, the same on every platform:

| Row | Kind | Shown |
|---|---|---|
| "Status" | `render` row, description from `statusText(status)` ("Not built yet. 214 notes in scope are not indexed." / "Waiting for Obsidian's metadata." / "Building: 42 of 214 notes." / "Ready: 214 notes, 1,032 sections. Updated 11:42." plus the last run's skipped and failed counts when not zero / "Failed: <message>" / "Cancelled after 42 of 214 notes."), recomputed on render and on each status event while the tab is shown | always |
| "Build index" | button, call-to-action; description "Reads the notes in scope and embeds them on this device. Nothing leaves the device." | while not `indexing` |
| "Cancel" | button, default style; description "Stops after the current batch. Notes already indexed are kept." | while `indexing` |

No setting, no section, no migration; `SETTINGS_VERSION` stays 1. `IndexActions` in `SettingsContext`: `status()`, `subscribe()`, `build()`, `cancel()`, `refreshNotIndexed()`. A refused build shows the notice through `context.notice`.

**Notice** `build-notice.ts`, like `DownloadNotice`: one `Notice(text, 0)` per build, opened on the first progress, updated per stored note at most every 250 ms, ended with the outcome (finished with notes and sections, cancelled, failed with its message) and hidden 8 s later; the same notice follows a build the command started.

**Command** `build-index`, "Build the index", on desktop and mobile, calls `build()` and shows the refusal or "A build is running." as a notice.

### D11. Log points (pick 11) — accepted pick

Source `vault-index` (`logger.forSource('vault-index')` in `main.ts`), all in core (`vault-index.ts`) except where noted.

| Level | Text | Details | Never |
|---|---|---|---|
| info | `Index build started` | `inScope`, `model` (id), `dimensions` | paths |
| info | `Index build finished` | `notes`, `sections`, `skipped` `{ pending, noMetadata, missing }`, `failed`, `cut`, `outOfScope` (decided out of scope before the read, or no longer in scope just before `putNote`, D8 step 7), `ms`, `sectionsPerSecond` | paths |
| info | `Index build cancelled` | `by`, `done`, `total` | paths |
| info | `Notes removed after a scope change` | `removed`, `cause` | paths |
| info | `Index build refused` | `reason` (`model-missing`) | — |
| warn | `A note could not be indexed` | `kind` (`read-failed`, `stale-metadata`, `split-failed`) | the path (debug line below), text |
| warn | `An embedding batch failed` | `texts`, `notes`, `kind` (error name), `inARow` | texts, paths |
| error | `Index build failed` | `code`, the error | texts |
| debug | `Note not indexed` | `path`, `kind` — **in-scope notes only** | text |
| debug | `Text cut at the token limit` | `path`, `part`, `inputLength` (the model input length in tokens, as the embedder returns it) — in-scope notes only | text |
| debug | `Waiting for Obsidian's metadata` / `Model loaded` | `ms` | — |

Detail keys must not match the core redaction's secret-key pattern (`SECRET_KEY` in `src/core/diagnostics/redact.ts`: `token`, `secret`, `password`, the `key` forms such as `api_key`, `credential`, `cookie`, `authorization`), or the written line shows `[REDACTED]` in place of the value; every D11 key was checked against it (UPDATE-3: the cut line's detail was `tokens`, now `inputLength`).

No path of a note that is out of scope or `pending`, at any level (they are only counted, `outOfScope` and `skipped.pending`). No note text, section body or embedded text at any level, in messages or details. Each line gets a test with the recording log (source, level, text, details, and that no detail or text holds a path of an out-of-scope note or a fixture sentence).

### D12. Version and beta (pick 12) — accepted pick

ARCHIVE cuts `0.4.0-beta.1` from `feat/section-index` before the bump (the release workflow refuses a beta not newer than the branch's version), then bumps `package.json`, `package-lock.json`, `manifest.json` to `0.4.0` and adds `"0.4.0": "1.15.1"` to `versions.json` as the last commit before the draft PR (task 6.2).

## Libraries

| Need | Choice | Why / why not |
|---|---|---|
| Markdown structure | **Obsidian's metadata cache** (`headings`, `sections` with positions) and `Vault.cachedRead` — chosen | Obsidian has parsed every note already; same view of the vault as the user's ("Obsidian's view of the vault"); no second parse, no dependency, works on mobile |
| | `@langchain/textsplitters` 1.0.2 — rejected | Depends on `js-tiktoken`, a tokenizer other than the model's; splits by characters or tokens without Obsidian's headings |
| | `chonkie` 0.3.0 — rejected | Depends on `@huggingface/transformers` ^3.5.1 (a second, older copy next to 4.3.2) and `@huggingface/hub` |
| | `mdast-util-from-markdown` 2.1.0 — rejected | micromark and about 10 packages; parses every note a second time |
| | `markdown-it` 15.0.3 — rejected | 6 dependencies; parses a second time; Obsidian syntax (wiki links, embeds, comments) needs plugins |
| Content hash | **`@noble/hashes` 2.4.0 through the `Sha256Factory` port** — reused | Already bundled for the model files; synchronous |
| | Web Crypto `subtle.digest` — rejected | Async per text, no gain |
| | FNV-1a, `xxhash-wasm` — rejected | A second hash for little; collisions matter for L6's diff |
| Vector store | **flat `Float32Array`** — chosen (as `docs/architecture.md` plans) | Tens of thousands of sections fit; cosine on unit vectors is a dot product |
| | `vectra`, `orama`, `hnswlib-wasm` — rejected for v1 | Persistence formats or WASM of their own; nothing to gain at vault size |

No new dependency.

## Platform differences

None in behaviour: the group, the command, the build and the notice are the same on desktop and mobile. Speed differs (desktop up to 4 threads; a phone often one), which only changes the time a build takes; the phone check (task 6.1, "(human, mobile)") records time and memory on a small scope. Paths use `/` on every OS (vault paths). No Node or Electron API is used.

## Risks / Trade-offs

- [The character budget is an estimate; dense text (URLs, HTML, code) exceeds 512 tokens] → measured margin (p99 466 tokens on cleaned vault text), cut texts counted and logged at debug, re-measured at VERIFY on the dev vault with the German notes.
- [The cache and the text disagree when a note changes during a build] → the consistency check fails the note as `stale-metadata`; the next build reads it.
- [Memory on a phone: the whole index in memory] → 1.5 KB of vectors per section; the phone check records memory; persistence and paging are L6's question (F7).
- [A build blocks nothing but takes minutes on a phone] → progress notice, Cancel, completed notes kept.
- [Stale index between builds (renames, edits, deletes)] → nothing reads the index before L7, and L6 lands before L7 (F1).
- [Header shaped wrongly for retrieval quality] → the layout is one function; L7's evaluation can change it, and the hash re-embeds what changed.
- [ADR 0005 accepted at gate P (2026-12-07)] → identity affects only `StoredSection` and the heading-path code; a later change to it is a new ADR that supersedes 0005.

## Migration Plan

None: no settings, no stored data. Rollback is removing the plugin version; nothing persists.

## Evidence

**Facts re-checked at PROPOSE (2026-12-07):**

| Brief fact | Checked | Holds |
|---|---|---|
| `origin/main` at `f114667` (PR 11), `0.3.0` | `git fetch`; `git log origin/main`; `manifest.json` | yes; the local `main` was at `bf74b85` and was fast-forwarded to `f114667`; `feat/section-index` cut there |
| Tag `0.3.0-beta.1`, no `0.4.0*` tag, no open PR, no `feat/section-index` | `git tag -l`, `gh pr list`, `git branch -a` | yes |
| Specs `plugin-settings`, `diagnostics-logging`, `embedding-model`, `index-scope`; no `vault-index`; `vault-index` listed in `openspec/config.yaml` | `ls openspec/specs`, `config.yaml` | yes |
| Groups 100, 200, 900 | `src/core/{embedding,index-scope,diagnostics}/settings.ts` (`*TabGroup`), `tests/settings-tab-groups.test.cjs` | yes |
| `@noble/hashes` used only in `src/adapters/embedding/sha256.ts` behind `Sha256Factory` | `src/adapters/embedding/sha256.ts`, `docs/architecture.md` | yes |
| `DEFAULT_MODEL`: 384, 512, empty passage prefix | `src/core/embedding/catalog.ts` | yes |
| `Embedder.embed` returns `tokens` per text | `src/core/ports/embedder.ts` | yes |
| Chunking library versions | from the brief (2026-12-07); not re-fetched, none is chosen | — |
| Setext and indented headings in `headings`, offset at line start | seen VERIFY-1, Obsidian 1.15.1 desktop (`Latent Setext Check.md`, a temporary note) | yes; whether a setext heading's `endOffset` covers its underline is confirmed at APPLY-2/VERIFY-2 (D2 step 2) |
| Unclosed inline `%%` shown as written, block-opening `%%` hides the rest as one `comment` section | seen VERIFY-2, Obsidian 1.15.1 desktop (`Latent Unclosed Check.md`, `Latent Percent Check.md`, `Latent Unclosed Block Check.md`, temporary notes) | yes; an `%%` pair across two paragraphs is shown as written too (no `comment` section) |
| `%%` inside `$$` math shown, cache gives a `math` section | seen VERIFY-2, Obsidian 1.15.1 desktop (`Latent Math Check.md`, a temporary note) | yes |

**Metadata cache shapes as read** (`node_modules/obsidian/obsidian.d.ts`, 1.16.0): `CachedMetadata { links?, embeds?, tags?, headings?, sections?, listItems?, frontmatter?, frontmatterPosition?, frontmatterLinks?, blocks?, footnotes? }`; `HeadingCache extends CacheItem { heading: string; level: number }`; `SectionCache extends CacheItem { id?: string; type: 'blockquote' | 'callout' | 'code' | 'element' | 'footnoteDefinition' | 'heading' | 'html' | 'list' | 'paragraph' | 'table' | 'text' | 'thematicBreak' | 'yaml' | string }` ("Typing is non-exhaustive"); `CacheItem { position: Pos }`; `Pos { start: Loc; end: Loc }`; `Loc { line; col; offset }`; `getAllTags(cache): string[] | null`; `parseFrontMatterAliases(frontmatter): string[] | null`; `Vault.cachedRead(file): Promise<string>`; `MetadataCache.on('resolved', cb)` "Called when all files have been resolved. This will be fired each time files get modified after the initial load." The live shapes on the dev vault are compared with the test fixture's at VERIFY (task 6.1 b): the dev instance was not running at PROPOSE, and starting it was not needed for the plan.

**Budget measurement** (throwaway script in the session's scratch folder, outside the repo; transformers.js 4.3.2 `AutoTokenizer` on `.models/onnx-community/granite-embedding-97m-multilingual-r2-ONNX/tokenizer.json`, `allowRemoteModels: false`; vault split at ATX headings outside fenced code, frontmatter dropped; cleanup as D4):

| Text | n | chars/token mean | p05 | min | Note |
|---|---|---|---|---|---|
| Fixture, German | 5 | 4.77 | 4.64 | 4.64 | self-test sections |
| Fixture, English | 12 | 5.22 | 4.92 | 4.92 | |
| German paragraphs written for the measurement | 8 | 4.65 | 4.40 | 4.40 | data-engineering prose with long compounds |
| Dev vault sections, raw | 700 | 3.66 | 3.21 | 1.57 | raw links, embeds and an `<iframe>` |
| Dev vault sections, cleaned | 589 | 4.09 | 3.16 | 2.29 | worst: an `<iframe>` calendar, URL lists, a Mermaid block |
| Dev vault code blocks | 35 | 3.19 | 2.57 | 2.25 | |

| Slice of cleaned vault text | slices | p50 tokens | p95 | p99 | max | over 512 |
|---|---|---|---|---|---|---|
| 1,200 chars | 276 | 293 | 350 | 390 | 405 | 0 |
| **1,500 chars** | 220 | 364 | 424 | 466 | 500 | **0** |
| 1,600 chars | 207 | 383 | 446 | 514 | 542 | 3 |
| 1,800 chars | 184 | 436 | 504 | 565 | 610 | 8 |

Raw (uncleaned) slices of 1,500 characters reached 1,004 tokens, driven by long URLs and HTML; the cleanup of links matters for the budget. Sections of the dev vault over 512 tokens after cleanup: 4 of 589 (each becomes parts).

### Requirement → test

| Requirement (vault-index) | Test (`tests/`) |
|---|---|
| Notes are split into sections at headings | `vault-index-sections.test.cjs`: fixture preamble, H1–H6, no headings, skipped level, setext (`===` and `---`) and 1–3-space-indented ATX headings (scenario "Setext and indented headings", underline in no body), a heading offset at a line that is no heading → `stale-metadata` |
| Frontmatter and empty headings make no section | `vault-index-sections.test.cjs`: no frontmatter text in any section, empty heading only in its children's paths, a heading whose body is only an embed and a comment (no section; in its children's path, nowhere without children); `vault-index-build.test.cjs`: a frontmatter-only note is stored with no sections, `notIndexed` 0 after the build |
| Each section has one identity | `vault-index-sections.test.cjs`: duplicate siblings ordinals, line ranges 0-based, a line inserted above |
| Long sections are split into parts | `vault-index-parts.test.cjs`: greedy by blocks, header counted, consecutive ranges, one over-budget code block whole; `vault-index-build.test.cjs`: cut count from `tokens >= 512` |
| Each section's embedded text carries the note's metadata | `vault-index-embedded-text.test.cjs`: header order, empty fields left out, tags without `#`, no ordinals, header cap |
| Only allowed properties are embedded | `vault-index-embedded-text.test.cjs`: allowlist case-insensitive, value types, empty and object values left out |
| Hidden content and embeds are left out | `vault-index-embedded-text.test.cjs`: comments, links, embeds, code untouched, `%%` inside fenced code untouched; inline unclosed `%%` kept, `100%% sicher` kept, inline `%%…%%` in one paragraph removed, an `%%` pair across two paragraphs not removed, `%%` in a `$$` block kept (UPDATE-4); `vault-index-sections.test.cjs`: the scenarios "An unclosed comment" (both sections kept), "A comment block" (`comment` block dropped, no later section) and "Percent signs in math", with `tests/helpers/note-cache.cjs` giving `comment` and `math` blocks as Obsidian does |
| Excluded notes are never read | `vault-index-build.test.cjs`: the fake reader records reads; excluded and `pending` paths never read; a scope change while the batch holding a note's last part is embedded (the fake `Embedder` holds the batch until the scope event fired) → the note is not in the index after the batch, counted under `outOfScope` |
| The index is built on the user's action | `plugin-load.test.cjs` (nothing read at load); `vault-index-build.test.cjs` (second build joins, metadata wait until `resolved`, and after 30 s without `resolved` with fake timers, the uncached note skipped as `noMetadata`) |
| A build needs the downloaded model | `vault-index-build.test.cjs`: refusal, no read, no download call |
| A build can be cancelled | `vault-index-build.test.cjs`: cancel after a batch, completed notes kept, partial note not stored; cancel from `idle` after one batch → `ready`, cancel before any note was stored → `idle` |
| A note that cannot be indexed is skipped | `vault-index-build.test.cjs`: read rejection, stale metadata, failed batch, three in a row → `embedding-failed` |
| A scope change removes notes that left scope | `vault-index-build.test.cjs`: removal, cancel during a build, `notIndexed` after the rule is removed |
| The status shows the state, progress and counts | `vault-index-build.test.cjs`: status sequence (no progress during the metadata wait, then 0 of 40 to 40 of 40; with one unreadable note among 40 it still ends at 40 of 40) |
| The Index group holds the status and the build buttons | `vault-index-group.test.cjs` (fake context, setting stub); `settings-tab-groups.test.cjs` (100, 200, 300, 900) |
| A build shows its progress in a notice | `vault-index-notice.test.cjs` (fake timers) |
| The index logs counts and failures | `vault-index-build.test.cjs` with the recording log; the cut line also through the core redaction (`path`, `part`, `inputLength` keep their values) |
| Index logs never carry note content or out-of-scope paths | `vault-index-build.test.cjs` at debug: no excluded or pending path, no fixture sentence, in any text or detail |
| (store, D7) | `vault-index-store.test.cjs`: put, replace in place, append, remove, compaction keeps vectors, `forEach` views, length refusal, a note with no sections (`hasNote`, `counts`, remove) |
| (hash, D5) | `vault-index-hash.test.cjs`: stable, changes with title/tag/property/heading path |
| (adapter, D1) | `obsidian-note-reader.test.cjs`: stub app; `no-metadata`, `missing`, aliases, tags, blocks without `yaml`/`heading`, `bodyStart`, `metadataReady` |

`plugin-settings` delta: `settings-tab-groups.test.cjs` and `vault-index-group.test.cjs` (button styles).

## Findings for later changes

No new known gap; each item belongs to a planned change.

- **F1 (L6):** between builds the in-memory index does not follow renames, edits or deletions; a note renamed into an excluded folder stays until a scope event or the next build. L6 (vault-event sync) must land before L7 serves results.
- **F2 (L6):** persistence must store `modelId`, `dimensions` and a chunking version (budget, header layout, cleanup) next to the sections and vectors, so a change of either re-embeds.
- **F3 (L7):** a long section is stored as parts; L7 decides how parts become one hit (best part, or merged score).
- **F4 (L9):** `IndexStatus.state` `idle` has no `IndexState` equivalent in the API sketch; `Locator` needs a field for heading ordinals above 1 (ADR 0005), additive.
- **F5 (L6):** a note that failed as `stale-metadata` or `no-metadata` is read again only at the next build; L6's metadata `changed` handling covers it.
- **F6 (this change, VERIFY):** re-measure the budget on the real metadata cache with the German dev-vault notes (task 6.1); if over 1 % of texts are cut on ordinary prose, that is a plan change (UPDATE), not a code fix.
- **F7 (L6):** the whole index in memory on a phone; the BRAT check records memory for a small scope; L6 decides whether to page vectors.
