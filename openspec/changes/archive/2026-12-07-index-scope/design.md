# Design: index-scope

## Context

Latent has settings (`plugin-settings`), a log (`diagnostics-logging`) and the embedding runtime (`embedding-model`); no index code yet. Settings are sections over `data.json` (`src/core/settings/section.ts`: `keys`, `read` with a per-field fallback, `write`), held by `SettingsStore` (`store.ts`), which sends a typed change event per section on each save (`subscribe(id, listener)`). Groups of the declarative settings tab live in `src/ui/settings/<capability>-group.ts` and are ordered by `info.order` (`embedding-model` 100, `diagnostics-logging` 900). Text rows that must save only when left are `render` rows whose control listens to the input's `change` event (model-sources D3: Obsidian's declarative `text` and `textarea` controls save on every change). Core has a small typed `Emitter` (`src/core/events/emitter.ts`) and ports in `src/core/ports/`.

The lint block `src/core/**/*.ts` (`eslint.config.mjs`) covers every subfolder of core, and the architecture fixtures already prove it for a nested core folder (`tests/fixtures/architecture/src/core/nested/forbidden.ts`); ADR 0001 forbids core only Obsidian, Node, Electron, transformers.js, ONNX Runtime, the MCP SDK, CodeMirror and the other layers, so a pure library such as `picomatch` is allowed (as `@noble/hashes` is in `src/core/embedding/`).

Obsidian (checked in the installed app, `obsidian-1.15.1.asar`, see Evidence):
- `app.metadataCache.isUserIgnored(path)` tests `path` against `userIgnoreFilters`, built by `updateUserIgnoreFilters()` from `app.vault.getConfig('userIgnoreFilters')`: each trimmed, non-empty entry `/…/` (longer than 2) becomes `new RegExp(inner, 'i')`, any other entry `new RegExp('^' + escaped, 'i')`. So a plain entry is a **case-insensitive prefix, not at a folder boundary** (`Archive` also excludes `Archive old/x.md`), and a bad regular expression is skipped with a console error.
- `app.vault.setConfig(key, value)` triggers `app.vault.trigger('config-changed', key)`; the metadata cache, the search view and the property manager listen to `config-changed` for `userIgnoreFilters`. None of `isUserIgnored`, `getConfig` or the `config-changed` event is in `obsidian.d.ts` 1.16.0.
- Public: `Vault.getMarkdownFiles()`, `MetadataCache.getFileCache(file)` (null until the note is read), `getAllTags(cache)` (frontmatter and inline tags, each with `#`), `CachedMetadata.frontmatter`, `MetadataCache.on('changed' | 'resolved')`, `Setting.addTextArea`.

## Goals / Non-Goals

**Goals:** one scope decision in core over a facts port; four rule kinds with the semantics of pick 3; Obsidian's "Excluded files" honoured by default; the "Index scope" group with plain text boxes, invalid lines shown and kept, the count; two property allowlists stored and exposed; a scope-changed event; log points; ADR 0004 (Accepted 2026-12-07); docs.

**Non-Goals:** any index, reacting to single-note metadata changes, a periodic resync (L5, L6); search filters, the API's `excluded` error, the types package (L7, L9); a structured rule editor, a list of excluded notes, per-rule counts, rule import/export; non-Markdown files.

## Accepted picks

Christoph accepted these eleven picks on 2026-12-06 ("Christoph, 2026-12-06, index-scope BRIEF thread": typed "5 - text box. GO" at 23:06:41Z on the picks in cmsg_01JFeYtwwdns7gBVg3jASaW5UJN9yqUKUb5LMYmFnqb1ZE). Where a fact behind a pick no longer holds, the row says so; the decision that follows from it was Proposed at PROPOSE and accepted by Christoph on 2026-12-07 at gate P (rows 2 and 4).

