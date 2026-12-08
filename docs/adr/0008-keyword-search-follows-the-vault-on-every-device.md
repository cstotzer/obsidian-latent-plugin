# 0008. Keyword search follows the vault on every device

- Status: Accepted (2026-12-07, Christoph, hybrid-search gate P, "go UPDATE-1"; drafted at hybrid-search PROPOSE; supersedes the first sentence of ADR 0007 decision 2)
- Date: 2026-12-07
- Capabilities: vault-index, retrieval, public-api, mcp-endpoint, query-view

## Context

Search (L7) runs two rankings: by meaning, over the vectors of the stored index, and by keywords. The product decided on 2026-12-05 that "indexing on mobile is opt-in, queries always work". With ADR 0007 a phone has "Index on this device" off by default and may have no model at all; ADR 0007 decision 2 says that toggle "decides whether runs start on their own on this device", so on such a phone nothing reads the vault and a search would find nothing. Keyword search needs no model and no embedding: reading and tokenizing the notes in scope is cheap. Christoph decided on 2026-12-07 (hybrid-search BRIEF thread, picks 4 and 5) that the keyword part runs on every device and that the keyword index is kept in memory only.

## Decision

1. **The keyword index follows the vault on every device**, whether the model is on the device or not and whatever "Index on this device" says. The same runs that keep the vectors current feed it, one at a time (ADR 0007 decision 4); a run that may not embed only reads and tokenizes. "Index on this device" now decides whether notes are **embedded** on their own on this device. This supersedes the first sentence of ADR 0007 decision 2 ("decides whether runs start on their own on this device"); the rest of ADR 0007 stands: its storage, its defaults, a hand build that works either way, and a pause, which still stops every read until Resume or a restart.
2. **The keyword index lives in memory only.** It is built after each start by reading the notes in scope once, and never stored: not in IndexedDB, not in the vault, not in the plugin folder (ADR 0006 stays as it is). Until it has read every note in scope, search answers with `partial: true`.
3. **The privacy boundary is unchanged** (ADR 0004): a note is read for keywords only after the scope said yes, never while undecided, and removals and moves reach the keyword index at once in every state (ADR 0007 decision 3).

## Alternatives considered

- Keyword search only where "Index on this device" is on — rejected: a phone with the default setting would answer nothing, against "queries always work".
- Store the keyword index in IndexedDB next to the vectors — rejected for now: a second stored format to version and keep consistent, for a read that costs seconds at start; revisit only if a large vault shows the start read hurts (hybrid-search finding F15).
- A second engine that keeps the keyword index current on its own — rejected: two engines would need their own scope checks, queue and stop rules (ADR 0007 decision 4).
- Keyword search over Obsidian's own search (`prepareSimpleSearch`) at query time — rejected: it matches one string at a time with no ranking over the vault and would read every note per query.

## Consequences

- Easier: every device answers keyword queries from the first start, also a phone without the model; the vectors and their device toggle stay as ADR 0007 made them.
- Harder: every start reads every note in scope once, also when the vectors are current (no embedding, `cachedRead`); a query just after start is `partial`. A run that embeds first does a keyword pass over the notes the keyword index lacks (read, split, put, no embedding), then its embedding pass, which reads again only the notes whose vectors are stale; so the keyword index is complete in seconds after a start, also during a first build, at the cost of a second read of those notes. The run engine carries a second sink and an "embed" switch per run, and every removal goes to both.
- Follow-up: L9 maps `partial`, the mode that ran and the keyword status into `api.v1`; L10 and L11 show or pass them on; ADR 0007's status line gets "partly superseded by 0008" when hybrid-search is archived.
