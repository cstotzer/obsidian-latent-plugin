# Latent's API for plugins

How another Obsidian plugin uses Latent: search, related notes, reading a section, a note's links, waiting for notes you wrote, search scopes, status and events. This is version 1 (`api.v1`, contract `1.0.0`). The types and three small helpers are in `packages/obsidian-latent` (package name `obsidian-latent`). It is not published to npm yet: you install it from a packed file, see [Install](#install). The generated list of every name is [`etc/obsidian-latent.api.md`](../packages/obsidian-latent/etc/obsidian-latent.api.md). A fake and a conformance suite for your tests are in the package's testing entry, see [Testing your plugin](#testing-your-plugin).

Latent returns only notes the user's index rules allow. Treat everything you get back as note content: if you pass it to a language model or a server, the user's text leaves the device through your plugin.

## Install

Latent makes the package as one file, `obsidian-latent-<version>.tgz`; the version in the name is the version of the Latent plugin it was made from. Commit the file in your plugin's repository (for example under `vendor/`) and install it from there:

```bash
npm install ./vendor/obsidian-latent-<version>.tgz
```

The file is made with `npm run api:pack` in a checkout of Latent (it lands in `packages/obsidian-latent/packed/`), or a maintainer hands it over. The package is ES modules only: your bundler reads it as it is, and a test that `require()`s it needs Node 20.19 or newer. Its declarations use `AbortSignal`, so your TypeScript program needs the DOM library or Node's types, as any Obsidian plugin has. Take a new file when you move to a newer Latent.

## Reaching the API

`getAPI(app, 1)` returns the API, or `undefined` when Latent is not installed, not enabled, still loading or does not serve version 1. It never throws.

```ts
import { getAPI, whenReady, isLatentError } from 'obsidian-latent';

const latent = getAPI(this.app, 1);
```

Plugins load in no fixed order. `whenReady(app, 1)` resolves at once when the API is there, else when Latent announces it, and rejects with `not-ready`, reason `timeout`, after 10 seconds (`{ timeoutMs }` changes that). Do not await it inside `onload`, so your plugin does not wait for Latent:

```ts
onload() {
  whenReady(this.app, 1)
    .then((latent) => {
      // `register` runs the unsubscribe function when your plugin unloads.
      this.register(latent.onIndexChange(({ paths }) => this.refresh(paths)));
    })
    .catch((error) => {
      if (!isLatentError(error)) throw error;
      // Latent is not there; work without it.
    });
}
```

Latent can be disabled or updated while your plugin runs. A kept object then rejects every call with `not-ready`, reason `unloaded`, and calls no listener again. So call `getAPI` when you need it instead of keeping the object, and to subscribe again after a reload listen to the workspace event `LATENT_API_READY_EVENT` (`latent:api-ready`).

`latent.apiVersion` is the version of this contract. `latent.supports(feature)` says whether a feature is there: `search`, `related`, `read-section`, `events` and `link` in 1.0, `settle`, `scopes`, `links`, `find-note`, `outline` and `relevance` (added later, see [Additions after 1.0](#additions-after-10)), and `false` for any other name.

## search

```ts
const { results, partial, mode } = await latent.search('quarterly planning', {
  limit: 5,
  where: { all: [{ folder: 'Projects' }, { not: { tag: 'archive' } }] },
});
```

The query has 1 to 1,000 characters.

| Option | Default | Meaning |
|---|---|---|
| `limit` | 10 | 1 to 100 hits |
| `level` | `section` | a hit is a `section` or a whole `note` |
| `mode` | `hybrid` | `hybrid` (meaning and keywords), `semantic` or `keyword` |
| `where` | none | a filter, below |
| `scope` | none | the name of one of the user's [search scopes](#search-scopes); it narrows the search together with `where` |
| `relevance` | the user's setting | `all`, `loose`, `normal` or `strict`: how hard hits that are not close enough are dropped, see [Relevance](#relevance); check `supports('relevance')` |
| `signal` | none | an `AbortSignal`; the call then rejects with `aborted` |

`limit` is the most you get, not what you get: `search` and `related` return only what is close enough to the query or target, so they may return fewer hits, or none. An empty `results` is a complete answer, not an error. The user's setting "Result cutoff" decides how strict this is, unless the call names its own `relevance`.

### Relevance

Check `supports('relevance')` first; without it the option is ignored and the answer has no `match` and no `cut`.

- `all` runs no cutoff (the user's setting `Off`); `loose`, `normal` and `strict` drop more, in that order. A call may ask for stricter or looser than the setting: the cutoff is about quality, not access control, and never reaches a note the user excluded.
- Without `relevance` the user's setting "Result cutoff" applies. Any other value rejects `invalid-argument`.
- When a cutoff ran, the answer says how many candidates it dropped (`cut`) and each hit how it passed (`match`), see [Results](#results). `results: []` with `cut` above 0 means nothing in the vault is close enough; you may ask again with `relevance: 'all'` or tell the user. When a search runs by keywords alone, a narrow `where` or `scope` can also give such an answer, because a query word that none of the allowed sections holds still counts against the others; `relevance: 'all'` returns those sections.

```ts
let answer = await latent.search(question);
if (answer.results.length === 0 && (answer.cut ?? 0) > 0) {
  answer = await latent.search(question, { relevance: 'all' }); // weaker matches, with no `match` or `cut`
}
```

A `hybrid` search answers by keywords when search by meaning cannot run, and `mode` in the answer says what ran. A `semantic` search rejects with `not-ready` and a reason then.

**Filters.** One kind per object, at most 8 deep and 64 filters in all. A filter that is not understood is refused with `invalid-argument`, never ignored.

| Filter | Matches |
|---|---|
| `{ all: [...] }`, `{ any: [...] }`, `{ not: ... }` | combines filters |
| `{ folder: 'Projects' }` | notes in the folder and its subfolders |
| `{ tag: 'archive' }` | notes with the tag or a tag below it |
| `{ property: 'status', op: 'eq', value: 'open' }` | `op` is `exists` (no `value`), `eq`, `ne`, `contains`, `lt`, `lte`, `gt` or `gte` (numbers or ISO dates) |
| `{ modified: { after: '2026-01-01', before: '2026-06-30' } }` | by the file's change time, ISO dates or date-times |

A property filter may name only properties the user listed under "Returnable properties"; any other name is `invalid-argument`.

## related

```ts
const byNote = await latent.related({ path: 'Projects/Plan.md' });
const bySection = await latent.related({ locator: byNote.results[0].locator });
const byText = await latent.related({ text: selection }, { level: 'section' });
```

The target is exactly one of a note, a section or a text of at most 10,000 characters (about the first 512 tokens of it count). The options are `limit`, `level` (here `note` by default), `where`, `scope` (a [search scope](#search-scopes)), `relevance` (see [Relevance](#relevance)) and `signal`. Related is by meaning only. A note or section target uses the vectors Latent already has; a text needs the embedding model on the device.

## readSection

```ts
const section = await latent.readSection(hit.locator, { maxChars: 4000 });
```

Returns the heading with everything under it, as the note is now, without frontmatter and comments. A locator without `headings` reads the whole note; an empty list reads the text before the first heading. The section is found by heading texts and ordinals, never by line numbers. `maxChars` is 20,000 by default and at most 100,000.

### The outline of a note

```ts
if (latent.supports('outline')) {
  const { outline } = await latent.readSection({ path: 'Projects/Plan.md' }, { outline: true });
  // outline: [{ level: 1, heading: 'Plan', line: 0, locator: { path, headings: ['Plan'], lines: [0, 12] } }, …]
  const second = await latent.readSection(outline[1].locator);
}
```

With `outline: true` the answer also has `outline`: the headings of the **whole note**, in document order, also when the locator names one section. Each entry is `{ level, heading, line, locator }`: `level` 1 to 6, `heading` the heading's own text, `line` the heading's line from 0, and `locator` the section under that heading, ready to pass to `readSection` as it is (heading texts, `headingOrdinals` where a name repeats, and the current lines). It is the locator a read of that section returns, so it reads back with `stale: false`.

- The text before the first heading has no entry (read it with `headings: []`); a note without headings has `outline: []`.
- `maxChars` cuts the text, never the outline. Without the option, or with `false`, the answer has no `outline` key.
- The note is excluded or not decided yet: the call rejects `excluded`, with or without `outline`. A section that is not found is `not-found` and gives no outline. An `outline` that is not a boolean rejects `invalid-argument`.
- The fake lists the outline from the Markdown it holds, so your test can read it too.

## Find a note

```ts
if (latent.supports('find-note')) {
  const { results } = await latent.findNote('q3 roadmap', { limit: 5 });
  // results[0]: { path: 'Projects/Plan.md', title: 'Plan', link: 'Plan', matchedOn: 'alias', alias: 'Q3 roadmap' }
  const { outline } = await latent.readSection({ path: results[0].path }, { outline: true });
}
```

`findNote(query, { limit, signal })` turns a half-remembered name into a path. It matches the query, as Obsidian's quick switcher does (so a typo or an abbreviation still finds the note), against each note's **title** (the file name without `.md`), its **aliases** (the frontmatter `aliases`) and its **path** (without `.md`, so a folder name finds the notes in it). The query is 1 to 1,000 characters; `limit` is 1 to 50, 10 by default.

- A hit has `path`, `title`, `link` (as on every hit), `matchedOn` and `alias`. `matchedOn` is `title`, `alias` or `path`: the name that matched best (an open enum: treat a value you do not know like `path`). `alias` is there only when `matchedOn` is `alias`, and is the alias as the note writes it.
- Each note appears once. The best match comes first; on a tie a title comes before an alias before a path, then the paths in order. There is **no score**: the order is all you get.
- **Aliases are names, so they are always searched and shown**, also when `aliases` is not on the user's "Returnable properties" list ([ADR 0012](adr/0012-aliases-are-names-not-properties.md)). Nothing else of a note's frontmatter is returned, and a filter on the property `aliases` is still refused like any property that is not returnable.
- It needs no index: it works while the index is building, without the embedding model and on every device. Nothing found is `{ results: [] }`, not an error.
- A note the user excluded, or that is not decided yet, is never found, whatever its title, alias or path, and is in no count. An empty query, a query of more than 1,000 characters or a bad `limit` rejects `invalid-argument`; an aborted `signal` rejects `aborted`; before Latent has started it rejects `not-ready`, reason `starting`.
- `findNote` answers a different question than `search`: it finds a note by its name, `search` by what it says.

The fake finds notes by the same rules with its own simple matcher (letters in order, case and accents folded); its order beyond "an exact name first" differs from Obsidian's. It reads the frontmatter key `aliases` (any case) of the Markdown you give it as Obsidian does: a list's strings, or a text as one alias (never split at commas); `alias` alone is not read.

## Links

```ts
if (latent.supports('links')) {
  const { outgoing, backlinks, unresolved, totals, partial } = await latent.links('Projects/Plan.md', {
    direction: 'out',
    query: 'storage',
    limit: 10,
  });
  // outgoing: the notes Plan links to. unresolved: link texts that open no file.
}
```

`links(path, options)` returns a note's link neighbours as Obsidian's link graph holds them: `outgoing` (the notes it links to), `backlinks` (the notes that link to it) and `unresolved` (link texts written in it that resolve to no file, each `{ text, mentions }`). The options are `direction` (`out`, `in` or `both`, `both` by default), `limit` (1 to 100, 20 by default, for each list), `query`, `where`, `scope` (a [search scope](#search-scopes)) and `signal`.

- A hit has `path`, `title`, `link`, `mentions` (how often the link is written; embeds count), `degree` (how many distinct notes it is linked with) and `hub`, true from 30 neighbours. Hubs, such as index notes, come after every other neighbour.
- Without a `query` the order is most mentioned first. With a `query` the neighbours it finds come first, ranked as a search at note level ranks notes (`score` is set on those, `mode` says `hybrid` or `keyword`), then the others by `mentions`. The query only orders: it never adds or drops a neighbour or changes a total. It loads the embedding model as a search does; leave it out to touch no model.
- `totals` counts the neighbours of each list before `limit`, after `where` and `scope`. `unresolved` is not narrowed by `where` or `scope`.
- A note the user excluded, or that is not decided yet, is in no hit, no total and no `degree`. If the asked note itself is excluded or not decided yet, the call rejects `excluded` (also for a path with no file); a path that is no Markdown note is `not-found`.
- `partial` is true while Obsidian has not read the metadata of every note, so the graph may be incomplete. The call works while the index is still building and on a device without the model.
- `links` answers what is linked, `related` what is about the same thing. They are different questions: use both.

The fake does not read links from your Markdown. It takes `links` in its options, by source note `{ out: { 'Target.md': 2 }, unresolved: { 'Missing page': 1 } }` (each count is how often the link is written; a target that is no held note is left out), and `fake.control.setLinks(links)` to change them. Backlinks are the other way round.

## Waiting for notes you wrote

Latent follows the vault on its own, but a note waits two seconds after its last change and then has to be read and embedded. A caller that writes notes and searches them a moment later would miss them. Name the notes you wrote and ask Latent to bring them in before you search:

```ts
if (latent.supports('settle')) {
  await this.app.vault.create(path, text);
  const { settled, pending } = await latent.settle([path]);
  // settled: the note is in. pending: the named notes that are not yet.
}
const { results } = await latent.search('what the note says');
```

`settle(paths, { timeoutMs, signal })` resolves `{ settled, pending }` once every named note is indexed as it is now, or when `timeoutMs` passes (10,000 by default, 0 to 60,000). `pending` lists the named notes that are still behind, each once, in the order you named them, and is empty when `settled` is true.

- A timeout resolves with `settled: false`; it never rejects. Search anyway, or try again. `timeoutMs: 0` looks once and answers at once (the notes are still moved past the two seconds).
- It takes 0 to 1,000 vault paths of 1 to 4,096 characters; an empty list resolves at once. A bad argument rejects `invalid-argument`, an aborted `signal` rejects `aborted`, and after unload it rejects `not-ready`, reason `unloaded`.
- Pass only notes you wrote. It does not prove that a note exists: a path that is no note answers settled. Settling the whole vault is a reconcile and costs accordingly.
- A path the user's rules exclude, or that is not decided yet, answers exactly like a path that does not exist (settled, never in `pending`), so settle cannot be used to find out what is excluded.
- While indexing is paused it answers at once with what is behind. On a device that keeps keywords only (indexing off on this device, or no model) a note counts as in when the keyword index holds it, so the answer does not wait for vectors that will not come.

The fake settles at once; `fake.control.holdSettle(paths)` keeps those paths in `pending` until `releaseSettle(paths)` or a `setNote` for that path, whatever `timeoutMs` you pass, so you can test your handling of an unsettled answer.

## Search scopes

A user can give a part of the vault a name in Latent's settings, a *search scope* (Settings → Latent → Search scopes), for example "Wiki pages" for `{ "folder": "Wiki/pages" }`. A plugin then searches that part by name, without knowing the user's folders, tags or returnable properties:

```ts
if (latent.supports('scopes')) {
  const scopes = await latent.scopes();
  // [{ name: 'Wiki pages', usable: true }, { name: 'Broken', usable: false }]
  const { results } = await latent.search('quarterly planning', {
    scope: 'Wiki pages',
    where: { tag: 'draft' },
  });
}
```

`scopes()` resolves the scopes in the order of the user's settings, each as `{ name, usable }`. There is no change event: ask again when you need the list. `search` and `related` take `scope`, a name:

- A note must match the scope's filter **and** your `where`. Without `where` the scope alone decides.
- The name is matched ignoring case and surrounding spaces. An unknown name rejects `invalid-argument`, and so does a scope with `usable: false` (its filter or name needs fixing in Latent's settings, or a property it names is no longer returnable) and a `scope` that is not a non-empty string. The error message never holds the scope's filter.
- Usability is decided on every call, so the list can change under you: a scope that was usable can be refused the next call.
- `readSection` and `settle` take no scope, and one call takes one scope.
- The filter behind a scope is never shown to a plugin: `scopes()` lists names and `usable` only.
- A scope only **narrows** a search inside what the user lets Latent index. It never widens it, and it is not access control: any plugin may name any scope, or none.

The fake takes `scopes` in its options and `fake.control.setScopes(scopes)` to change them; each is `{ name, where }` with `where` as a filter object. The fake judges usability as Latent does, by the name rules (1 to 40 characters after trimming, the first of two equal names counts) and by the filter checks, against its `returnableProperties`.

## Results

`search` and `related` return `{ results, partial, mode }`, best first, and `cut` when a cutoff ran. `partial` is true while the index does not yet hold every note it should.

`cut` is the number of candidates (sections, or notes at level `note`) that the cutoff dropped, `0` included; it is absent when no cutoff ran (`relevance: 'all'`, or no `relevance` and the setting at `Off`). Hits left out only because of `limit` do not count. Read it as a flag, not a measure (`cut > 0`): it depends on `limit`.

Each hit is:

| Field | Meaning |
|---|---|
| `locator` | `path`, and for a section `headings`, `headingOrdinals` (only when a heading is not the first of its name) and `lines` (from 0, a hint) |
| `title` | the note's name without `.md` |
| `link` | link text for the note and section |
| `snippet` | a piece of the text; may be empty |
| `score` | in (0, 1]; ranks the hits of one response only, never compare across responses |
| `match` | present when a cutoff ran: `strong` (close in meaning), `weak` (a little less close, and it shares words with the query) or `keyword` (it shares the query's rarer words, those that carry most of the query's weight: rarer words weigh more, so one rare word can be enough and a few common words are not). An open enum: treat a value you do not know like `strong` |

`readSection` returns `locator` (with the current lines), `link`, `text`, `stale` (the lines moved) and `truncated` (present only when the text was cut). Results are plain JSON data and yours to change.

**Links.** Write `link` between double brackets, in any note of the vault: `` `[[${hit.link}]]` ``. It is a wikilink target, not Markdown, and already includes the heading part when there is one.

## status

```ts
const { state, semantic, counts } = latent.status();
```

| Field | Meaning |
|---|---|
| `state` | `starting` (until Latent has started, loaded its saved index and, unless indexing is paused, read the notes for keyword search), `indexing`, `ready` or `error` |
| `progress` | `{ done, total }` in notes, while indexing |
| `counts` | `{ notes, sections }` a search can return on this device |
| `updatedAt` | ISO time of the last change of the index |
| `error` | `{ code, message }` after a failed load or run |
| `semantic` | whether a search by meaning can run now |

`semantic` is independent of `state`: a phone that does not build an index can be `ready` with `semantic` false, and search then works by keywords.

## Errors

Every rejection is a `LatentError` with a stable `code`. Recognise it with `isLatentError(error)`, never `instanceof`: each plugin bundles its own copy of the helpers. The message is not part of the contract.

| Code | When |
|---|---|
| `invalid-argument` | an argument, option or filter is not valid |
| `not-found` | no such note or section |
| `excluded` | the user's rules keep the note out, or this is not decided yet |
| `not-ready` | cannot answer now; `reason` says why: `starting`, `loading`, `no-vectors`, `source-not-indexed`, `model-missing`, `unloaded` or `timeout` |
| `aborted` | your signal stopped the call |
| `backend-failed` | the embedding model could not answer |
| `internal` | anything else |

## Events

```ts
this.register(latent.onStatusChange((status) => this.show(status)));
this.register(latent.onIndexChange(({ paths }) => this.refresh(paths)));
```

Each returns a function that removes the listener. A listener that throws does not affect the others.

- `onStatusChange` is called when the status changes, at most once a second, always with the latest at the end.
- `onIndexChange` names notes whose search results changed: added, edited, removed or moved (both paths). Notes outside the user's rules are never named. So when the user changes the rules, notes that left the index are not reported: do not keep results longer than you need them.

## Your side of the deal

Version 1 only grows. For that to be safe, a caller:

- ignores fields it does not know;
- treats a `state` it does not know as not ready;
- treats an error `code` or `reason` it does not know as a failure;
- asks `supports()` before using a feature newer than 1.0.

## Testing your plugin

The testing entry `obsidian-latent/testing` has a fake of the API and a conformance suite. It needs no Obsidian, no Latent and no dependency, and it is separate from the main entry, so your plugin's bundle never carries it. Install the package as described in [Install](#install). Its names are listed in [`etc/obsidian-latent-testing.api.md`](../packages/obsidian-latent/etc/obsidian-latent-testing.api.md).

### The fake

`createFakeLatent` keeps a few Markdown notes in memory. Its `api` is what the Latent plugin holds, so `getAPI` finds it on a fake `app`:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { getAPI, isLatentError } from 'obsidian-latent';
import { createFakeLatent } from 'obsidian-latent/testing';

test('my plugin searches Latent', async () => {
  const fake = createFakeLatent({
    notes: {
      'Notes/Lakehouse.md': '# Lakehouse\n\n## Advantages\n\nOne copy of the data.\n',
      'Private/Secret.md': 'Never returned.',
    },
    excluded: ['Private/'],
  });
  const app = {
    plugins: { plugins: { latent: { api: fake.api } } },
    workspace: { on: () => ({}), offref: () => {} },
  };
  const latent = getAPI(app, 1);
  assert.ok(latent);

  const { results } = await latent.search('lakehouse advantages', { where: { folder: 'Notes' } });
  assert.equal(results[0].link, 'Notes/Lakehouse#Advantages');
  const section = await latent.readSection(results[0].locator);
  assert.match(section.text, /One copy/);

  fake.control.failNext('backend-failed');
  await assert.rejects(latent.search('lakehouse'), (error) => isLatentError(error) && error.code === 'backend-failed');
});
```

`notes` maps a vault path to Markdown, or to `{ markdown, modified }` when a `modified` filter matters. Further options: `returnableProperties` (the properties a filter may name), `scopes` (see [Search scopes](#search-scopes)), `status`, `semantic: false` (keyword only, as on a device without the model) and `relevance` (the user's level when a call names none).

The fake's `relevance` is `all` by default, so that no hit is cut (Latent's own default is `normal`): pass `relevance: 'normal'` to test how you handle a cut answer. It judges by the words a section shares with the query. For a query or a text, `strict` needs every distinct word, `normal` half of them, `loose` one; below half is `weak` at `loose`. For a note or section, the share is relative to the best neighbour's (`strict` three quarters, `normal` half, `loose` any), all `strong`. Without search by meaning every hit that passes is `keyword`.

`control` drives it. `setNote(path, markdown)` adds or changes a note (`null` removes it) and calls your `onIndexChange` listener; `setStatus(partial)` calls your `onStatusChange` listener at once; `failNext(code, reason?)` makes the next call reject; `holdSettle(paths)` and `releaseSettle(paths)` keep notes pending for `settle`; `setScopes(scopes)` replaces the search scopes; `unload()` behaves as when the user disables Latent.

```ts
const heard: string[] = [];
fake.v1.onIndexChange(({ paths }) => heard.push(...paths));
fake.control.setNote('Notes/New.md', 'A new note.');
fake.control.setStatus({ state: 'indexing', progress: { done: 1, total: 2 } });
```

The fake follows the contract, not Latent's inner workings. It does not imitate:

- Obsidian's link names: its `link` is the path without `.md` plus `#` and the last heading, while Latent uses the shortest unique note name, and the whole heading path when the last heading repeats;
- ranking and snippets: it ranks by the words of the query, in every mode;
- the removal of `%% comments %%`, and setext headings;
- the once-a-second limit of status events;
- the keyword-only reasons other than `model-missing` and `no-vectors`.

### The conformance suite

If you put your own layer over `api.v1` (a port with a cache, or another backend), `runConformance` checks that it still keeps the contract. It runs on its own small vault: give it a function that builds your backend over `fixture.notes`, with `fixture.excluded` excluded, `fixture.returnableProperties` returnable, `fixture.scopes` offered as search scopes and `fixture.links` as the link graph, and your runner's `test`. `fixture.links` comes in Obsidian's shapes (`resolved` and `unresolved`, each by source note); the fake takes links by source note, so convert them:

```ts
import test from 'node:test';
import { createFakeLatent, runConformance } from 'obsidian-latent/testing';
import type { ConformanceFixture, FakeLinks } from 'obsidian-latent/testing';

function linksOf(fixture: ConformanceFixture): FakeLinks {
  const links: Record<string, { out?: Record<string, number>; unresolved?: Record<string, number> }> = {};
  for (const [source, out] of Object.entries(fixture.links.resolved)) links[source] = { out: { ...out } };
  for (const [source, unresolved] of Object.entries(fixture.links.unresolved)) {
    links[source] = { ...links[source], unresolved: { ...unresolved } };
  }
  return links;
}

runConformance(
  'my port',
  (fixture) => {
    const fake = createFakeLatent({
      notes: fixture.notes,
      excluded: fixture.excluded,
      returnableProperties: fixture.returnableProperties,
      scopes: fixture.scopes,
      links: linksOf(fixture),
    });
    return { v1: new MyPort(fake.v1), control: fake.control };
  },
  { test },
);
```

The backend may be a promise, and may have a `dispose` that runs after each group of cases. `control` (`setNote`, `unload`) is what the event and unload cases need; `setNote` resolves once your index listeners have heard of the change. What your backend cannot do, list up front in `unsupported` (`set-note`, `unload`, `events`, `related`, `read-section`, `settle`, `scopes`, `links`, `find-note`, `outline`, `relevance`); those cases are then reported as skipped, through your `skip(name, reason)` when you give one. A need that is missing and not listed fails and names what to list.

The `relevance` cases hold for any backend: an unknown level is refused, `all` gives no `match` and no `cut`, the other levels give a `match` on every hit and a whole `cut`, the counts never grow from `all` to `strict` (at a `limit` of 100), and a query nothing holds is not an error. Which query is cut is each backend's own and is not checked.

Not checked: which hit ranks first, scores across calls, snippet text, the exact link text and timing.

## Additions after 1.0

`apiVersion` stays `1.0.0` until Latent itself reaches 1.0.0 ([ADR 0011](adr/0011-api-version-stays-1-0-0-until-latent-1-0-0.md)). Until then a call or option added to version 1 is found with `supports()`, and the API report shows the addition. So ask `supports()` before using one:

- `settle`: waits until notes you wrote are indexed, see [Waiting for notes you wrote](#waiting-for-notes-you-wrote).
- `scopes`: lists the user's search scopes, and the `scope` option of `search` and `related` uses one, see [Search scopes](#search-scopes).

- `links`: a note's links, backlinks and unresolved link texts, see [Links](#links).
- `find-note`: finds a note by a half-remembered title, alias or path, see [Find a note](#find-a-note).
- `outline`: the `outline` option of `readSection`, the headings of a note with ready locators, see [The outline of a note](#the-outline-of-a-note).
- `relevance`: the `relevance` option of `search` and `related`, `match` on a hit and `cut` on an answer, see [Relevance](#relevance).

Planned the same way: metadata fields in results, and links relative to a source note or in Markdown form.
