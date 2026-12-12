# CI and releases

How Latent is checked and released. The workflows live in `.github/`; this file says what they expect from the repo and how a release is cut. Trunk-based: `main` is the trunk, short-lived `<type>/<change>` branches merge into it by squash.

## CI (`.github/workflows/ci.yml`)

Runs on every pull request, on pushes to `main`, by hand, and from the release workflow.

| Job | Runs | What |
|---|---|---|
| `repo` | always | Tests and runs `.github/scripts/check-versions.mjs`: `package.json` and `manifest.json` carry the same **stable** version, `packages/obsidian-latent/package.json` (and its entry in `package-lock.json`) carries it too, and `versions.json` maps it to `manifest.json`'s `minAppVersion` |
| `check` | since the scaffold (`package.json` exists) | `npm ci`, `npm run lint`, `npm run typecheck`, `npm run api:check`, `npm run build:release`, and that `dist/main.js` exists |
| `test (ubuntu/windows/macos)` | since the scaffold | `npm ci`, `npm test` on all three desktop systems, none optional |
| `dependency review` | pull requests | Fails a PR that adds a dependency with a known vulnerability |
| `result` | always | Passes when every job above passed or was skipped: the one required check, `CI / result` |

Mobile (iOS, Android) cannot run in CI; those checks stay "(human, mobile)" in a change's `tasks.md`. Node comes from `.nvmrc`; the plugin itself runs on Obsidian's Electron, so there is no Node version matrix.

### What the scaffold provides

The `scaffold` change has landed, so `check` and `test` run (before it they were skipped and CI was green). It gives them:

- `package.json` with the scripts `lint`, `typecheck`, `test` (`node --test tests/`) and `build:release`, and a committed `package-lock.json` (`npm ci` and the npm cache need it).
- `npm run build:release` writes `dist/main.js`; `styles.css` (optional) and `manifest.json` stay at the repo root.
- `manifest.json` and `package.json` with the same stable version (for example `0.0.1`), and `versions.json` with that version mapped to `minAppVersion`.
- `npm run api:check` (api-extractor, since `public-api-v1`) builds the declarations of `packages/obsidian-latent` and fails when they differ from the committed reports: `etc/obsidian-latent.api.md` (the main entry) and `etc/obsidian-latent-testing.api.md` (the testing entry). It is a required step. A planned API change updates both with `npm run api:report`.
- `package.json` overrides api-extractor's `minimatch` to `^11.0.8` because the version it asks for is vulnerable. Drop the override once api-extractor depends on `minimatch` 11.0.8 or newer.
- `npm test` runs the conformance suite of `obsidian-latent/testing` against Latent's own backend (with search by meaning and keyword-only) and against the fake, on all three operating systems.

## Releases (`.github/workflows/release.yml`)

Both channels call CI first and attest the release assets (`main.js`, `manifest.json`, `styles.css`). Notes are generated from the merged PRs, grouped by label (`.github/release.yml`: `breaking`, `feature`, `fix`, `dependencies`; Dependabot labels its own PRs).

| Channel | How | What lands on `main` |
|---|---|---|
| **Pre-release for BRAT** (`0.2.0-beta.1`) | Actions → Release → Run workflow on `main` **or any branch** (a feature branch to test before it merges), version as input. Must be newer than `manifest.json`'s version on that branch. Tagged and **published** as a pre-release | Nothing: the version goes only into the built `manifest.json`. BRAT reads the manifest from the release assets, and Obsidian's updater never sees a pre-release |
| **Stable** (`0.2.0`) | The change's own PR carries the bump: its ARCHIVE sets `package.json`, `package-lock.json`, `manifest.json`, `versions.json` and `packages/obsidian-latent/package.json` in the last commit before the PR (a separate `chore/release-*` PR is only for a release without a change). Merging it tags the commit and creates a **draft** release; the maintainer edits the notes and publishes | The new version |
| **Hotfix** (`0.2.1`) | Branch `hotfix/0.2.1` from the tag, bump there, run the workflow by hand on that branch with `0.2.1`, then merge the branch back to `main` | The hotfix version, after the merge back |