| # | Pick | Where it lands |
|---|---|---|
| 1 | One change (rules, "Excluded files", group, allowlists), 12 to 13 tasks, split the allowlists off above 15; a pure decision in core over `NoteFacts` and a "scope changed" event; the index's reaction is L5/L6's | 12 tasks, no split; D1, D6 |
| 2 | `picomatch` 4.0.4, pinned exactly, through `posix`, in core; `minimatch` 11 and an own glob rejected. **Fact changed:** 4.0.4 is no longer the latest (4.0.5 to 4.0.7 since, 4.0.7 on 2026-08-24), and 4.0.4 to 4.0.7 all have a ReDoS on repeated extglob patterns (VulnCheck advisory "picomatch through 4.0.7"; measured below) | D2 (accepted by Christoph on 2026-12-07, index-scope gate P: 4.0.7 with `noextglob`, extended patterns and a leading `!` refused) |
| 3 | Folder (prefix at folder boundaries, case-sensitive), glob, tag (case-insensitive, with or without `#`, nested), property (exists / equals / list contains); `.md` only; empty include list includes all; exclusion wins | D3, D4 |
| 4 | "Excluded files" toggle, on by default; `isUserIgnored`, else `getConfig('userIgnoreFilters')` with Obsidian's semantics; typed defensively; missing API logged once. **Fact changed:** Obsidian does fire an (undocumented) event, `vault.on('config-changed', key)`, so "read live, L6 resyncs" is not the only way | D5 (accepted by Christoph on 2026-12-07, index-scope gate P: fail closed, listen to `config-changed` where it exists) |
| 5 | Plain text boxes, one rule per line with a kind prefix; invalid lines shown with number and reason and not used; save on `change` (blur); stored structured; live count, recomputed on save | D3, D7, D8 |
| 6 | "Indexed properties" and "Returnable properties": names, empty, case-insensitive, independent; stored, validated, exposed from core | D1, D7 |
| 7 | Section `indexScope`, group "Index scope" at order 200, no migration, same rows everywhere | D7 |
| 8 | Logging under `index-scope`: info counts, warn invalid rules by kind and line (never value), warn once for a missing API, debug values; never per-note decisions or paths at info/warn | D9 |
| 9 | ADR 0004, Proposed: "Index scope is decided in one place" | [ADR 0004](../../../docs/adr/0004-index-scope-is-decided-in-one-place.md), **Accepted** by Christoph on 2026-12-07 (index-scope gate P) |
| 10 | Version `0.2.0` → `0.3.0` at ARCHIVE | D10, task 5.2 |
| 11 | Beta `0.3.0-beta.1` from the branch at ARCHIVE, before the bump | D10, task 5.2 |

## Decisions

Status: **D1 to D10 are accepted** by Christoph on 2026-12-07, index-scope gate P ("go UPDATE-1 with all accepted", 2026-12-06 23:25:12Z): ADR 0004, D2 (picomatch 4.0.7, `noextglob`) and D5 (fail closed) accepted, D1 to D10 with the Q1 to Q7 picks as proposed, D4 with the order changed by UPDATE-1 and D6 with the announcement as worded by UPDATE-1. They carry out the accepted picks; the choices the brief left open (Q1 to Q7) and the two picks whose facts changed (2, 4) are marked in each decision.

### D1. Folders, ports and the core shapes (Q6, Q7) — accepted by Christoph on 2026-12-07, index-scope gate P

