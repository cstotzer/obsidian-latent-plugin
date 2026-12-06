# Proposal: model-download

## Why

`embedding-runtime` (L2) built the core of the model download: every byte through Obsidian's `requestUrl`, 8 MiB ranges, a SHA-256 pinned in the catalog, complete files in IndexedDB. Only the command "Latent: Test the embedding model" downloads today. It shows a notice at the start and one at the end, no progress and no way to cancel. An interrupted download starts over, a part that fails once ends the address, and a failure names hosts and reasons without saying what to do. That is about 137 MB per device.

Users in company networks (TLS-inspecting proxies, blocked AI and CDN hosts) need to see what failed and what to do about it. Phones need downloads that survive the app going to the background. This is product requirement L-FR-4 and goal 8 ("works in company networks"). This change gives the user a place to download, watch, cancel, resume and remove the model, and makes the download itself robust and self-explaining.

**Split.** The brief planned about 14 tasks for everything L3 needs and named the split for a larger count (pick 1, "Christoph, 2026-12-06, model-download BRIEF thread"). With mirror endpoints and the offline import the plan came to about 20 tasks, so this change is `model-download`: the settings group, progress, cancel, resume, retry, failure hints, remove, and the two roadmap notes. Mirror endpoints (pick 3) and the offline import (pick 4) move to a later change, `model-sources`. That change is not started here.

## What Changes

- **A settings group "Embedding model"** (new, on desktop and mobile) with the model's status: not downloaded, partly downloaded, downloading with MB received of total, ready, failed with a hint, or downloading in another window. It also shows the storage used and has three buttons. **Download** is the group's one call-to-action button. On mobile its row states the size (about 137 MB) and warns about mobile data. **Cancel** is shown while a download runs. **Remove** uses the warning style and asks for confirmation.
- **Live progress.** The group's status updates while a download runs. A notice stays open and updates too ("Latent: downloading the embedding model, 42 of 137 MB"), and ends with "ready", "cancelled" or the failure with its hint.
- **One downloader.** The settings group and the self-test share one download in core: one at a time per window, and one per file across windows. The self-test now reports progress and resumes like the group does.
- **Downloads only on the user's action:** the Download button or the self-test, never at plugin load (pick 6).
- **Resume.** Parts already stored survive a reload, a restart or a phone that put Obsidian in the background. The next download re-checks the stored parts and continues after them. The cache gets IndexedDB schema version 2, with a partial record per file. The upgrade keeps complete files.
- **Retry.** A part that fails with a passing problem (a time-out, a dropped connection, a host name that does not resolve, HTTP 5xx or 429) is tried up to 3 times, with a pause between tries. A failure that a retry cannot fix goes to the next address at once: HTTP 4xx, a certificate error, a proxy that wants a login or refuses the host, or a checksum mismatch. A name that does not resolve keeps its tries, because it can pass on its own (a Wi-Fi switch, a VPN still connecting).
- **Cancel** stops after the part in flight (`requestUrl` cannot abort) and keeps the stored parts for the next download.
- **Failure hints.** Each failure is sorted into a kind: certificate, proxy login, host not found, blocked by a filter, time-out, or other. Each kind has a hint about what to do, for example to install the company root certificate in the operating system's store (on Linux, the NSS database). The message names every host tried.
- **Remove** deletes the complete files and any partial download of the model from the device.
- **Roadmap note (a):** a second self-test in one session says "already loaded" and gives the first load's time, instead of "load 0.0 s".
- **Roadmap note (b):** one line in `AGENTS.md` ("Manual checks in Obsidian"): `browser_evaluate` inside an `em-pthread` worker hangs the Playwright MCP.
- **Docs:** `docs/architecture.md`, `AGENTS.md` (the "Model download" pitfall) and `README.md` (a short "Company networks" section).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `embedding-model`: adds requirements for downloading from the settings, progress, cancel, resume, retry, failure hints, removing the model and a download in another window. Changes "Large files are downloaded in parts" (retry instead of no retry), "Files are cached on the device outside the vault" (an interrupted download resumes), "The user can test the embedding model" (progress, and "already loaded" on a second run) and "The embedding runtime never logs content" (the new log lines).
- `plugin-settings`: "The settings tab has one group per capability, in a fixed order" (a second group, "Embedding model", above "Diagnostics") and "Buttons in the settings tab follow one style rule" (a scenario for the new group's buttons).

## Settings, log output, public API

- **Settings (plugin-settings):** no stored setting is added, renamed or removed. The new group holds a status and buttons only, so there is no new settings section and no migration. `model-sources` adds the section with the two endpoints.
- **Log output (diagnostics-logging):** new and changed lines under the source `embedding-model`: file start and end with the byte resumed from, each failed try and its pause, each abandoned address with its hint kind, cancel, remove, a download running in another window, and the cache upgrade. Hosts only, never full addresses. The log points are in design.md.
- **Public API:** unchanged. There is no API yet (`public-api` comes later), and nothing here is exposed to other plugins.

## Out of scope

- **Mirror endpoints and the offline import**, which move to `model-sources` (see Why). Failure hints in this change point to what the user can do today: the certificate store, the proxy login, asking IT to allow the hosts. `model-sources` adds a pointer to the endpoints and the import.
- The phone run and the model go/no-go. The company proxy check (Christoph, by hand). Choosing the model, or a model setting (pick 5). WebGPU. Indexing triggers (L5, L6). A version bump and cutting a release.
- Changes to `catalog.ts`'s files, sizes, SHA-256 or addresses.
- Latent's own `dev:obsidian` script (L-6, L-7). Edits to `.github/workflows/*`.

## Known gaps

None of the open gaps is fixed or partly fixed by this change. L-6 and L-7 (UI checks use Copilot Agents' dev instance) and L-8 (Settings opens in its own window on Obsidian 1.15) still shape the manual checks. No new gap was found. Two limits are findings that belong to `model-sources`, not gaps: a network that blocks all upstream hosts has no way around the block yet, and the failure texts on mobile are unknown, so those failures get the generic hint.

## Impact

- **Code:** `src/core/embedding/` gets the download service, retry and failure classification. `model-files.ts` changes (resume, retry, cancel). `self-test.ts` and `self-test-message.ts` change. `src/core/ports/model-file-store.ts` gets a partial-record and usage API, and a new port `download-lock.ts`. `src/adapters/embedding/idb-model-store.ts` moves to schema v2. A new adapter `src/adapters/embedding/download-lock.ts` (Web Locks) is added. `src/ui/settings/embedding-group.ts` and `confirm-modal.ts` are new, `context.ts` and `settings-tab.ts` change. A new `src/ui/embedding/download-notice.ts` is added. `src/main.ts` is rewired.
- **Dependencies:** none added (`idb`, `@noble/hashes` and the dev dependency `fake-indexeddb` are already there).
- **Bundle:** a few KB more in `main.js`, and no change to the worker.
- **Data on the device:** the IndexedDB `latent-model-cache` goes from version 1 to version 2. Complete files are kept. An older plugin version cannot open the version 2 database, and fails the download with an error until the user updates again.
