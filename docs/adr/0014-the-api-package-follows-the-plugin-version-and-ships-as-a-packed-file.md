# 0014. The API package follows the plugin version and ships as a packed file

- Status: Accepted (2026-12-11)
- Date: 2026-12-11
- Capabilities: public-api

## Context

The `obsidian-latent` package (the types and helpers of `api.v1`, and the testing entry with the fake and the conformance suite) had version `0.0.1` and could not be installed: no build, no `exports`. Its first consumer, Copilot Agents, needs it in its build and its tests. Two things had to be decided that every later change lives with: which version the package carries, and how a consumer gets it before it is published to npm (L12). ADR 0011 fixes `apiVersion` at `1.0.0` until Latent 1.0.0; it says nothing about the package's own version.

## Decision

1. **The package's version is Latent's plugin version.** `packages/obsidian-latent/package.json` (and its entry in `package-lock.json`) carries `manifest.json`'s version. Every release-worthy change bumps it with the other version files as the last commit before its PR; `.github/scripts/check-versions.mjs` fails when they differ. The packed file's name (`obsidian-latent-<version>.tgz`) therefore says which Latent it came from. It is not the API's version: `apiVersion` follows ADR 0011.
2. **Consumers get the package as a packed file, not from a registry**, until L12. `npm run api:pack` makes `obsidian-latent-<version>.tgz` from Latent's `main`; a consumer commits that file in its own repository and installs it from there. Latent commits no `.tgz`, and the package stays `private`.

Christoph chose both on 2026-12-11 (Copilot Agents `semantic-index-port` pick A; `api-package` pick 2 A).

## Alternatives considered

- Its own semver from `0.1.0`, bumped only when the package's files change — one more judgement for every change that touches the package, and the file name would not say which Latent it matches.
- `1.0.0` like `apiVersion` — a new call would need `1.1.0` while `apiVersion` stays `1.0.0` (ADR 0011), so the two would drift anyway and confuse callers.
- Publishing to npm or GitHub Packages now — needs an account, tokens in CI and a release policy; L12 does it later without changing the package's shape.
- Copying sources into the consumer — drifts with every API change, and nothing proves the copy matches the contract.

## Consequences

- Easier: a consumer installs a reproducible file with no network or account; a mismatch between the file and a Latent release is visible in its name.
- Harder: every release-worthy change bumps five files, not four; the package's version moves with plugin changes that do not touch the package (its contents are then the same as the previous version's).
- Follow-up: L12 lifts `private`, publishes the same package and may attach the `.tgz` to the GitHub release; the version rule then still holds.
