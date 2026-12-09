# 0011. apiVersion stays 1.0.0 until Latent 1.0.0

- Status: Accepted (2026-12-09)
- Date: 2026-12-09
- Capabilities: public-api (and mcp-endpoint, query-view, which reach the index through `api.v1`)
- Amends: [ADR 0010](0010-the-public-api-grows-by-version-namespace.md) item 2

## Context

ADR 0010 item 2 says the v1 contract grows by minor versions of `apiVersion` (`1.1`, `1.2`, …). Latent is not generally available yet: the plugin is at `0.x`, ships as BRAT betas, and has one consumer (Copilot Agents), built by the same maintainer. The first addition after `1.0.0` (`settle`, in `index-settle`) raised the question whether each addition before GA should raise `apiVersion`. Christoph decided on 2026-12-09: "until we go GA (Latent 1.0.0) no API Bumps".

## Decision

1. Until Latent's plugin version reaches `1.0.0`, `v1.apiVersion` stays `1.0.0`. Additions within v1 before then raise no version.
2. A caller detects every addition after `1.0.0` with `supports(feature)`: each added call gets a feature name. An addition that is not a call (an optional option, an optional result field, a value of an open enum) is documented in `docs/api.md` with the feature it belongs to.
3. Everything else in ADR 0010 holds: v1 only grows, the API report shows every change and CI fails until it is updated on purpose, the conformance suite runs against every backend, a breaking change ships as `v2`.
4. With the plugin's `1.0.0`, `apiVersion` follows ADR 0010 item 2 again: the first addition after GA raises it to `1.1.0`.

## Alternatives considered

- A minor bump per addition (`1.1.0` with `settle`, as ADR 0010 says): version numbers before GA carry nothing a caller cannot get from `supports()`, and the one consumer moves in step with Latent.
- Hold the API at `0.x` until GA: rejected in ADR 0010 already (the report would guard nothing while Copilot Agents builds on it).

## Consequences

- Callers use `supports()`, not `apiVersion`, to find an addition made before GA; `docs/api.md` says so.
- The API report and the conformance suite still guard every addition, so nothing changes without being seen.
- `docs/api.md`'s "Planned for `1.1`" becomes additions behind `supports()`; the public-api spec no longer says `1.0.0` "in this release".
- The first change after the plugin's `1.0.0` that adds to the contract raises `apiVersion` to `1.1.0`, and this ADR is then superseded or marked as done.
