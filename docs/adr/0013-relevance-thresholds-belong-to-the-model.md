# 0013. Relevance thresholds belong to the model; the user picks a level

- Status: Accepted (by Christoph on 2026-12-10, cmsg_01JFeYtwwdns7gBVg3jASaW52XM76cWAPjP99A33PYcvcU)
- Date: 2026-12-10
- Capabilities: retrieval, embedding-model, plugin-settings, and later public-api, mcp-endpoint and query-view

## Context

Change `search-cutoff` lets `search` and `related` answer "nothing close enough". The cutoff needs numbers: a similarity floor, a band below it, a drop from the best hit and a drop for note-to-note comparisons. These numbers only mean something for one embedding model. The pinned model's cosines are compressed (two random sections of the dev vault score 0.75 median and 0.92 at p99), so the "0.7 means related" found in tutorials would keep everything, and a number measured for granite would be wrong for the next model. Retrieval libraries that expose a raw similarity threshold (LlamaIndex `similarityCutoff`, LangChain `minSimilarityScore`, Qdrant `score_threshold`) all share this catch.

Christoph accepted on 2026-12-09 (search-relevance draft, pick 1) a per-model preset with a four-step setting, and declined a raw number in the settings. That choice constrains every later model (each needs its own measured numbers), the L17b API option (`relevance` takes a level, not a number) and the MCP tools, so it is recorded here.

## Decision

1. The thresholds (`floor`, `weakBand`, `drop`, `relatedDrop`) are part of a model's catalog entry (`ModelEntry.relevance` in `src/core/embedding/catalog.ts`), next to its pinned files. The catalog is the only place they are written. A model entry without them fails the catalog test, so a new model ships with numbers measured on it (`npm run measure:relevance`).
2. The user, and later a caller, chooses a **level** (`Off`, `Loose`, `Normal`, `Strict`), never a number. A level is a fixed shift around the model's preset, defined once in core retrieval. `Off` is the behaviour without a cutoff.
3. No similarity, threshold or other model number crosses the public API, the MCP endpoint or the query view. What a caller may see is a level and, from L17b, a band (`strong`, `weak`, `keyword`) and a count of what was cut.
4. A change of the pinned model (or of its revision or quantization) re-runs the calibration and updates the preset in the same change.

## Alternatives considered

- A fixed preset with no setting: simplest, but no way out for a vault that sits on the thin margin between near misses and answers.
- A raw number in the settings or the API: means nothing after a model change and invites copying 0.7 from a tutorial; it also exposes a model detail across the API (AGENTS.md, "No internals across the API").
- Per-query normalisation (z-score) or jump detection (Weaviate's `autocut`): measured as worse on the pinned model (search-cutoff design.md), and still model-dependent underneath.

## Consequences

- Adding or updating a model costs one calibration run and a reviewed set of four numbers.
- The setting and the L17b API option stay stable across models: `normal` keeps its meaning when the model changes.
- A user cannot tune finer than four steps; a vault that needs more is a finding for the next calibration, not a new setting.
- Follow-up: L17b exposes the level as `relevance` per call and the band as `match`; L11's MCP tools take the same level.
