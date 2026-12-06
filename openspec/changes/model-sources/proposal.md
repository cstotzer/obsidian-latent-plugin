# Proposal: model-sources

## Why

`model-download` (merged as `3b7b217`, PR 6) gave the download a settings group, progress, cancel, resume, retry and a hint per failure kind. Every file still has one upstream address: Hugging Face at commit `536a9f2…` for the model, tokenizer and configuration files (its large files redirect to `us.aws.cdn.hf.co`), and jsDelivr for ONNX Runtime's `.wasm`. A company network that blocks those hosts, or a device with no network, has no way to get the model. The hints can only say "ask your IT department".

Company repository managers (JFrog Artifactory, Sonatype Nexus) proxy Hugging Face in the `HF_ENDPOINT` layout, and can proxy jsDelivr as a generic remote that keeps its path layout. A user can also copy the five files from another machine. This change adds both ways: two endpoint settings that put a company mirror in front of the upstream address, and an import of the files from the device. It serves product requirement L-FR-4 ("an offline model folder can be imported") and goal 8 ("works in company networks"). ADR 0003's Consequences already foresee the mirror and the import.

This is Latent L3b, split off from `model-download` at its PROPOSE (that change's design D1). Christoph accepted the scope in ten picks on 2026-12-06 (model-sources BRIEF thread); design.md lists them.

## What Changes

- **Two endpoint settings** in the "Embedding model" group, both empty by default: **"Hugging Face endpoint"** (the `HF_ENDPOINT` layout that Artifactory and Nexus serve) and **"Runtime file endpoint"** (jsDelivr's layout, for a generic remote of `https://cdn.jsdelivr.net`). A filled endpoint is tried first for every file it serves; the upstream address stays second. Only `https` addresses are used. An address with a user name or password, or one that is not a valid address, is refused with the reason under the field and is not used. A changed endpoint applies from the next download; parts already stored are kept.
- **"Import files…"**: a button in the same group that opens the device's file picker. The user picks one or more files. Each is matched against the pinned files by size, then by SHA-256 (never by name), and written into the same cache a download writes, with no network request. Files that match nothing are listed and ignored; a file already stored is skipped. The import is refused while a download runs. Progress shows in the group and in the notice, as for a download. Works on desktop and mobile.
- **Hints:** the certificate, host-not-found and blocked hints get one sentence pointing to the endpoints and the import.
- **Logging** under `embedding-model`: the endpoint host when it is tried, refused endpoints with the reason (never the value), the import's start, end, matched files and unmatched sizes. Hosts only, never full addresses.
- **Version rule (Christoph, 2026-12-06):** every Latent PR bumps the version semantically on its branch just before the PR. `AGENTS.md` "Releases" and `docs/ci-and-releases.md` state the rule, and `openspec/config.yaml`'s tasks rule on versions is rewritten to it (Christoph, gate P, Q6). This change is a feature, so ARCHIVE cuts the BRAT beta `0.2.0-beta.1` from the branch and then bumps `0.1.0` → `0.2.0` as the last commit before the draft PR.
- **Docs:** `docs/architecture.md`, `AGENTS.md` ("Model download", "Releases"), `README.md` ("Company networks": the two endpoints with an Artifactory and a Nexus example; the import with the five files, their sizes and upstream addresses), `docs/ci-and-releases.md`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `embedding-model`: adds "Mirror endpoints are tried first", "Endpoints are checked before use" and "Model files can be imported from the device". Changes "A file's addresses are tried in order" (an endpoint address comes first), "Failures carry a hint" (three hints point to the endpoints and the import), "One download runs at a time" (the import shares the slot and the lock), "The user downloads the model from the settings" (the endpoint fields and the Import button) and "The embedding runtime never logs content" (endpoint hosts, the import).
- `plugin-settings`: "The settings tab has one group per capability, in a fixed order" (the group's new rows) and "Buttons in the settings tab follow one style rule" (Import uses the default style).

## Settings, log output, public API

- **Settings (plugin-settings):** a new section `embedding` with two stored strings, `huggingFaceEndpoint` and `runtimeEndpoint`, empty by default. New settings with defaults: no migration, `settingsVersion` stays 1.
- **Log output (diagnostics-logging):** new lines under the source `embedding-model` (design.md D9). Hosts only, never an endpoint's path (a repository name can be internal) or a credential; imported file names at debug only.
- **Public API:** unchanged. There is no API yet.

## Out of scope

- Mapping the mobile `requestUrl` failure texts (none was recorded on the phone run; a finding, not a gap).
- An "only use the endpoint" option and a "Test endpoint" button (pick 4).
- A model setting or a second catalog entry; WebGPU; indexing (L5, L6).
- Changes to `catalog.ts`'s files, sizes, SHA-256 or upstream addresses: endpoints are put in front of them, not instead.
- Edits to `.github/workflows/*` or `.github/scripts/*` (the release workflow's beta check stays); Latent's own `dev:obsidian` script (L-6, L-7).
- The company proxy check (Christoph, by hand).

## Known gaps

None of the open gaps is fixed or partly fixed. L-6 and L-7 (UI checks borrow Copilot Agents' dev instance) and L-8 (Settings in its own window on Obsidian 1.15) still shape the manual checks. No new gap. Findings that would otherwise be gaps are listed in design.md ("Findings for later changes") with where each belongs.

## Impact

- **Code:** `src/core/embedding/` gets `endpoints.ts` (parse and check an endpoint, `addressesFor`) and `model-import.ts` (match and write picked files); `settings.ts` gains the `embedding` section; `model-files.ts` takes the addresses from the caller; `downloads.ts` gains the endpoints and `importFiles`; `download-message.ts` gets the hint sentence and import texts. A new port `src/core/ports/import-file.ts`. `src/ui/settings/embedding-group.ts` and `context.ts` gain the rows and the action; a new `src/ui/embedding/file-picker.ts`; `src/ui/embedding/download-notice.ts` shows the import. `src/main.ts` adds the section and wires the endpoints.
- **Dependencies:** none added.
- **Bundle:** a few KB more in `main.js`; the worker is unchanged.
- **Data:** two new keys in `data.json`. The IndexedDB cache is unchanged (imported files are written as downloaded ones).
- **Version:** `0.2.0` (bumped at ARCHIVE).