**Release-worthy changes.** Only a change to what ships is a release: anything that changes the built `main.js`, `styles.css` or `manifest.json` (source code, the build and its patches, styles) and every update of a production dependency (`dependencies` in `package.json`, bundled into `main.js`). The API package's own files (its build, README, `package.json`) do not ship in `main.js`: a change to them alone is not release-worthy, but every release-worthy bump sets the package's version too (ADR 0014). A change that touches only tests, CI and workflows, docs, specs and ADRs, development dependencies or tooling is not: it gets no version bump and no beta, its PR says "No release", and it ships with the next release-worthy change. An OpenSpec change of that kind skips the beta at gate V (the branch build in the dev vault is the test; no phone check) and the bump at ARCHIVE. A Dependabot PR for a production dependency is release-worthy but cannot carry a bump: the next change's bump releases it, or a `chore/release-x.y.z` PR right after it when it should ship on its own.

### Beta from a branch (what Claude runs when a BRAT test is needed)

A beta is cut from the branch that holds the change, by hand; nothing triggers it automatically. **Cut it before the version bump** (the bump is the last commit before the PR): the workflow refuses a beta that is not newer than the branch's `manifest.json` version, and a beta of `0.2.0` is newer than the branch's `0.1.0`, not than a branch already bumped to `0.2.0`. The branch's own version does not change by the beta, which ships its version only inside the release's `manifest.json`. A fix found on the phone after the bump: revert the bump commit, fix, cut the next `-beta.N`, bump again.

1. **Pick the number.** Take the version the branch will release (the next stable version after `manifest.json`'s, per the bump rule) and add `-beta.N`: for a branch that will release `0.2.0`, the betas are `0.2.0-beta.1`, `0.2.0-beta.2`, … The core must be newer than the branch's `manifest.json` version (the workflow checks this). `N` is the next number not yet tagged:

   ```bash
   git ls-remote --tags origin '0.2.0-beta.*'   # highest N so far; use N+1 (1 if none)
   ```

2. **Run it** on the branch, which must be pushed:

   ```bash
   gh workflow run release.yml --ref <branch> -f version=0.2.0-beta.1
   gh run watch   # or: gh run list --workflow release.yml --limit 1
   ```

3. **Hand BRAT the release.** Testers add or update the beta in BRAT with the repository and the tag (`0.2.0-beta.1`). The workflow fails when the tag exists, so a repeated run needs the next `N`; betas of different branches share the number space of their target version, so check the tags first.

Pre-releases are refused from a tag ref; stable versions are unchanged (merging the bump PR into `main`, or by hand from `hotfix/*`). The workflow runs CI on the branch's commit before it builds, so a red branch gets no beta.

The plugin version and the API version are independent. The `obsidian-latent` package is packed by `npm run api:pack` and not published by these workflows (L12); its `version` follows the plugin's and `check-versions` checks it (ADR 0014).

## Repository settings (maintainer, once the GitHub remote exists)

- **Visibility public**: BRAT installs from public releases, and attestations and dependency review need a public repo on the free plan.
- **Ruleset for `main`**: require a pull request (0 approvals), require the status check `CI / result` with the branch up to date, block force pushes and deletion, require linear history; the maintainer as bypass actor for emergencies only.
- **Merging**: squash merge only (the PR title becomes the commit and the release-note line); delete branches after merge.
- **Security**: Dependabot alerts and security updates on; CodeQL default setup on; secret scanning and push protection on.
- **Labels**: `feature`, `fix`, `breaking`, `dependencies`, `skip-changelog`.

## Dependencies (`.github/dependabot.yml`)

Weekly on Monday, at most 5 open PRs, a cooldown of 5 days (14 for majors). Groups: minor and patch updates of development and of production dependencies; `@huggingface/transformers` with `onnxruntime-*` alone (its PRs need the model checks run locally, a "(human)" check) and `@modelcontextprotocol/sdk` alone; every other major update is its own PR; GitHub Actions in one group (the workflows pin actions by commit SHA, and Dependabot keeps the SHAs and their version comments current). `rotating-file-stream` stays on 3.x. No auto-merge.