New folder `src/core/index-scope/`, covered by the existing `src/core/**` lint block (no new block, no new fixture: `tests/fixtures/architecture/src/core/nested/` already proves a nested core folder; the brief's "needs its lint block" applies to new top-level folders only, AGENTS.md "Typed lint needs a tsconfig").

| File | Holds |
|---|---|
| `src/core/index-scope/rules.ts` | `Rule`, `StoredRuleLine`, `parseRuleLines(text)`, `formatRuleLines(lines)`, `ruleIssueMessage` (D3) |
| `src/core/index-scope/glob.ts` | `compileGlob(pattern)`: picomatch with D2's options, or the reason it is refused |
| `src/core/index-scope/decide.ts` | `compileScope(settings)`, `decide(facts, compiled, excluded)`, pure (D4) |
| `src/core/index-scope/settings.ts` | `IndexScopeSettings`, `indexScopeSection`, `indexScopeTabGroup` (order 200), `parsePropertyNames` (D7) |
| `src/core/index-scope/scope.ts` | `IndexScope`, the one service: `decide(path)`, `count()`, `properties()`, events, log points (D6, D8, D9) |
| `src/core/ports/vault-notes.ts` | `VaultNotes`: `markdownPaths(): string[]`, `facts(path): NoteFacts \| null` (null: metadata not read yet) |
| `src/core/ports/excluded-files.ts` | `ExcludedFiles`: `check(path): boolean \| 'unavailable'`, `onChange(listener): () => void` |
| `src/adapters/obsidian/vault-notes.ts` | over `app.vault.getMarkdownFiles()`, `getAbstractFileByPath`, `metadataCache.getFileCache`, `getAllTags` |
| `src/adapters/obsidian/excluded-files.ts` | over `isUserIgnored` / `getConfig('userIgnoreFilters')` / `vault.on('config-changed')` (D5) |
| `src/ui/settings/index-scope-group.ts` | the group (D7) |

```ts
export interface NoteFacts {
  readonly path: string;                       // vault path with extension
  readonly tags: readonly string[];            // as getAllTags gives them, '#' kept
  readonly frontmatter: Readonly<Record<string, unknown>> | null;
}
export type Decision =
  | { readonly inScope: true }
  | { readonly inScope: false; readonly reason: 'not-markdown' | 'not-included' | 'excluded' | 'excluded-by-obsidian' | 'obsidian-unavailable' | 'pending' };
```

`reason` exists for L5/L6 and tests only; it is never logged per note (D9). `IndexScope.properties()` returns `{ indexed: ReadonlySet<string>, returnable: ReadonlySet<string> }` of lower-cased names, plus `isIndexed(name)` and `isReturnable(name)` (case-insensitive), for L5 and L7/L9.

### D2. Glob matching: `picomatch` 4.0.7, `posix`, `noextglob` (Q2; pick 2's fact changed) — accepted by Christoph on 2026-12-07, index-scope gate P

`picomatch` 4.0.4 to 4.0.7 have a ReDoS on single-branch repeated extglob patterns (VulnCheck, "picomatch through 4.0.7"): measured here, `+(*a)` against `"a" × 28 + "b"` takes **16.3 s** in 4.0.7 (1.0 s at 24 characters in both 4.0.4 and 4.0.7). A rule is typed by the user and run against every note path on every count, so one such line would freeze Obsidian. Therefore:

- **Version:** `picomatch` **4.0.7** (the latest; same API, no dependencies, the same single guarded `process` use in `lib/utils.js`), pinned exactly, instead of pick 2's 4.0.4. `@types/picomatch` 4.0.3 (dev, exact; it ships `posix.d.ts`). The plugin's `tsconfig.json` keeps `types: []` (an explicit import still resolves `@types/picomatch`).
- **Entry:** `import picomatch from 'picomatch/posix'`: `posix.js` loads `lib/picomatch.js` directly and skips `index.js`, the only caller of the `navigator.platform`/`process.platform` check; paths are vault paths with `/` on every OS.
- **Options:** `{ dot: true, noextglob: true, strictBrackets: true }`; case-sensitive (no `nocase`, like folder rules and like vault paths on a case-sensitive file system); **no `basename`/`matchBase`**: a pattern is matched against the whole vault path, so `*.md` matches top-level notes only and `**/*.md` every note (one rule to learn; the README and the box's description say so). `dot: true` because a vault user expects `**` to cover `.private/` folders too (Obsidian's own hidden folders hold no notes the vault lists).
- **Refused at save** (`compileGlob` gives the reason, D3): an empty pattern; a pattern starting with `!` ("Use the other list instead of `!`"; picomatch would negate, which inverts an exclude rule into "exclude everything else"); a pattern holding an extglob opener `?(`, `*(`, `+(`, `@(` or `!(` ("Extended patterns like +(…) are not supported"; with `noextglob` they would silently match literally); a pattern `picomatch.makeRe` rejects (with `strictBrackets` an unclosed `[`, `{` or `(` throws "Missing closing …"; the reason shown is a fixed text, not picomatch's message). Measured: with `noextglob`, `+(*a)` takes 0 ms.
- **Rejected:** `minimatch` 11 (two dependencies, larger), an own glob (more code and tests to get right), `picomatch` 4.0.4 (older, same ReDoS, nothing gained).

Bundle: picomatch 4.0.7 through `posix` with these options, esbuild `--minify --format=cjs --target=es2018`: **23,937 bytes** (8,632 gzip). `tests/bundle.test.cjs` check 3 (loads where only `obsidian` can be required) holds because the `process` use is guarded and `posix.js` never calls it; `no-restricted-globals` lints only `src/`.

### D3. The rule line syntax and how it round-trips (Q1) — accepted by Christoph on 2026-12-07, index-scope gate P

A line is `kind ":" value`. The kind is one of `folder`, `glob`, `tag`, `property`, in any case, with spaces around it allowed; the value is everything after the **first** `:`, trimmed, so a value may hold spaces, `:` and `=` (`folder: Meeting notes: 2026`).

| Kind | Value as stored | Invalid when |
|---|---|---|
| `folder` | path with leading and trailing `/` removed; inner text kept as typed | empty after trimming; holds `\` ("use / between folders") |
| `glob` | as typed (trimmed) | D2's refusals |
| `tag` | without the leading `#` (one), as typed otherwise | empty; holds a space |
| `property` | `name` alone, or `name` and `value` split at the **first** `=` with both trimmed | empty name; `name =` with an empty value ("leave out = to match any value") |

- **No comments.** A `#` at the start of a line is not a comment: such a line has no kind and is invalid ("A rule starts with folder:, glob:, tag: or property:. For a tag write tag: #secret."), which catches the likely slip of typing a bare tag. Comments would need storing text that is not a rule; the descriptions carry the explanation instead.
- **Blank lines** are dropped.
- **Stored structured, invalid lines kept.** Each list (`includeRules`, `excludeRules`) is stored as an array of entries in the order typed: `{ kind: 'folder' | 'glob' | 'tag', value }`, `{ kind: 'property', name, value? }`, or `{ kind: 'invalid', text }` for a line that did not parse (its text, trimmed). Invalid entries are never used; they are kept so the box does not lose what the user typed (spec "Invalid rules are shown and ignored"). An entry whose shape is valid but whose value fails a check at load (for example a glob refused by a later version) is turned into `invalid` in memory, with the reason, and shown; a malformed entry (wrong types, unknown kind) is dropped with the section's fallback warning (plugin-settings "One malformed entry in a list").
- **Shown back** as `kind: value` per entry (`tag: #secret`, `property: name = value`, invalid entries as their text), in stored order. So `Folder:  Private/ ` becomes `folder: Private` after the box is left; this is the only rewrite.
- `parseRuleLines(text)` returns `{ lines: StoredRuleLine[], issues: { line: number, reason: RuleIssue }[] }` with line numbers counted in the text as typed (blank lines counted), so the message matches what the user sees until the box is redrawn.

### D4. The decision (Q3, Q7) — accepted by Christoph on 2026-12-07, index-scope gate P (order as changed by UPDATE-1)

`compileScope(settings)` turns the two lists into matchers once per save (globs compiled once); `decide(facts, compiled, excluded)` is pure. `pending` means exactly "the answer depends on metadata not read yet", so it is checked before any step that would need that metadata:

1. Not `.md` (case-insensitive extension) → `not-markdown`.
2. Toggle on: `excluded === 'unavailable'` → `obsidian-unavailable`; `excluded === true` → `excluded-by-obsidian`.
3. A path rule (folder, glob) in "Exclude rules" matches → `excluded`.
4. Include rules present, none of the path include rules matches, and no tag or property include rule exists → `not-included` (no metadata can bring the note in).
5. `facts === null` (metadata not read) and a tag or property rule exists in either list → `pending` (spec "A note whose metadata is not read yet…"); path-only rules decide without metadata (steps 3 and 4).
6. A tag or property exclude rule matches → `excluded`.
7. Include rules present and none matches → `not-included`.

Exclusion is checked before inclusion, and a `pending` note is never in scope, so an unknown never leaks into scope. Examples: include `tag: x` with unread metadata → `pending` (not `not-included`), so the count's "not decided yet" and L6's diff (D6) can tell "not yet known" from "left scope"; include `folder: P` and exclude `tag: s` with unread metadata: `Q/a.md` → `not-included` (step 4: no path include rule matches and no tag or property include rule exists; an exclude rule can never bring a note in), `P/a.md` → `pending` (step 5: the exclude tag rule may still apply).

- **Folder:** `path === folder` never matches (a note is not a folder); `path.startsWith(folder + '/')`, case-sensitive.
- **Tag:** both sides lower-cased without `#`; matches when equal or when the note's tag starts with `rule + '/'`.
- **Property name:** the first frontmatter key equal to the rule name case-insensitively (Obsidian treats names case-insensitively; a note holding two keys that differ only by case is matched by either).
- **Property exists:** the key is present, whatever its value, `null` and empty included (Obsidian shows such a property as present).
- **Property equals (Q3):** values compare as text: the rule value trimmed; the property value by its YAML type as Obsidian's frontmatter gives it: string trimmed; boolean as `true`/`false`; number by `String(n)`, and if the rule value is a number (`Number(value)` finite) the two compare as numbers (`3` = `3.0`); a date is a string in the parsed frontmatter (`2026-01-01`) and compares as text; all text compares case-insensitively (`True` = `true`, so `"true"` and `true` are equal). A list matches when any element matches by the same rule; `null`, a missing key and an object never equal anything. `metadataTypeManager` (undocumented) is not used: the stored YAML value decides, so a note matches the same way whatever type the user assigned the property in Obsidian.

### D5. Obsidian's "Excluded files" (Q4; pick 4's fact changed) — accepted by Christoph on 2026-12-07, index-scope gate P: fail closed

`ObsidianExcludedFiles` (`src/adapters/obsidian/excluded-files.ts`) reads `app.metadataCache` and `app.vault` through a local, defensively typed view (`typeof x?.isUserIgnored === 'function'`), never through `as any` spread around:

1. `isUserIgnored(path)` exists → its answer (Obsidian's own cache and semantics).
2. Else `vault.getConfig('userIgnoreFilters')` exists → evaluate the list as Obsidian does (each entry trimmed, empty skipped, `/…/` longer than 2 → `RegExp(inner, 'i')`, else `RegExp('^' + escape(entry), 'i')`, a bad expression skipped and logged at warn once without its text); compiled once per distinct list (compared by `JSON.stringify`).
3. Neither → `'unavailable'`, and one warn per session ("Obsidian's excluded files cannot be read; no note is in scope while Use Obsidian's excluded files is on").

**Fail closed (Q4).** With the toggle on and `'unavailable'`, every note is out of scope (`obsidian-unavailable`); the group shows why and how to change it (D7). Failing open would index notes the user excluded in Obsidian on the day Obsidian renames an internal method, and those notes would reach a language model through a consumer; that cannot be undone, while an empty scope only delays indexing and says so. The toggle off makes Latent ignore Obsidian's list deliberately.

**Change event.** Where `vault.on` accepts `'config-changed'` (Obsidian 1.15.1 triggers it from `setConfig` and when `app.json` is reloaded; its own metadata cache, search view and property manager listen to it, as 1.12.4's metadata cache and search view already did), the adapter subscribes and calls its listeners when the key is `userIgnoreFilters`; `IndexScope` then emits `changed` (D6). The subscription is through `plugin.registerEvent`, so it ends on unload. Without the event the decision is still read live at each call; L6 owns a periodic resync for that case. AGENTS.md's new pitfall lists these three undocumented names to re-check after each Obsidian update.

Not mirrored on purpose: Obsidian's plain entries are case-insensitive prefixes without a folder boundary; Latent's own `folder:` rule is case-sensitive at a folder boundary (pick 3). The README says so. (Finding F1.)

### D6. The service and the event (Q5, Q6) — accepted by Christoph on 2026-12-07, index-scope gate P; the announcement as worded by UPDATE-1

`IndexScope` (`scope.ts`), one per plugin, created in `main.ts` with the store, the two ports, the logger and `now()`:

- Holds the compiled scope; recompiles on the store's `indexScope` change event (one per save, D7), never per keystroke.
- `decide(path)`: `vault.facts(path)` → `decide(...)`. `decideFacts(facts)` for callers that already hold facts.
- `count()`: one pass over `markdownPaths()` → `{ inScope, total, pending }`. Cost: per note one `getFileCache` lookup, `getAllTags` only when a tag rule exists, the compiled matchers and at most one `isUserIgnored` (Obsidian caches its answer per path). Estimated at a few tens of milliseconds for 10,000 notes on desktop; it runs only on save, when the group is shown and on a scope event while the group is open, never per keystroke, and the time is logged at debug. Task 2.1 measures 10,000 fake notes in `node:test` (fails above 1,000 ms, loose enough for slow CI runners; a phone is slower, so this is the guard against an accidental per-note cost such as recompiling a glob).
- **Event** through core's `Emitter`: `changed` with `{ cause: 'rules' | 'obsidian-excluded-files' | 'properties' }`, no values. `rules` covers both lists and the toggle; `properties` covers both allowlists. Emitted after the recompile, once per save (a save that changes rules and a property list emits both). `subscribe(listener)` returns the unsubscribe function.
- **For L5/L6 (a sentence, not code):** on `rules` or `obsidian-excluded-files`, L6 calls `decide` for every indexed path and every vault note and diffs against the set it holds: notes that left scope are removed from the index, notes that entered are queued; on `properties`, L5 re-embeds only if `indexed` changed and L7/L9 read `returnable` at answer time.

### D7. Settings section and group (Q1, Q5) — accepted by Christoph on 2026-12-07, index-scope gate P

Section `indexScope` (`src/core/index-scope/settings.ts`), one line in `main.ts`'s `sections` and `Values`:

| Key | Type, default | Fallback on load |
|---|---|---|
| `useObsidianExcludedFiles` | boolean, `true` | not a boolean → `true`, named in `fellBack` |
| `includeRules`, `excludeRules` | array of rule entries (D3), `[]` | not an array → `[]`, named; a malformed entry dropped, the field named |
| `indexedProperties`, `returnableProperties` | array of strings, `[]` | not an array → `[]`, named; non-strings and blanks dropped, repeats (case-insensitive) dropped keeping the first |

New keys with defaults: no migration, `SETTINGS_VERSION` stays 1. Unknown keys inside entries are kept (the store keeps unknown top-level keys; entries are written back as read plus the known fields).

Group "Index scope" (`indexScopeTabGroup`, id `index-scope`, **order 200**), `src/ui/settings/index-scope-group.ts`, same rows on desktop and mobile, no button:

1. **"Use Obsidian's excluded files"**: declarative `toggle`, key `useObsidianExcludedFiles`. Description: "Notes in Obsidian's Settings → Files and links → Excluded files are not indexed." When the adapter answers `'unavailable'` and the toggle is on, a line under it: "This version of Obsidian does not let Latent read its excluded files, so no note is in scope. Turn this off to use only the rules below."
2. **"Include rules"**, 3. **"Exclude rules"**: `render` rows (`name`, `desc`, `aliases` such as "folder", "glob", "tag", "property", so the search finds them) with `addTextArea` (about 4 rows, monospace class in `styles.css`), filled with `formatRuleLines`; the input's `change` event (fired when the box is left; Chromium also fires it when the box's window closes, so closing Settings or quitting Obsidian saves what was typed (found at VERIFY-1, W1; accepted by Christoph on 2026-12-07 at gate V)) parses the text, saves the lines through the context, and shows the issues as "Line 2: not a valid glob (missing ])." under the box; `input` events save nothing. Descriptions give the syntax: "One rule per line: folder: Private, glob: **/*.secret.md, tag: #secret, property: share-with-ai = true. An empty list includes every note." / "Notes that match any line are never indexed, even when an include rule matches."
4. **Count**: a `render` row without a control, text "312 of 1,204 notes in scope" (numbers with the locale's thousands separator), plus "; 40 not decided yet (Obsidian is still reading them)" while `pending > 0`. Counted when the row renders, after each save of the section and on an `obsidian-excluded-files` event while the tab is shown (subscribed through `onShow`, ended on hide, as the embedding group does).
5. **"Indexed properties"**, 6. **"Returnable properties"**: `render` rows with a text field, comma-separated names, saved on `change` (as in item 2, closing Settings or quitting Obsidian while the field has the cursor saves what was typed; accepted by Christoph on 2026-12-07 at gate V) (`parsePropertyNames`: split on `,`, trim, drop blanks and case-insensitive repeats, keep the first spelling), shown back joined by `, `. Descriptions: "Properties embedded with each section, for example status, project. Empty: none." / "Properties that may be returned with results to other plugins and AI tools. Empty: none."

`SettingsContext` gains `indexScope: IndexScopeActions` (`get()`, `setRules(list, lines)`, `setProperties(list, names)`, `count()`, `obsidianExcludedFilesAvailable()`, `subscribe(listener)`), so the group is tested with a fake context (as `tests/embedding-group.test.cjs`).

### D8. Where the count and decisions read metadata — accepted by Christoph on 2026-12-07, index-scope gate P

`ObsidianVaultNotes.facts(path)`: `getAbstractFileByPath(path)` must be a `TFile`; `getFileCache(file)` null → `null`; else `{ path, tags: getAllTags(cache) ?? [], frontmatter: cache.frontmatter ?? null }`. `markdownPaths()` is `getMarkdownFiles().map(f => f.path)`. No note content is read: tags and frontmatter come from Obsidian's cache, which Obsidian builds for every note anyway.

### D9. Log points — accepted by Christoph on 2026-12-07, index-scope gate P

| Source | Level | When | What | Redacted / never |
|---|---|---|---|---|
| `index-scope` | info | each saved change of the section (after the recompile) | `Index scope changed`, details: `{ include: { folder, glob, tag, property, invalid }, exclude: {…}, useObsidianExcludedFiles, inScope, total, pending, indexedProperties: n, returnableProperties: n }` (counts only) | no rule value, property name or path |
| `index-scope` | warn | each invalid line at load and at save | `Invalid scope rule`, details `{ list: 'include' \| 'exclude', line, reason }` | never the line's text |
| `index-scope` | warn | once per session | `Obsidian's excluded files cannot be read` (and whether the toggle is on) | — |
| `index-scope` | warn | once per distinct list | `An Obsidian excluded-files entry is not a valid regular expression`, details `{ index }` | never the entry |
| `index-scope` | debug | each saved change | `Index scope rules`, details: the stored lines and property names | values only here |
| `index-scope` | debug | each count | `Index scope counted`, details `{ inScope, total, pending, ms }` | — |
| `index-scope` | debug | scope event | `Index scope event`, details `{ cause }` | — |

No per-note decision is logged at any level, and no path at info or warn. The keys used in details (`list`, `line`, `reason`, counts) are not on the redaction list, so the recording-log tests check the texts directly. Note: redaction does not hide rule values at debug; the user sets debug on purpose, and the debug line is the only way to support a "why is this note out of scope" question.

### D10. Version and beta (picks 10, 11) — accepted by Christoph on 2026-12-07, index-scope gate P (carries the accepted picks)

ARCHIVE, after the archive and before the draft PR: push `feat/index-scope`, check `git ls-remote --tags origin '0.3.0-beta.*'`, `gh workflow run release.yml --ref feat/index-scope -f version=0.3.0-beta.1` (next free N), report it; then bump `package.json`, `package-lock.json`, `manifest.json` to `0.3.0` and add `"0.3.0": "1.15.1"` to `versions.json` as the last commit. `AGENTS.md` and `docs/ci-and-releases.md` already state the rule (model-sources); unchanged.

## Libraries

| Need | Library | Decision |
|---|---|---|
| Glob matching | `picomatch` 4.0.7 (`posix`, `noextglob`) | **Chosen** (D2): no dependencies, small, the guarded Node check skipped by `posix` |
| Glob types | `@types/picomatch` 4.0.3 (dev) | **Chosen**: has `posix.d.ts` |
| Glob matching | `picomatch` 4.0.4 | Rejected: older, same ReDoS |
| Glob matching | `minimatch` 11.0.10 | Rejected: two dependencies (`brace-expansion`, `@isaacs/nonrecursive-glob-match`) |
| Glob matching | own code | Rejected: more code and tests to get right |
| Tags | Obsidian `getAllTags` | **Used** (adapter): frontmatter and inline tags |
| Frontmatter | `CachedMetadata.frontmatter` | **Used** (adapter); `parseFrontMatterEntry` not needed (D4 matches names case-insensitively itself) |
| "Excluded files" | `metadataCache.isUserIgnored`, `vault.getConfig`, `vault.on('config-changed')` | **Used**, undocumented, defensively (D5) |

## Platform differences

None in behaviour: the same rules, rows and decision on Windows, macOS, Linux, iOS and Android. Vault paths use `/` everywhere, so globs never see `\`. Case: folder and glob rules are case-sensitive on every OS, also where the file system is not (macOS, Windows) (Finding F1). Mobile: the text areas are Obsidian's; the count on a large vault is the only cost that grows with the device, measured in the "(human, mobile)" check.

## Risks / Trade-offs

- **Undocumented Obsidian APIs** (D5) can change in any update → defensive typing, fail closed, a visible message, a warn once, the AGENTS.md pitfall and a stub test per branch.
- **Fail closed surprises** a user whose Obsidian lacks the API → the group says why and offers the toggle.
- **Fail closed is unchecked on mobile**: the three undocumented names were read only in the desktop app; if the phone app lacks both read paths, the phone's scope is empty with the toggle on → the "(human, mobile)" check in task 5.1 checks the count is above 0 and that an Obsidian exclusion on the phone lowers it, on the beta before the PR is marked ready.
- **Case-sensitive folder rules vs case-insensitive Obsidian entries** may surprise → README; F1.
- **Invalid lines are stored** (as text) → they never apply, show a reason, and are logged by number only.
- **Save on window close**: observed in Obsidian 1.15.1 desktop (VERIFY-1); a half-typed rule is saved on close and shows in the box and the count next time → accepted by Christoph on 2026-12-07 at gate V (closing the window counts as leaving the box); task 5.1 (c) records it.
- **A rule with a huge number of lines** costs per note → compiled once per save; the count test guards against regressions.

## Evidence

| Fact | Checked how | Result |
|---|---|---|
| Latent `origin/main` | `git fetch`, `git log origin/main` | `bf74b85` (PR 10, model sources); local `main` was at `5f7a9a9`, fast-forwarded; `feat/index-scope` created from `bf74b85` |
| Versions, tags, PRs | `package.json`, `manifest.json`, `git tag`, `gh pr list` | `0.2.0`; tags `0.2.0`, `0.2.0-beta.1`, no `0.3.0*`; no open PR |
| Specs | `ls openspec/specs` | `diagnostics-logging`, `embedding-model`, `plugin-settings`; no `index-scope` |
| Sections and groups | `src/main.ts`, `settings.ts` files | `diagnostics` (900), `embedding` (group 100) |
| picomatch versions | `npm view picomatch time` | 4.0.4 (2026-03-23), 4.0.5, 4.0.6, **4.0.7 (2026-08-24), latest** |
| picomatch 4.0.7 package | `npm pack` into a scratch folder | no dependencies; `lib/` 61,895 bytes; one `process` use, guarded, in `utils.isWindows`, called only from `index.js`; `posix.js` = `require('./lib/picomatch')` |
| ReDoS | scratch script, `posix`, Node | `+(*a)` vs `a`×28+`b`: 16,293 ms (`{dot}`), 0 ms with `noextglob`; ×24: 1,025 ms in 4.0.4 and 4.0.7 |
| Invalid patterns | `makeRe` with `strictBrackets` | `a[`, `[abc`, `a{b`, `(a` throw "Missing closing"; `''` throws; `**/{x,y}.md` ok |
| Options | scratch script | `**/*.secret.md` matches `x.secret.md` and `a/b/x.secret.md`; `*.md` does not match `a/x.md` without `basename`; `**` matches `.trash/a.md` only with `dot` |
| Bundle size | esbuild 0.x from the repo, `--minify --format=cjs --target=es2018` | 23,937 bytes, 8,632 gzip |
| Types | `npm pack @types/picomatch@4.0.3` | has `posix.d.ts`, options `noextglob`, `strictBrackets`, `windows` |
| Obsidian "Excluded files" | `grep` in `~/Library/Application Support/obsidian/obsidian-1.15.1.asar` (and the installer's 1.12.4) | `isUserIgnored(path)` over `userIgnoreFilters`; `/…/` → `RegExp(inner,'i')`, else `RegExp('^'+escape,'i')`; bad regex → console error, skipped |
| Change event | same | `setConfig` → `trigger('config-changed', key)`; metadata cache, search and property manager listen for `userIgnoreFilters` |
| Typings | `node_modules/obsidian/obsidian.d.ts` 1.16.0 | no `isUserIgnored`, `getConfig` or `config-changed`; `getAllTags`, `getMarkdownFiles`, `addTextArea`, declarative `textarea` present |
| Excluded files on mobile | not checked | the phone app is a separate build; `isUserIgnored`, `getConfig('userIgnoreFilters')` and `config-changed` were read only in the desktop asar; the "(human, mobile)" check in task 5.1 covers it |
| Dev-instance check | not run | the asar read above answers what a `browser_evaluate` would; VERIFY's manual checks exercise it live |

### Requirement → test

| Requirement | Test (`node:test`) |
|---|---|
| A note is in scope only when the rules allow it | `tests/index-scope-decide.test.cjs`: empty lists; `.md` only (`.MD`, `.pdf`, `.canvas`); include narrows |
| Exclusion wins over inclusion | same: include + exclude per kind; include + Obsidian excluded |
| Rules are written one per line with a kind | `tests/index-scope-rules.test.cjs` (parse, kinds in any case, blank lines, values with `:` `=` spaces) |
| Folder and glob rules match the note's path | `tests/index-scope-decide.test.cjs` (folder boundary and case) and `tests/index-scope-glob.test.cjs` (depth, dot, case) |
| Tag and property rules match the note's metadata | `tests/index-scope-decide.test.cjs` (tag case, `#`, nested, `#secretive`; property exists/null, equals bool/number/`3.0`/date/text case, list, missing, object, name case) |
| Invalid rules are shown and ignored | `tests/index-scope-rules.test.cjs` and `tests/index-scope-glob.test.cjs` (each refusal with its line number; valid lines kept); `tests/index-scope-group.test.cjs` (messages under the box; invalid lines shown again) |
| Rule boxes are saved when they are left | `tests/index-scope-group.test.cjs`: `input` saves nothing; `change` saves; round-trip to `kind: value` (window close: manual check 5.1 (c)) |
| Obsidian's excluded files are honoured | `tests/obsidian-excluded-files.test.cjs` (stub app: `isUserIgnored`; fallback semantics incl. case, prefix, `/…/`, bad regex; `config-changed` only for `userIgnoreFilters`); `tests/index-scope-decide.test.cjs` (toggle off) |
| No note is in scope when Obsidian's excluded files cannot be read | `tests/obsidian-excluded-files.test.cjs` (unavailable); `tests/index-scope-decide.test.cjs` (fail closed); `tests/index-scope-group.test.cjs` (the line in the group) |
| Metadata not read yet | `tests/index-scope-decide.test.cjs`: `pending` with tag/property rules (include `tag: x` → `pending`; include `folder: P` + exclude `tag: s`: `Q/a.md` → `not-included`, `P/a.md` → `pending`), decided by path otherwise; `tests/index-scope-service.test.cjs` (`count().pending`) |
| The user sees how many notes are in scope | `tests/index-scope-service.test.cjs` (count, pending, 10,000 notes under 1,000 ms); `tests/index-scope-group.test.cjs` (text, thousands separator, pending text, recount after save) |
| Property allowlists say which properties may be embedded and returned | `tests/index-scope-settings.test.cjs` (defaults, fallbacks); `tests/index-scope-service.test.cjs` (`isIndexed`/`isReturnable`, independent lists, no effect on scope) |
| Property names are entered as a list | `tests/index-scope-settings.test.cjs` (`parsePropertyNames`); `tests/index-scope-group.test.cjs` (saved on `change`, shown normalised) |
| The Index scope group holds the scope settings | `tests/index-scope-group.test.cjs` (rows, order, same on mobile, no button); `tests/settings-tab-groups.test.cjs` (order 100, 200, 900) |
| Scope changes are announced | `tests/index-scope-service.test.cjs`: one `rules` event per save, `properties` separately, `obsidian-excluded-files` from the port, none while typing, no values in the event |
| Index scope logs counts and invalid rules | `tests/index-scope-service.test.cjs` with the recording log: each D9 line; the unavailable warn once |
| Rule values and note paths are logged only at debug | same: no info/warn text or detail holding a rule value, property name or path; no per-note line at any level |
| plugin-settings: three groups in order | `tests/settings-tab-groups.test.cjs`, `tests/settings-tab.test.cjs` (keys go to `indexScope`), `tests/plugin-load.test.cjs` (`settingsVersion` 1, nothing written at load) |

## Findings for later changes

Christoph wants no new known gaps; these are findings with where each belongs.

- **F1 (this change, README).** Obsidian's plain "Excluded files" entries are case-insensitive prefixes without a folder boundary; Latent's `folder:` is case-sensitive at a boundary. Documented, not unified.
- **F2 (L6).** Without `config-changed` (a future Obsidian), a change in Obsidian's list reaches the index only at L6's periodic resync.
- **F3 (L5/L6).** A note's tags or frontmatter changing can move it in or out of scope; this change gives no per-note event. L6 re-decides on `metadataCache.on('changed')`.
- **F4 (L5).** Property values chosen by "Indexed properties" are embedded with the sections; whether their names are embedded too, and how lists are written, is L5's.
- **F5 (L7/L9).** "Returnable properties" filters what results carry; the API option to ask for properties is L7/L9's; the property names themselves are returnable only if listed.
- **F6 (L5/L6).** A file renamed from `.md` to another extension leaves scope through the same diff as a rule change.
