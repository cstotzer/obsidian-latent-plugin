# Proposal: index-scope

## Why

Latent will index the vault (L5 `section-index`, L6 `index-sync`) and hand sections to other plugins, which feed them to language models (Copilot Agents first). Product principle "Private by rule": the user decides what is indexed, and excluded content never leaves Latent by any surface. Product requirement L-FR-3 asks for include and exclude rules by folder, glob, tag and property, plus Obsidian's "Excluded files" (on by default), with exclusion winning, and for a say in which properties are embedded and which may be returned. Christoph decided on 2026-12-05 that the rules are fine-grained because indexed content reaches models through the main plugin.

There is no index yet. This change delivers the decision "is this note in scope?", in one place in core, and an event when the answer may have changed. L5 and L6 build the index on it; "changing a rule updates the index without a full rebuild" is theirs. This is Latent L4. Christoph accepted the scope in eleven picks on 2026-12-06 (index-scope BRIEF thread); design.md lists them.

## What Changes

- **A scope decision in core** (`src/core/index-scope/`): a note is in scope only if it is a Markdown note (`.md`), matches the include rules (or the include list is empty), matches no exclude rule, and is not in Obsidian's "Excluded files" while that toggle is on. **Exclusion always wins.** The decision works on a small shape of facts (path, tags, frontmatter) behind a port, so it is tested without Obsidian.
- **Four rule kinds:** folder (a path prefix at folder boundaries, case-sensitive), glob (`picomatch` over the vault path), tag (frontmatter and inline tags, case-insensitive, `#a` also matches `#a/b`) and property (exists, or equals a value; a list property matches when it holds the value).
- **Obsidian's "Excluded files"**, honoured by default through an adapter over Obsidian's own (undocumented) check, with a fallback that evaluates the stored list the same way, and a fail-closed answer when neither is there.
- **A settings group "Index scope"** between "Embedding model" and "Diagnostics": a toggle "Use Obsidian's excluded files", two plain text boxes "Include rules" and "Exclude rules" (one rule per line with a kind prefix such as `folder: Private`), each invalid line shown with its line number and reason and not used, the boxes saved when they are left (never per keystroke), a line "312 of 1,204 notes in scope", and two property lists "Indexed properties" and "Returnable properties".
- **A "scope changed" event** when the rules, the toggle, Obsidian's excluded files or a property list change, for L5 and L6.
- **Logging** under the new source `index-scope`: counts at info, invalid rules at warn by kind and line number, rule values at debug only; never a per-note decision or a note path at info or warn.
- **ADR 0004 (Accepted by Christoph on 2026-12-07, gate P): "Index scope is decided in one place".** Every surface that reads, embeds, stores, returns or serves a note asks this decision.
- **A new runtime dependency:** `picomatch` (exact version, its `posix` entry, used in core) and `@types/picomatch` (dev).
- **Docs:** `docs/architecture.md`, `AGENTS.md` (a pitfall "Index scope"), `README.md` (a section "What gets indexed").
- **Version (Christoph, 2026-12-06):** ARCHIVE cuts the BRAT beta `0.3.0-beta.1` from the branch, then bumps `0.2.0` → `0.3.0` as the last commit before the draft PR.

## Capabilities

### New Capabilities

- `index-scope`: which notes Latent may index, decided by the user's rules and Obsidian's "Excluded files"; the property allowlists; the "Index scope" settings group; the scope-changed event; the capability's log lines.

### Modified Capabilities

- `plugin-settings`: "The settings tab has one group per capability, in a fixed order" (a third group, "Index scope", between the two existing ones).

## Settings, log output, public API

- **Settings (plugin-settings):** a new section `indexScope` with five keys, all new with defaults: `useObsidianExcludedFiles` (true), `includeRules` and `excludeRules` (empty lists), `indexedProperties` and `returnableProperties` (empty lists). No migration; `settingsVersion` stays 1. Same rows on desktop and mobile; no button.
- **Log output (diagnostics-logging):** a new source `index-scope` (design.md D9). Rule values (folder names, globs, tags, property names and values) only at debug; note paths never at info or warn.
- **Public API:** unchanged. There is no API yet; ADR 0004 names what L7 and L9 must do (the `excluded` error, the property allowlists in results).

## Out of scope

- Building, updating or rebuilding any index; reacting to metadata changes of single notes; a periodic resync (L5, L6).
- Search filters (`where`), the API's `excluded` error and the `obsidian-latent` types (L7, L9); only ADR 0004 names them.
- A structured rule editor (rows with a dropdown); a "show excluded notes" list; per-rule counts; rule import or export.
- Files other than Markdown (PDF, images, canvases are product non-goals).
- Edits to `.github/workflows/*` or `.github/scripts/*`; Latent's own `dev:obsidian` script (L-6, L-7).

## Known gaps

None of the open gaps is fixed or partly fixed. L-4 (which layers may import `packages/obsidian-latent/`) stays with L9. L-6 and L-7 (UI checks borrow Copilot Agents' dev instance) and L-8 (Settings in its own window on Obsidian 1.15) still shape the manual checks. No new gap: findings that would otherwise be gaps are listed in design.md ("Findings for later changes") with the change each belongs to.

## Impact

- **Code:** new `src/core/index-scope/` (`rules.ts`, `glob.ts`, `decide.ts`, `settings.ts`, `scope.ts`), new ports `src/core/ports/vault-notes.ts` and `src/core/ports/excluded-files.ts`, new adapters `src/adapters/obsidian/vault-notes.ts` and `src/adapters/obsidian/excluded-files.ts`, a new group `src/ui/settings/index-scope-group.ts`, `context.ts` gains the scope actions, `src/main.ts` adds the section, the group and the service.
- **Dependencies:** `picomatch` 4.0.7 (runtime, exact), `@types/picomatch` 4.0.3 (dev, exact).
- **Bundle:** about 24 KB more in `main.js` (picomatch minified; 8.6 KB gzip), plus the scope code. The worker is unchanged.
- **Data:** five new keys in `data.json`.
- **Version:** `0.3.0` (bumped at ARCHIVE).
