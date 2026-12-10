# Proposal: search-cutoff-api

## Why

Since `0.16.0` (the `search-cutoff` change) Latent answers an off-topic query with nothing. Core knows why: it computes a band per hit (`strong`, `weak`, `keyword`) and a count of the candidates the cutoff dropped. But `api.v1` copies only the fields it names, so neither reaches a caller. An agent sees `results: []` and cannot tell "nothing in the vault is close enough" from "nothing indexed", so it may retry, widen or give up for the wrong reason. It cannot ask "show me what you have anyway" when the user's "Result cutoff" is strict, and it treats a hit that passed only by a keyword match below the floor like a strong one. The search panel has the same blind spot: it shows "No matching notes." for an answer the cutoff emptied (`search-cutoff` finding F7).

Exposing the band and the count, and a per-call level, lets callers act on what Latent already knows, without handing out the raw similarity, which is a model detail (ADR 0013). The MCP tools (L11) will pass the same option and fields from day one.

## What Changes

- `api.v1.search` and `api.v1.related` take an optional `relevance` option (`'all' | 'loose' | 'normal' | 'strict'`). Without it the user's "Result cutoff" applies, as today. `all` runs no cutoff (the setting's `Off`). A caller may ask for stricter or looser than the setting: the cutoff is quality, not access control. An unknown value is `invalid-argument`.
- Each hit gets an optional `match` (`'strong' | 'weak' | 'keyword'`, an open enum): how it passed the cutoff. It is absent when no cutoff ran.
- The answer gets an optional `cut`: how many candidates the cutoff dropped, `0` included, whenever a cutoff ran; absent when none ran. `results: []` with `cut > 0` means "nothing relevant".
- `supports('relevance')` is true. `apiVersion` stays `1.0.0` (ADR 0011).
- Core's search and related take the per-call level on the request; it wins over the setting.
- The fake of `obsidian-latent/testing` models the cutoff by shared words and takes the user's level as an option; the conformance suite gets cases for `relevance`, `match` and `cut` that hold for every backend.
- The search panel: an empty answer with `cut > 0` shows "No notes match closely enough." and a "Show weaker matches" button that repeats the same search once with `relevance: 'all'`; any other empty answer keeps "No matching notes."; a hit whose `match` is `weak` gets a muted score bar.
- The `public-api` debug line `API call` gets `relevance` (when the call named one) and `cut` (when present).
- Docs: `docs/api.md`, `AGENTS.md`, `docs/architecture.md`, `README.md`; both API reports updated on purpose.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `public-api`: the `relevance` option, `Hit.match`, `SearchResponse.cut`, `supports('relevance')`, the `API call` log fields, the fake's cutoff and the conformance cases.
- `retrieval`: a search or related call can name its own cutoff level, which wins over "Result cutoff".
- `query-view`: the empty state of a cut answer, "Show weaker matches", and weak hits.

## Settings (plugin-settings)

None added or changed. "Result cutoff" stays the default for every call that names no level. No migration; `SETTINGS_VERSION` unchanged.

## Log output (diagnostics-logging)

- Source `public-api`, debug line `API call` for `search` and `related`: adds `relevance` (the level the call asked for, only when it named a valid one) and `cut` (only when the answer has it). No new line.
- Source `retrieval`, debug lines `Search` and `Related`: unchanged fields; `relevance` is now the level that ran, which may come from the call.
- Source `query-view`: no new log point.
- Never a query, term, filter value, path, title, snippet or per-hit value, at any level.

## Public API (public-api)

Additive only, inside `apiVersion` `1.0.0` (ADR 0010, ADR 0011); the API report and the testing report change on purpose.

| Addition | Kind |
| --- | --- |
| `SearchOptions.relevance?: Relevance` | optional option |
| `RelatedOptions.relevance?: Relevance` | optional option |
| `type Relevance = 'all' \| 'loose' \| 'normal' \| 'strict'` | new exported type |
| `Hit.match?: Match` | optional result field |
| `type Match = 'strong' \| 'weak' \| 'keyword' \| (string & {})` | new exported type (open enum) |
| `SearchResponse.cut?: number` | optional result field |
| `Feature` gains `'relevance'` | value of an open enum |
| `FakeLatentOptions.relevance?: Relevance` (testing entry) | optional option of the fake |

Nothing is renamed, removed or retyped; no default changes (a call without `relevance` behaves as in `0.16.0`).

## Out of scope

- The MCP tools (L11, `search-cutoff` finding F5): they take the same option and fields later.
- Copilot Agents' (Kinetic's) tools.
- The "Latent: Search notes" and "Latent: Show related notes" dialogs: they stay as `search-cutoff` left them.
- `links`, `findNote`, `readSection`.
- The raw similarity or any threshold in a result (ADR 0013).
- A level picker in the search panel; reranking; L16.
- Core's cutoff rules, the thresholds, the setting and its group; `apiVersion`; the types package's own version.

## Known gaps

- Fixed, partly fixed or found: none in the known-gaps register.
- Settles the `search-cutoff` findings F1 (band and `cut` exposed, per-call option, `API call` fields, fake and suite), F2 (`match` under `all`: absent) and F7 (the panel's empty text). F5 stays with L11.

## Impact

- `packages/obsidian-latent/src/v1.ts`, `packages/obsidian-latent/src/testing/` (`fake.ts`, `requests.ts`, `conformance.ts`), both reports in `packages/obsidian-latent/etc/`.
- `src/api/` (`latent-v1.ts`, `mapping.ts`, `contract.ts`), `src/core/retrieval/` (`request.ts`, `search.ts`, `related.ts`).
- `src/ui/query-view/` (`controller.ts`, `render.ts`, `texts.ts`), `styles.css`.
- Tests under `tests/`; docs `docs/api.md`, `AGENTS.md`, `docs/architecture.md`, `README.md`.
- Release-worthy (changes `main.js` and `styles.css`): `0.17.0` at ARCHIVE, the BRAT beta `0.17.0-beta.N` at gate V. No new dependency.
