# Proposal: hybrid-search

## Why

Since `index-sync` (PR 15) the index is kept on each device and follows the vault on its own, but nothing reads it: there is no search. Search is Latent's first goal, and the public API (L9), the MCP endpoint (L11) and the query view (L10) will all serve it. Semantic search alone misses exact names, codes and rare words; keywords alone miss paraphrases and the other language (the vault mixes German and English). So both run and their rankings are fused.

A phone without the model, or with "Index on this device" off, must still answer queries (product decision 2026-12-05: "indexing on mobile is opt-in, queries always work"). So the keyword part runs on every device and never needs the model.

This change is **L7a**, the first half of roadmap row L7 (split at the hybrid-search BRIEF, pick 1). `related` and `readSection` follow in `related-and-read` (L7b). Christoph accepted its scope on 2026-12-07 in the hybrid-search BRIEF thread (picks 1 to 11: "All OK, let's go!", 22:15:50Z).

## What Changes

- **A keyword index in memory** (`minisearch` 7.2.0, BM25+): one document per section, with the fields title, aliases, heading path, tags, the "Indexed properties" and the section's cleaned text; accents folded, no stemming, prefix match on the last query word, fuzzy match (one edit) from five letters, field boosts title 3, aliases 3, heading path 2, tags 2, text 1. It is **never stored on the device**: it is built after the load by reading the notes in scope (nothing is embedded for it) and kept current by the same runs that keep the vectors current; a run that embeds first puts the notes the keyword index lacks into it, so the keyword index is complete in seconds after a start whatever the embedding does. While it is being built, search answers with `partial: true`.
- **Keyword search on every device.** The keyword part follows the vault also when the model is missing or "Index on this device" is off: those runs read and tokenize the notes in scope and never embed. "Index on this device" off now stops automatic **embedding**, not the keyword index; a pause still stops all reads until Resume or a restart. This supersedes one part of ADR 0007 decision 2, through the new **ADR 0008 "Keyword search follows the vault on every device"** (accepted by Christoph on 2026-12-07 at gate P).
- **Search over the index** as a core service: `search(query, { limit, level, mode, where, signal })`. `mode` `hybrid` (default), `semantic` or `keyword`; `level` `section` (default) or `note`; `limit` 1 to 100 (default 10). Semantic search is a dot product over the stored vectors with the query embedded in the worker; the model loads on the first semantic query when no run loaded it, and stays loaded. The keyword and the vector rankings are fused by **reciprocal rank fusion** (k 60, equal weights) after a long section's parts are merged into their best part. Scores are rank-only, between 0 and 1, comparable within one response only.
- **Responses** carry `results`, `partial` and the `mode` that actually ran (a hybrid query without the model, with a model that cannot load, or while the saved index loads answers by keyword and says so; a failed load is not tried again until the model files change or Obsidian restarts). Each hit carries the note path, title, heading path, a line hint, a snippet read from the current note and a score; never chunk ids, vectors, part numbers, storage keys or model details. Errors carry a stable code: `not-ready`, `invalid-argument`, `aborted`, `backend-failed`, `internal`.
- **`where` filters**, applied before ranking so `limit` counts only matching hits: `tag` (nested), `folder`, `property` (`exists`, `eq`, `ne`, `contains`, `lt`, `lte`, `gt`, `gte`), `modified` (`after`, `before`), and `all`, `any`, `not`. A property filter works only on a property in "Returnable properties"; any other property, and any unknown filter kind, is `invalid-argument`.
- **Every hit is checked with the index scope again** before it is returned (finding F13), and snippets are read only from notes in scope.
- **A search modal**: the command "Latent: Search notes" (desktop and phone) opens a modal: type, see title, heading path and snippet per hit, the mode that ran and "partial" when it is; Enter or a click opens the note at the section. It is the interim test surface until the query view (L10).
- **Logging**, source `retrieval`: the keyword index built (info), each query's modes, filter kinds, counts and times per stage (debug), a failed query with its code (warn). Never the query text, a snippet, note text or a path.
- **Status texts** in the "Index" group say that keyword search works while the model is missing or the device toggle is off, and the toggle's description changes with its meaning.
- Docs: `docs/architecture.md` (the `retrieval` part, the libraries table), `AGENTS.md` (status line, a "Retrieval" pitfall, the "Vault index" pitfall's trigger rule), `README.md` ("Searching").

## Capabilities

### New Capabilities

- `retrieval`: search over the index (meaning plus keywords, modes, levels, filters, scores, snippets, partial answers, errors), the search modal and the search log. The name is already in `openspec/config.yaml`.

### Modified Capabilities

- `vault-index`: the keyword index follows the index's runs, also with the model missing or the device toggle off. MODIFIED: "A build runs on the user's action or on its own", "A build needs the downloaded model", "The index can be deleted on this device", "Without the model the index is kept and the status says so", "The index follows vault changes", "The index starts on its own when it can", "Indexing on this device can be switched off", "Automatic runs open no notice", "The status shows when the index is paused or not kept up to date", "An unchanged note is not read again" (unless the keyword index lacks it), "A reconcile catches what events missed" (every 30 minutes while not paused; embeds only with the toggle on and the model), "The index logs its automatic runs" (reason `device-off`; a run that only kept the keyword index current ends at debug). ADDED: "A keyword index follows the vault on every device", "The keyword index is never stored on the device".

`index-scope`, `plugin-settings`, `embedding-model` and `diagnostics-logging` keep their requirements: the scope decision, the allowlists and the redaction are used as they are, and no setting is added.

## Settings, log output, public API

- **Settings:** none. No new key in `data.json`, no migration, `SETTINGS_VERSION` stays 1. "Index on this device" keeps its key and values; only its meaning narrows to embedding (ADR 0008) and its description changes.
- **Log output:** new source `retrieval` (core): info `Keyword index built` (notes, sections, ms); debug `Search` per query (mode asked and run, filter kinds, `limit`, `level`, hits per list and fused, `partial`, ms per stage: keyword, embed, vector, fuse, snippets); warn `Search failed` (code, mode asked). Never the query text, snippets, note text, headings or paths at any level. Existing `vault-index` and `embedding-model` lines stay (design D12).
- **Public API:** none in this change. The core service's request, response and error shapes are designed so L9 can map them to `api.v1` additively (design D1).

## Out of scope

- `related` and `readSection` with `stale` (L7b `related-and-read`); `findNote`, the outline and `links` (L8); `api.v1`, the types package and the API report (L9); the query view (L10); the MCP endpoint (L11).
- Metadata in results (the API sketch's `Hit.meta` and `fields`), facets, `listNotes`, boosts by property (v1.x).
- Unloading the model when idle; any tuning setting.
- Any change to how sections are split or embedded (`CHUNKER_VERSION` stays 1); storing the keyword index; whole-bucket rewrites (S1); orphaned databases (F10).
- Edits to `.github/workflows/*` or `.github/scripts/*`; Latent's own `dev:obsidian` script (L-6, L-7).

## Known gaps

None fixed or partly fixed. L-6 and L-7 (UI checks borrow Copilot Agents' dev instance) and L-8 (Settings in its own window on Obsidian 1.15) shape the manual checks. No new gap: what this change cannot do is listed in design.md "Findings for later changes", each with the change it belongs to.

## Impact

- New: `src/core/retrieval/` (text handling, keyword index, filters, vector search, fusion, snippets, the search service, errors), `src/ui/search/search-modal.ts`, `tests/fixtures/retrieval/` (German and English notes), ADR 0008 (Accepted).
- Changed: `src/core/vault-index/vault-index.ts` (feeds the keyword index, keyword-only runs), `index-sync.ts` (what starts with the device off or the model missing), `status.ts`, `status-message.ts`, `src/ui/settings/vault-index-group.ts` (toggle description), `src/main.ts` (wiring, the command `search-notes`), `docs/architecture.md`, `AGENTS.md`, `README.md`.
- New runtime dependency: `minisearch` `7.2.0` (exact; MIT, no dependencies, about 18 KB minified). Version `0.6.1` → `0.7.0` at ARCHIVE; the BRAT beta `0.7.0-beta.N` is cut from `feat/hybrid-search` at gate V.
