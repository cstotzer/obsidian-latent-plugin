// The conformance suite (api-conformance design D3, D4): what the contract of `api.v1` promises, run
// against any backend in any test runner. Ranking, scores across calls, snippet text, the exact link
// text and timing are each backend's own and are not checked. No timer, no I/O, and it never logs.

import type {
  Filter,
  FindNoteResponse,
  Hit,
  IndexChange,
  LatentV1,
  LinkHit,
  LinksResponse,
  Locator,
  NoteMatch,
  OutlineEntry,
  RelatedTarget,
  Relevance,
  SearchLevel,
  SearchMode,
  SearchResponse,
} from '../v1';
import { checksFor, show, type Checks } from './checks';
import {
  conformanceFixture,
  DIAGRAM,
  GERMAN,
  LAKEHOUSE,
  PIPELINE,
  PLAIN,
  PLAN,
  PLAN_ALIAS,
  SCOPE_DONE,
  SCOPE_PRIVATE,
  SCOPE_PROJECTS,
  SECRET,
  SECRET_ALIAS,
  SECRET_WORD,
  type ConformanceFixture,
} from './fixture';

/** What a backend lets the suite do to it. */
export interface ConformanceControl {
  /** Adds or changes a note, or removes it with null; resolves once the index listeners have heard of it. */
  setNote?(path: string, markdown: string | null): void | Promise<void>;
  /** As when the plugin is disabled. */
  unload?(): void | Promise<void>;
}

/** A backend under test. */
export interface ConformanceBackend {
  /** Over the fixture's notes, ready, with its excluded notes excluded. */
  readonly v1: LatentV1;
  /** Without it the events and unload cases cannot run. */
  readonly control?: ConformanceControl;
  /** Called after each case group. */
  dispose?(): void | Promise<void>;
}

/** Something a backend cannot do, so that the cases which need it are skipped. */
export type ConformanceGap = 'set-note' | 'unload' | 'events' | 'related' | 'read-section' | 'settle' | 'scopes' | 'links' | 'find-note' | 'outline' | 'relevance';

/** How `runConformance` reaches the test runner. */
export interface ConformanceOptions {
  /** The runner's `test`; those of `node:test`, Vitest and Jest fit. */
  test(name: string, fn: () => Promise<void>): unknown;
  /** Reports a skipped case; without it a skipped case is a passing test named as skipped. */
  skip?(name: string, reason: string): unknown;
  /** What the backend cannot do, declared up front. */
  readonly unsupported?: readonly ConformanceGap[];
}

const FEATURES = ['search', 'related', 'read-section', 'events', 'link', 'settle', 'scopes', 'links', 'find-note', 'outline', 'relevance'];
const MEMBERS = ['supports', 'status', 'search', 'related', 'readSection', 'onStatusChange', 'onIndexChange'] as const;
const STATUS_KEYS = ['state', 'progress', 'counts', 'updatedAt', 'error', 'semantic'];
const RESPONSE_KEYS = ['results', 'partial', 'mode', 'cut'];
const HIT_KEYS = ['locator', 'title', 'link', 'snippet', 'score', 'match'];
const LOCATOR_KEYS = ['path', 'headings', 'headingOrdinals', 'lines'];
const SECTION_KEYS = ['locator', 'link', 'text', 'stale', 'truncated', 'outline'];
const OUTLINE_KEYS = ['level', 'heading', 'line', 'locator'];
const FIND_KEYS = ['results'];
const MATCH_KEYS = ['path', 'title', 'link', 'matchedOn', 'alias'];
const SETTLE_KEYS = ['settled', 'pending'];
const SCOPE_KEYS = ['name', 'usable'];
const LINKS_KEYS = ['outgoing', 'backlinks', 'totals', 'unresolved', 'partial', 'mode'];
const LINK_HIT_KEYS = ['path', 'title', 'link', 'mentions', 'degree', 'hub', 'score'];
const LINK_TOTALS_KEYS = ['outgoing', 'backlinks', 'unresolved'];
const UNRESOLVED_KEYS = ['text', 'mentions'];
/** A note with this many neighbours is a hub. */
const HUB_DEGREE = 30;
const MODES: readonly string[] = ['hybrid', 'semantic', 'keyword'];
const LEVELS: readonly SearchLevel[] = ['section', 'note'];

interface Context {
  readonly v1: LatentV1;
  readonly control: ConformanceControl | undefined;
  readonly fixture: ConformanceFixture;
  readonly check: Checks;
  /** False when the gap is listed; fails when it is not listed and the backend lacks it. */
  readonly has: (gap: ConformanceGap) => boolean;
}

interface Group {
  readonly name: string;
  /** The group is skipped when one of these is listed as unsupported. */
  readonly needs: readonly ConformanceGap[];
  run(context: Context): void | Promise<void>;
}

const isExcludedPath = ({ excluded, excludedFolder }: ConformanceFixture, path: string): boolean =>
  excluded.includes(path) || path.startsWith(`${excludedFolder}/`);

function checkLocator(check: Checks, name: string, locator: Locator): void {
  check.keysOnly(name, locator, LOCATOR_KEYS);
  check.ok(name, typeof locator.path === 'string' && locator.path !== '', `no path in ${show(locator)}`);
}

/** The envelope, the keys, the scores and plain JSON of one answer. */
function checkResponse({ check }: Context, name: string, response: SearchResponse, level: SearchLevel, limit: number): void {
  check.plain(`answer of ${name}`, response);
  check.keysOnly(`envelope of ${name}`, response, RESPONSE_KEYS);
  check.ok(`envelope of ${name}`, typeof response.partial === 'boolean', `partial is ${show(response.partial)}`);
  check.ok(`mode of ${name}`, MODES.includes(response.mode), `mode is ${show(response.mode)}`);
  check.ok(`limit of ${name}`, response.results.length <= limit, `${response.results.length} hits for a limit of ${limit}`);
  let before = 1;
  for (const hit of response.results) {
    check.keysOnly(`hit of ${name}`, hit, HIT_KEYS);
    checkLocator(check, `locator of ${name}`, hit.locator);
    if (level === 'note') check.keysOnly(`note-level locator of ${name}`, hit.locator, ['path']);
    for (const key of ['title', 'link', 'snippet'] as const) {
      check.ok(`hit of ${name}`, typeof hit[key] === 'string', `${key} is ${show(hit[key])}`);
    }
    check.ok(`score of ${name}`, hit.score > 0 && hit.score <= 1, `${show(hit.score)} is not in (0, 1]`);
    check.ok(`score order of ${name}`, hit.score <= before, `${show(hit.score)} after ${show(before)}`);
    before = hit.score;
  }
}

/** Searches that must find something in the fixture. */
async function found({ v1, check }: Context, query: string, level: SearchLevel = 'section'): Promise<readonly Hit[]> {
  const { results } = await v1.search(query, { level });
  check.ok(`search '${query}'`, results.length > 0, 'no hit for words of the fixture');
  return results;
}

const surface: Group = {
  name: 'surface',
  needs: [],
  run({ v1, check, has }) {
    check.ok('apiVersion', /^1\.\d+\.\d+$/.test(v1.apiVersion), `${show(v1.apiVersion)} is not a 1.x.y version`);
    for (const member of MEMBERS) check.ok('members', typeof v1[member] === 'function', `${member} is no function`);
    for (const feature of FEATURES) {
      const optional =
        feature === 'related' || feature === 'read-section' || feature === 'events' || feature === 'settle' || feature === 'scopes' ||
        feature === 'links' ||
        feature === 'find-note' ||
        feature === 'outline' ||
        feature === 'relevance';
      if (optional && !has(feature)) continue;
      check.equal(`supports '${feature}'`, v1.supports(feature), true);
    }
    for (const unknown of ['', 'conformance-unknown-feature']) check.equal(`supports '${unknown}'`, v1.supports(unknown), false);
  },
};

const status: Group = {
  name: 'status',
  needs: [],
  run({ v1, check, fixture }) {
    const answer = v1.status();
    check.plain('answer', answer);
    check.keysOnly('keys', answer, STATUS_KEYS);
    check.keysOnly('counts', answer.counts, ['notes', 'sections']);
    check.ok('state', typeof answer.state === 'string' && answer.state !== '', `state is ${show(answer.state)}`);
    check.ok('semantic', typeof answer.semantic === 'boolean', `semantic is ${show(answer.semantic)}`);
    for (const count of [answer.counts.notes, answer.counts.sections]) {
      check.ok('counts', Number.isInteger(count) && count >= 0, `${show(count)} is no count`);
    }
    const inScope = Object.keys(fixture.notes).filter((path) => !isExcludedPath(fixture, path)).length;
    check.ok('counts', answer.counts.notes <= inScope, `${answer.counts.notes} notes, but only ${inScope} are not excluded`);
    const kept: unknown = JSON.parse(JSON.stringify(answer));
    const changed = answer as { state: string; counts: { notes: number } };
    changed.counts.notes = -1;
    changed.state = 'changed';
    check.equal('a changed answer', v1.status(), kept);
  },
};

const searchShape: Group = {
  name: 'search shape',
  needs: [],
  async run(context) {
    const { v1, check } = context;
    const { semantic } = v1.status();
    const modes: readonly SearchMode[] = ['hybrid', 'keyword', 'semantic'];
    for (const query of ['lakehouse', 'pipeline notes', 'Datenqualität Prüfungen']) {
      await found(context, query);
      for (const level of LEVELS) {
        for (const mode of modes) {
          const name = `search '${query}' (${level}, ${mode})`;
          if (mode === 'semantic' && !semantic) {
            await check.rejects(name, () => v1.search(query, { level, mode }), 'not-ready', [query]);
            continue;
          }
          const response = await v1.search(query, { level, mode });
          checkResponse(context, name, response, level, 10);
          if (mode === 'hybrid' && !semantic) check.equal(`mode of ${name}`, response.mode, 'keyword');
        }
      }
    }
    for (const limit of [1, 2]) {
      checkResponse(context, `search with limit ${limit}`, await v1.search('pipeline notes', { limit }), 'section', limit);
    }
    const first = (await v1.search('lakehouse')).results;
    const changed = first[0] as unknown as { title: string; locator: { path: string } };
    changed.title = 'changed';
    changed.locator.path = 'changed.md';
    (first as Hit[]).length = 0;
    const next = (await v1.search('lakehouse')).results;
    check.ok('a changed answer', next.length > 0, 'the next answer is empty');
    check.ok(
      'a changed answer',
      next.every((hit) => hit.title !== 'changed' && hit.locator.path !== 'changed.md'),
      'the next answer holds the change',
    );
  },
};

const links: Group = {
  name: 'links',
  needs: [],
  async run(context) {
    const { check } = context;
    for (const [query, level] of [
      ['lakehouse advantages', 'section'],
      ['pipeline notes', 'section'],
      ['lakehouse', 'note'],
      ['Prüfungen', 'section'],
    ] as const) {
      for (const { link, locator } of await found(context, query, level)) {
        const name = `link of '${query}'`;
        check.ok(name, link !== '', `empty for ${show(locator)}`);
        check.ok(name, !/\.md|\[\[|\]\]|\|/i.test(link), `${show(link)} holds '.md', brackets or '|'`);
        if (locator.headings?.length) check.ok(name, link.includes('#'), `${show(link)} names no heading of ${show(locator)}`);
      }
    }
  },
};

const roundTrip: Group = {
  name: 'round trip',
  needs: ['read-section'],
  async run(context) {
    const { v1, check, has } = context;
    if (!has('read-section')) return;
    for (const [query, level] of [
      ['lakehouse advantages', 'section'],
      ['pipeline', 'note'],
      ['Datenqualität Prüfungen', 'section'],
    ] as const) {
      for (const hit of await found(context, query, level)) {
        const name = `readSection of a hit of '${query}'`;
        const section = await v1.readSection(hit.locator);
        check.plain(name, section);
        check.keysOnly(name, section, SECTION_KEYS);
        checkLocator(check, name, section.locator);
        for (const key of ['path', 'headings', 'headingOrdinals'] as const) {
          check.equal(`${key} of ${name}`, section.locator[key], hit.locator[key]);
        }
        check.equal(`link of ${name}`, section.link, hit.link);
        check.equal(`stale of ${name}`, section.stale, false);
        const heading = hit.locator.headings?.[hit.locator.headings.length - 1];
        if (heading !== undefined) {
          const line = section.text.split('\n', 1)[0];
          check.ok(`text of ${name}`, line.startsWith('#') && line.includes(heading), `starts with ${show(line)}, not the heading`);
        }
      }
    }
    const advantages: Locator = { path: LAKEHOUSE, headings: ['Lakehouse', 'Advantages'] };
    const cut = await v1.readSection(advantages, { maxChars: 20 });
    check.equal('truncated with maxChars 20', cut.truncated, true);
    check.ok('text with maxChars 20', cut.text.length <= 20, `${cut.text.length} characters`);
    const notes: Locator = { path: PIPELINE, headings: ['Week 2', 'Notes'] };
    const second = await v1.readSection({ ...notes, headingOrdinals: [1, 2] });
    check.ok('a repeated heading', second.text.includes('evening') && !second.text.includes('morning'), `ordinal 2 read ${show(second.text)}`);
    const one = await v1.readSection(notes);
    check.ok('a repeated heading', one.text.includes('morning') && !one.text.includes('evening'), `ordinal 1 read ${show(one.text)}`);
  },
};

const related: Group = {
  name: 'related',
  needs: ['related'],
  async run(context) {
    const { v1, check, has } = context;
    if (!has('related')) return;
    const text: RelatedTarget = { text: 'lakehouse platform' };
    const note: RelatedTarget = { path: LAKEHOUSE };
    const headings = ['Lakehouse', 'Advantages'];
    const section: RelatedTarget = { locator: { path: LAKEHOUSE, headings } };
    if (!v1.status().semantic) {
      await check.rejects('related to a text without meaning', () => v1.related(text), 'not-ready', ['lakehouse']);
      return;
    }
    for (const level of LEVELS) {
      for (const [kind, target] of [
        ['note', note],
        ['section', section],
        ['text', text],
      ] as const) {
        const name = `related to a ${kind} (${level})`;
        const response = await v1.related(target, { level });
        checkResponse(context, name, response, level, 10);
        const paths = response.results.map((hit) => hit.locator.path);
        if (kind === 'note' && level === 'note') {
          check.ok(name, !paths.includes(LAKEHOUSE), `returned the target note ${show(LAKEHOUSE)}`);
        }
        if (kind === 'section' && level === 'section') {
          const itself = response.results.some(
            ({ locator }) => locator.path === LAKEHOUSE && show(locator.headings) === show(headings),
          );
          check.ok(name, !itself, `returned the target section ${show(headings)}`);
        }
      }
    }
  },
};

const filters: Group = {
  name: 'filters',
  needs: [],
  async run({ v1, check }) {
    const query = 'platform pipeline';
    const paths = async (name: string, where: Filter): Promise<string[]> => {
      const { results } = await v1.search(query, { where, level: 'note', limit: 100 });
      check.ok(name, results.length > 0, 'no hit');
      return results.map((hit) => hit.locator.path).sort();
    };
    const only = async (name: string, where: Filter, allowed: (path: string) => boolean): Promise<void> => {
      const other = (await paths(name, where)).filter((path) => !allowed(path));
      check.ok(name, other.length === 0, `also returned ${show(other)}`);
    };
    await only('folder', { folder: 'Notes' }, (path) => path.startsWith('Notes/'));
    await only('tag', { tag: 'data' }, (path) => path === LAKEHOUSE);
    await only('property', { property: 'owner', op: 'eq', value: 'team-a' }, (path) => path === LAKEHOUSE);
    await only('not', { not: { folder: 'Notes' } }, (path) => !path.startsWith('Notes/'));
    await only('all', { all: [{ folder: 'Notes' }, { tag: 'data' }] }, (path) => path === LAKEHOUSE);
    check.equal('any', await paths('any', { any: [{ tag: 'data' }, { folder: 'Projects' }] }), [LAKEHOUSE, PLAN]);
    await check.rejects(
      'a property that is not returnable',
      () => v1.search(query, { where: { property: 'status', op: 'eq', value: 'done' } }),
      'invalid-argument',
      [query, 'status', 'done'],
    );
  },
};

const errors: Group = {
  name: 'errors',
  needs: [],
  async run({ v1, check, has }) {
    const query = 'lakehouse';
    const long = 'q'.repeat(1001);
    const invalid = (name: string, call: () => Promise<unknown>, inputs: readonly string[]): Promise<void> =>
      check.rejects(name, call, 'invalid-argument', inputs);
    await invalid('an empty query', () => v1.search(''), []);
    await invalid('a query of 1,001 characters', () => v1.search(long), [long.slice(0, 20)]);
    await invalid('limit 0', () => v1.search(query, { limit: 0 }), [query]);
    await invalid('limit 101', () => v1.search(query, { limit: 101 }), [query]);
    const unknown = { colour: 'quokka' } as unknown as Filter;
    await invalid('an unknown filter kind', () => v1.search(query, { where: unknown }), [query, 'quokka']);
    if (has('related')) {
      const two = { path: LAKEHOUSE, text: 'quokka' } as unknown as RelatedTarget;
      await invalid('a related target of two kinds', () => v1.related(two), [LAKEHOUSE, 'quokka']);
    }
    if (has('read-section')) {
      await check.rejects(
        'a missing heading',
        () => v1.readSection({ path: LAKEHOUSE, headings: ['Quokka'] }),
        'not-found',
        [LAKEHOUSE, 'Quokka'],
      );
      await check.rejects('a missing note', () => v1.readSection({ path: 'Notes/Quokka.md' }), 'not-found', ['Quokka']);
    }
    const stopped = new AbortController();
    stopped.abort();
    await check.rejects('an aborted signal', () => v1.search(query, { signal: stopped.signal }), 'aborted', [query]);
  },
};

const privacy: Group = {
  name: 'privacy',
  needs: [],
  async run({ v1, check, has, fixture }) {
    const { semantic } = v1.status();
    const inputs = [SECRET, 'Secret', SECRET_WORD];
    const noneOfIt = (name: string, { results }: SearchResponse): void => {
      for (const { locator, title, link, snippet } of results) {
        check.ok(name, !isExcludedPath(fixture, locator.path), `returned ${locator.path}`);
        const named = inputs.filter((input) => [title, link, snippet].some((held) => held.includes(input)));
        check.ok(name, named.length === 0, `the hit of ${locator.path} names ${show(named)}`);
      }
    };
    const modes: readonly SearchMode[] = semantic ? ['hybrid', 'keyword', 'semantic'] : ['hybrid', 'keyword'];
    for (const mode of modes) {
      for (const level of LEVELS) {
        const name = `search '${SECRET_WORD}' (${level}, ${mode})`;
        noneOfIt(name, await v1.search(SECRET_WORD, { mode, level }));
        noneOfIt(`${name} in its folder`, await v1.search(SECRET_WORD, { mode, level, where: { folder: fixture.excludedFolder } }));
      }
    }
    if (has('related')) {
      if (semantic) noneOfIt(`related to the text '${SECRET_WORD}'`, await v1.related({ text: SECRET_WORD }, { limit: 100 }));
      const targets: readonly RelatedTarget[] = [{ path: SECRET }, { locator: { path: SECRET, headings: ['Secret'] } }];
      for (const target of targets) {
        await check.rejects('related to the excluded note', () => v1.related(target), 'excluded', inputs);
      }
    }
    if (has('read-section')) {
      await check.rejects('readSection of the excluded note', () => v1.readSection({ path: SECRET }), 'excluded', inputs);
    }
  },
};

/** Every call passes `timeoutMs: 0`, so no backend can hang the suite and no case depends on timing. */
const settle: Group = {
  name: 'settle',
  needs: ['settle'],
  async run({ v1, control, check, has, fixture }) {
    if (!has('settle')) return;
    const now = { timeoutMs: 0 };
    const inputs = [SECRET, 'Secret', SECRET_WORD];
    const answer = await v1.settle([LAKEHOUSE, PLAIN], now);
    check.plain('answer', answer);
    check.keysOnly('keys', answer, SETTLE_KEYS);
    check.ok('shape', typeof answer.settled === 'boolean', `settled is ${show(answer.settled)}`);
    check.ok('shape', Array.isArray(answer.pending) && answer.pending.every((path) => typeof path === 'string'), `pending is ${show(answer.pending)}`);
    check.equal('settled follows pending', answer.settled, answer.pending.length === 0);
    check.equal('an empty list', await v1.settle([]), { settled: true, pending: [] });
    const indexed = Object.keys(fixture.notes).filter((path) => !isExcludedPath(fixture, path));
    check.equal('the fixture notes, indexed', await v1.settle(indexed, now), { settled: true, pending: [] });
    const missing = await v1.settle(['Notes/Quokka.md'], now);
    check.equal('a path that is no note', missing, { settled: true, pending: [] });
    for (const names of [fixture.excluded, [...fixture.excluded, LAKEHOUSE, ...fixture.excluded]]) {
      const named = await v1.settle(names, now);
      check.ok('an excluded path', !named.pending.some((path) => isExcludedPath(fixture, path)), `pending names ${show(named.pending)}`);
      check.equal('an excluded path answers as a missing one', named, missing);
    }
    const kept: unknown = JSON.parse(JSON.stringify(answer));
    const changed = answer as { settled: boolean; pending: string[] };
    changed.settled = !changed.settled;
    changed.pending.push('changed.md');
    check.equal('a changed answer', await v1.settle([LAKEHOUSE, PLAIN], now), kept);
    const stopped = new AbortController();
    stopped.abort();
    await check.rejects('an aborted signal', () => v1.settle([LAKEHOUSE], { signal: stopped.signal }), 'aborted', [LAKEHOUSE]);
    const many = Array.from({ length: 1001 }, (_, i) => `Notes/Quokka${i}.md`);
    await check.rejects('1,001 paths', () => v1.settle(many), 'invalid-argument', [many[0]]);
    await check.rejects('a timeout below zero', () => v1.settle([SECRET], { timeoutMs: -1 }), 'invalid-argument', inputs);
    await check.rejects('a path that is no string', () => v1.settle([SECRET, 7 as unknown as string]), 'invalid-argument', inputs);
    if (has('set-note')) {
      await control?.setNote?.(PLAIN, `A note changed for settle, about the kookaburra.\n`);
      const settled = await v1.settle([PLAIN], now);
      check.equal('a note changed with setNote', settled, { settled: true, pending: [] });
      const { results } = await v1.search('kookaburra', { level: 'note' });
      check.ok('a note changed with setNote', results.some((hit) => hit.locator.path === PLAIN), `search found ${show(results.map((hit) => hit.locator.path))}`);
    }
  },
};

const scopes: Group = {
  name: 'scopes',
  needs: ['scopes'],
  async run({ v1, check, has, fixture }) {
    if (!has('scopes')) return;
    const expected = fixture.scopes.map(({ name }) => ({ name, usable: name !== SCOPE_DONE }));
    const answer = await v1.scopes();
    check.plain('answer', answer);
    for (const scope of answer) check.keysOnly('a scope', scope, SCOPE_KEYS);
    check.equal('the list, in order', answer, expected);
    const kept: unknown = JSON.parse(JSON.stringify(answer));
    const changed = answer as { name: string; usable: boolean }[];
    changed[0].name = 'changed';
    changed.push({ name: 'changed', usable: true });
    check.equal('a changed answer', await v1.scopes(), kept);

    const query = 'platform';
    const inside = (name: string, paths: readonly string[], folder: string): void => {
      const other = paths.filter((path) => !path.startsWith(`${folder}/`));
      check.ok(name, other.length === 0, `also returned ${show(other)}`);
    };
    const hits = async (name: string, scope: string): Promise<string[]> => {
      const { results } = await v1.search(query, { scope, level: 'note', limit: 100 });
      check.ok(name, results.length > 0, 'no hit');
      return results.map((hit) => hit.locator.path);
    };
    inside('a scope', await hits('a scope', SCOPE_PROJECTS), 'Projects');
    check.equal('a scope, in lower case', await hits('a scope, in lower case', SCOPE_PROJECTS.toLowerCase()), await hits('a scope', SCOPE_PROJECTS));
    const both = await v1.search(query, { scope: SCOPE_PROJECTS, where: { property: 'owner', op: 'eq', value: 'team-a' }, level: 'note' });
    check.equal('a scope and a where must both match', both.results, []);
    const same = await v1.search(query, { scope: SCOPE_PROJECTS, where: { folder: 'Projects' }, level: 'note' });
    check.ok('a scope and a where that agree', same.results.length > 0, 'no hit');

    // A scope only narrows: over the excluded folder it returns nothing, in every mode and at both levels.
    const modes: readonly SearchMode[] = v1.status().semantic ? ['hybrid', 'keyword', 'semantic'] : ['hybrid', 'keyword'];
    for (const mode of modes) {
      for (const level of LEVELS) {
        const name = `scope '${SCOPE_PRIVATE}' for '${SECRET_WORD}' (${level}, ${mode})`;
        const { results } = await v1.search(SECRET_WORD, { scope: SCOPE_PRIVATE, mode, level });
        check.equal(name, results, []);
      }
    }

    const quokka = 'Quokka scope';
    await check.rejects('an unknown scope', () => v1.search(query, { scope: quokka }), 'invalid-argument', [quokka, query]);
    await check.rejects('an unusable scope', () => v1.search(query, { scope: SCOPE_DONE }), 'invalid-argument', ['status', 'done']);
    await check.rejects('an empty scope', () => v1.search(query, { scope: '' }), 'invalid-argument', [query]);
    await check.rejects('a scope that is no string', () => v1.search(query, { scope: 7 as unknown as string }), 'invalid-argument', [query]);
    if (has('related') && v1.status().semantic) {
      const response = await v1.related({ path: LAKEHOUSE }, { scope: SCOPE_PROJECTS, limit: 100 });
      inside('related with a scope', response.results.map((hit) => hit.locator.path), 'Projects');
      await check.rejects('related with an unusable scope', () => v1.related({ path: LAKEHOUSE }, { scope: SCOPE_DONE }), 'invalid-argument', ['status', 'done']);
    }
  },
};

/** The shape, the limits and the order of one links answer; `asked` is what the call was given. */
function checkLinksAnswer(
  { check, fixture }: Context,
  name: string,
  answer: LinksResponse,
  asked: { readonly limit: number; readonly query: boolean },
): void {
  check.plain(`answer of ${name}`, answer);
  check.keysOnly(`envelope of ${name}`, answer, LINKS_KEYS);
  check.keysOnly(`totals of ${name}`, answer.totals, LINK_TOTALS_KEYS);
  check.ok(`envelope of ${name}`, typeof answer.partial === 'boolean', `partial is ${show(answer.partial)}`);
  if (asked.query) check.ok(`mode of ${name}`, answer.mode === 'hybrid' || answer.mode === 'keyword', `mode is ${show(answer.mode)}`);
  else check.ok(`mode of ${name}`, !('mode' in answer), `mode is ${show(answer.mode)} without a query`);
  for (const [way, hits] of [['outgoing', answer.outgoing], ['backlinks', answer.backlinks]] as const) {
    const label = `${way} of ${name}`;
    check.ok(label, hits.length <= asked.limit, `${hits.length} hits for a limit of ${asked.limit}`);
    let hubSeen = false;
    let before: LinkHit | null = null;
    for (const hit of hits) {
      check.keysOnly(label, hit, LINK_HIT_KEYS);
      for (const key of ['path', 'title', 'link'] as const) check.ok(label, typeof hit[key] === 'string' && hit[key] !== '', `${key} is ${show(hit[key])}`);
      check.ok(label, !/\.md|\[\[|\]\]|\|/i.test(hit.link), `${show(hit.link)} holds '.md', brackets or '|'`);
      check.ok(label, hit.path.toLowerCase().endsWith('.md'), `${show(hit.path)} is no Markdown note`);
      check.ok(label, !isExcludedPath(fixture, hit.path), `names the excluded note ${show(hit.path)}`);
      check.ok(label, Number.isInteger(hit.mentions) && hit.mentions >= 1, `mentions is ${show(hit.mentions)}`);
      check.ok(label, Number.isInteger(hit.degree) && hit.degree >= 0, `degree is ${show(hit.degree)}`);
      check.equal(`hub of ${label}`, hit.hub, hit.degree >= HUB_DEGREE);
      if (hit.score !== undefined) {
        check.ok(label, asked.query && hit.score > 0 && hit.score <= 1, `score ${show(hit.score)} (query ${asked.query})`);
      }
      check.ok(label, !hubSeen || hit.hub, `a hub comes before ${show(hit.path)}`);
      hubSeen ||= hit.hub;
      if (!asked.query && before && before.hub === hit.hub) {
        check.ok(label, before.mentions >= hit.mentions, `${show(before.path)} (${before.mentions}) before ${show(hit.path)} (${hit.mentions})`);
      }
      before = hit;
    }
    check.ok(label, answer.totals[way] >= hits.length, `total ${answer.totals[way]} below ${hits.length} hits`);
  }
  check.ok(`unresolved of ${name}`, answer.unresolved.length <= asked.limit, `${answer.unresolved.length} texts for a limit of ${asked.limit}`);
  check.ok(`unresolved of ${name}`, answer.totals.unresolved >= answer.unresolved.length, 'the total is below the list');
  for (const text of answer.unresolved) check.keysOnly(`unresolved of ${name}`, text, UNRESOLVED_KEYS);
}

const linkGraph: Group = {
  name: 'link-graph',
  needs: ['links'],
  async run(context) {
    const { v1, check, has } = context;
    if (!has('links')) return;
    const pairs = (hits: readonly LinkHit[]): (string | number)[][] => hits.map((hit) => [hit.path, hit.mentions]);

    const all = await v1.links(LAKEHOUSE);
    checkLinksAnswer(context, 'the lakehouse note', all, { limit: 20, query: false });
    // The excluded note, the attachment and the note itself are no neighbours; the notes that link the note are.
    check.equal('outgoing neighbours of the lakehouse note', pairs(all.outgoing), [[PIPELINE, 2], [PLAIN, 1]]);
    check.equal('outgoing total of the lakehouse note', all.totals.outgoing, 2);
    check.equal('backlinks of the lakehouse note', all.backlinks.map((hit) => hit.path).sort(), [GERMAN, PIPELINE, PLAN].sort());
    check.equal('backlink total of the lakehouse note', all.totals.backlinks, 3);
    check.equal('the pipeline note links the lakehouse note once', all.backlinks.find((hit) => hit.path === PIPELINE)?.mentions, 1);
    check.equal(
      'unresolved link texts',
      all.unresolved,
      [{ text: 'Missing page', mentions: 2 }, { text: 'Other gap', mentions: 1 }],
    );
    check.equal('unresolved total', all.totals.unresolved, 2);
    check.ok('an attachment', !JSON.stringify(all).includes(DIAGRAM) && !JSON.stringify(all).includes('diagram'), 'the attachment is named');
    check.ok('the note itself', [...all.outgoing, ...all.backlinks].every((hit) => hit.path !== LAKEHOUSE), 'it is its own neighbour');
    check.ok('an excluded note', !JSON.stringify(all).includes('Secret'), 'the excluded note is named');

    // A note linked both ways is one hit in each direction, and its degree counts distinct in-scope notes.
    const pipeline = await v1.links(PIPELINE);
    check.equal('the lakehouse note as a neighbour of the pipeline note', pairs(pipeline.outgoing), [[LAKEHOUSE, 1]]);
    check.equal('degree of the lakehouse note', pipeline.outgoing[0]?.degree, 4);
    check.equal('backlinks of the pipeline note', pairs(pipeline.backlinks), [[LAKEHOUSE, 2], [PLAN, 1]]);

    // Directions and limits.
    const into = await v1.links(LAKEHOUSE, { direction: 'in', limit: 1 });
    checkLinksAnswer(context, 'a limit of 1 and direction in', into, { limit: 1, query: false });
    check.equal('direction in: no outgoing', [into.outgoing, into.totals.outgoing, into.unresolved, into.totals.unresolved], [[], 0, [], 0]);
    check.equal('direction in: one backlink', into.backlinks.length, 1);
    check.equal('direction in: all backlinks counted', into.totals.backlinks, 3);
    const out = await v1.links(LAKEHOUSE, { direction: 'out', limit: 1 });
    checkLinksAnswer(context, 'a limit of 1 and direction out', out, { limit: 1, query: false });
    check.equal('direction out: no backlinks', [out.backlinks, out.totals.backlinks], [[], 0]);
    check.equal('direction out: the most mentioned', pairs(out.outgoing), [[PIPELINE, 2]]);
    check.equal('direction out: all counted', [out.totals.outgoing, out.totals.unresolved, out.unresolved.length], [2, 2, 1]);

    // A query only orders.
    for (const query of ['pipeline', 'warehouse platform', 'quokka']) {
      const asked = await v1.links(LAKEHOUSE, { query });
      checkLinksAnswer(context, `the query '${query}'`, asked, { limit: 20, query: true });
      for (const way of ['outgoing', 'backlinks'] as const) {
        check.equal(
          `${way} neighbours with the query '${query}'`,
          asked[way].map((hit) => hit.path).sort(),
          all[way].map((hit) => hit.path).sort(),
        );
        check.equal(`${way} degrees with the query '${query}'`, asked[way].map((hit) => [hit.path, hit.degree]).sort(), all[way].map((hit) => [hit.path, hit.degree]).sort());
      }
      check.equal(`totals with the query '${query}'`, asked.totals, all.totals);
      check.equal(`unresolved with the query '${query}'`, asked.unresolved, all.unresolved);
    }

    // `where` and a search scope narrow the neighbours and their totals, not the link texts.
    const narrowed = await v1.links(LAKEHOUSE, { where: { folder: 'Projects' } });
    checkLinksAnswer(context, 'a folder filter', narrowed, { limit: 20, query: false });
    check.equal('a folder filter: backlinks', pairs(narrowed.backlinks), [[PLAN, 1]]);
    check.equal('a folder filter: totals', [narrowed.totals.outgoing, narrowed.totals.backlinks, narrowed.totals.unresolved], [0, 1, 2]);
    const owned = await v1.links(LAKEHOUSE, { direction: 'in', where: { property: 'owner', op: 'eq', value: 'team-b' } });
    check.equal('a property filter: backlinks', pairs(owned.backlinks), [[PLAN, 1]]);
    if (has('scopes')) {
      const scoped = await v1.links(LAKEHOUSE, { scope: SCOPE_PROJECTS });
      check.equal('a scope: backlinks', pairs(scoped.backlinks), [[PLAN, 1]]);
      check.equal('a scope: totals', [scoped.totals.outgoing, scoped.totals.backlinks], [0, 1]);
      const none = await v1.links(LAKEHOUSE, { scope: SCOPE_PRIVATE });
      check.equal('a scope over the excluded folder', [none.outgoing, none.backlinks, none.totals.outgoing, none.totals.backlinks], [[], [], 0, 0]);
      await check.rejects('an unusable scope', () => v1.links(LAKEHOUSE, { scope: SCOPE_DONE }), 'invalid-argument', ['status', 'done']);
      await check.rejects('an unknown scope', () => v1.links(LAKEHOUSE, { scope: 'Quokka scope' }), 'invalid-argument', ['Quokka']);
    }

    // The source: excluded, missing, no note.
    await check.rejects('an excluded source', () => v1.links(SECRET), 'excluded', [SECRET, 'Secret']);
    await check.rejects('a missing note', () => v1.links('Notes/Nowhere.md'), 'not-found', ['Nowhere']);
    await check.rejects('an attachment as the source', () => v1.links(DIAGRAM), 'not-found', ['diagram']);

    // Invalid arguments never repeat what was sent.
    const invalid = (name: string, call: () => Promise<unknown>, inputs: readonly string[]): Promise<void> =>
      check.rejects(name, call, 'invalid-argument', inputs);
    await invalid('an empty path', () => v1.links(''), []);
    await invalid('an unknown direction', () => v1.links(LAKEHOUSE, { direction: 'sideways' as 'out' }), ['sideways']);
    await invalid('limit 0', () => v1.links(LAKEHOUSE, { limit: 0 }), [LAKEHOUSE]);
    await invalid('limit 101', () => v1.links(LAKEHOUSE, { limit: 101 }), [LAKEHOUSE]);
    await invalid('limit 1.5', () => v1.links(LAKEHOUSE, { limit: 1.5 }), [LAKEHOUSE]);
    await invalid('an empty query', () => v1.links(LAKEHOUSE, { query: '  ' }), [LAKEHOUSE]);
    const long = 'q'.repeat(1001);
    await invalid('a query of 1,001 characters', () => v1.links(LAKEHOUSE, { query: long }), [long.slice(0, 20)]);
    await invalid('a property that is not returnable', () => v1.links(LAKEHOUSE, { where: { property: 'status', op: 'exists' } }), ['status']);
    const stopped = new AbortController();
    stopped.abort();
    await check.rejects('an aborted signal', () => v1.links(LAKEHOUSE, { signal: stopped.signal }), 'aborted', [LAKEHOUSE]);

    // A changed answer changes nothing of the next.
    const first = await v1.links(LAKEHOUSE);
    (first.outgoing as LinkHit[]).length = 0;
    (first.totals as { outgoing: number }).outgoing = 99;
    (first.unresolved[0] as { text: string }).text = 'changed';
    check.equal('a changed answer', await v1.links(LAKEHOUSE), all);
  },
};

/** The envelope, the keys, the order of fields and plain JSON of one find-note answer; never an excluded note. */
function checkFound({ check, fixture }: Context, name: string, answer: FindNoteResponse, limit: number): void {
  check.plain(`answer of ${name}`, answer);
  check.keysOnly(`envelope of ${name}`, answer, FIND_KEYS);
  check.ok(`results of ${name}`, Array.isArray(answer.results), `results is ${show(answer.results)}`);
  check.ok(`limit of ${name}`, answer.results.length <= limit, `${answer.results.length} notes for a limit of ${limit}`);
  const seen = new Set<string>();
  for (const hit of answer.results) {
    check.keysOnly(`hit of ${name}`, hit, MATCH_KEYS);
    for (const key of ['path', 'title', 'link', 'matchedOn'] as const) {
      check.ok(`hit of ${name}`, typeof hit[key] === 'string' && hit[key] !== '', `${key} is ${show(hit[key])}`);
    }
    check.ok(`link of ${name}`, !/\.md|\[\[|\]\]|\|/i.test(hit.link), `${show(hit.link)} holds '.md', brackets or '|'`);
    check.equal(`alias of ${name}`, 'alias' in hit, hit.matchedOn === 'alias');
    if ('alias' in hit) check.ok(`alias of ${name}`, typeof hit.alias === 'string' && hit.alias !== '', `alias is ${show(hit.alias)}`);
    check.ok(`once in ${name}`, !seen.has(hit.path), `${hit.path} comes twice`);
    seen.add(hit.path);
    check.ok(`an excluded note in ${name}`, !isExcludedPath(fixture, hit.path), `returned ${hit.path}`);
  }
}

const findNote: Group = {
  name: 'find-note',
  needs: ['find-note'],
  async run(context) {
    const { v1, check, has, fixture } = context;
    if (!has('find-note')) return;
    const hitFor = (answer: FindNoteResponse, path: string): NoteMatch | undefined => answer.results.find((hit) => hit.path === path);

    // A title: the note first, found by its title.
    const lakehouse = await v1.findNote('Lakehouse');
    checkFound(context, "find 'Lakehouse'", lakehouse, 10);
    check.equal("first note of 'Lakehouse'", [lakehouse.results[0]?.path, lakehouse.results[0]?.matchedOn, lakehouse.results[0]?.title], [LAKEHOUSE, 'title', 'Lakehouse']);
    check.ok("a title hit has no alias", !('alias' in (lakehouse.results[0] ?? {})), 'a title hit names an alias');

    // An alias: found though `aliases` is not a returnable property, with the alias as written.
    const aliased = await v1.findNote(PLAN_ALIAS);
    checkFound(context, `find '${PLAN_ALIAS}'`, aliased, 10);
    const byAlias = hitFor(aliased, PLAN);
    check.equal(`the plan found by its alias`, [byAlias?.matchedOn, byAlias?.alias, byAlias?.title], ['alias', PLAN_ALIAS, 'Plan']);

    // A folder: found by its path, no alias.
    const folder = await v1.findNote('Projects');
    checkFound(context, "find 'Projects'", folder, 10);
    const byPath = hitFor(folder, PLAN);
    check.equal('the plan found by its folder', [byPath?.matchedOn, byPath !== undefined && 'alias' in byPath], ['path', false]);

    // Limits, the signal and a changed answer.
    for (const limit of [1, 2]) checkFound(context, `find 'e' with limit ${limit}`, await v1.findNote('e', { limit }), limit);
    check.equal("find 'e' with limit 1", (await v1.findNote('e', { limit: 1 })).results.length, 1);
    const first = await v1.findNote('Lakehouse');
    (first.results as NoteMatch[]).length = 0;
    check.ok('a changed answer', (await v1.findNote('Lakehouse')).results.length > 0, 'the next answer is empty');
    const changed = await v1.findNote(PLAN_ALIAS);
    (changed.results[0] as { alias?: string; path: string }).alias = 'changed';
    (changed.results[0] as { path: string }).path = 'changed.md';
    const next = await v1.findNote(PLAN_ALIAS);
    check.ok('a changed answer', next.results.every((hit) => hit.path !== 'changed.md' && hit.alias !== 'changed'), 'the next answer holds the change');

    // The excluded note is never found: by its title, its alias, its folder or its path.
    for (const query of ['Secret', SECRET_ALIAS, fixture.excludedFolder, SECRET.replace(/\.md$/, '')]) {
      const answer = await v1.findNote(query, { limit: 50 });
      checkFound(context, `find '${query}'`, answer, 50);
      check.ok(`the excluded note by '${query}'`, !JSON.stringify(answer).includes('Secret') && !JSON.stringify(answer).includes(SECRET_ALIAS), 'the excluded note is named');
    }

    // Aliases are names, not returnable properties: a search hit of the same note shows none, and a filter on them is refused.
    const searched = await v1.search('budget platform project', { level: 'note' });
    check.ok('a search hit of the aliased note', searched.results.some((hit) => hit.locator.path === PLAN), 'the plan is not found by its words');
    check.ok('a search hit shows no alias', !JSON.stringify(searched).includes(PLAN_ALIAS), 'the alias is in a search answer');

    // Refusals: nothing the caller sent comes back in a message.
    const invalid = (name: string, call: () => Promise<unknown>, inputs: readonly string[]): Promise<void> =>
      check.rejects(name, call, 'invalid-argument', inputs);
    await invalid('a filter on aliases', () => v1.search('lakehouse', { where: { property: 'aliases', op: 'exists' } }), ['aliases']);
    await invalid('an empty query', () => v1.findNote(''), []);
    await invalid('a blank query', () => v1.findNote('   '), []);
    const long = 'q'.repeat(1001);
    await invalid('a query of 1,001 characters', () => v1.findNote(long), [long.slice(0, 20)]);
    await invalid('limit 0', () => v1.findNote('Lakehouse', { limit: 0 }), ['Lakehouse']);
    await invalid('limit 51', () => v1.findNote('Lakehouse', { limit: 51 }), ['Lakehouse']);
    await invalid('limit 1.5', () => v1.findNote('Lakehouse', { limit: 1.5 }), ['Lakehouse']);
    const stopped = new AbortController();
    stopped.abort();
    await check.rejects('an aborted signal', () => v1.findNote('Lakehouse', { signal: stopped.signal }), 'aborted', ['Lakehouse']);
  },
};

const outline: Group = {
  name: 'outline',
  needs: ['read-section', 'outline'],
  async run({ v1, check, has }) {
    if (!has('read-section') || !has('outline')) return;
    const week1: Locator = { path: PIPELINE, headings: ['Week 1'] };
    const read = await v1.readSection(week1, { outline: true });
    check.plain('answer', read);
    check.keysOnly('section', read, SECTION_KEYS);
    const entries: readonly OutlineEntry[] = read.outline ?? [];
    check.equal(
      'headings of the pipeline note',
      entries.map((entry) => [entry.level, entry.heading, entry.line]),
      [[1, 'Week 1', 0], [2, 'Notes', 4], [1, 'Week 2', 8], [2, 'Notes', 12], [2, 'Notes', 16]],
    );
    check.equal('ordinals of a repeated heading', entries[4]?.locator.headingOrdinals, [1, 2]);
    check.equal('the first heading of its name has no ordinals', 'headingOrdinals' in (entries[3]?.locator ?? {}), false);

    // Every entry reads back: the same locator, not stale, starting with its heading line.
    for (const entry of entries) {
      const name = `entry '${entry.heading}' at line ${entry.line}`;
      check.keysOnly(name, entry, OUTLINE_KEYS);
      checkLocator(check, name, entry.locator);
      const back = await v1.readSection(entry.locator);
      check.equal(`locator read back of ${name}`, back.locator, entry.locator);
      check.equal(`stale of ${name}`, back.stale, false);
      const line = back.text.split('\n', 1)[0];
      check.ok(`text of ${name}`, line.startsWith('#') && line.includes(entry.heading), `starts with ${show(line)}`);
      check.ok(`no outline without the option, ${name}`, !('outline' in back), 'the read lists an outline unasked');
    }

    // Whole: the same list from the whole note, from another section and under a small maxChars.
    check.equal('outline of the whole note', (await v1.readSection({ path: PIPELINE }, { outline: true })).outline, entries);
    const second: Locator = { path: PIPELINE, headings: ['Week 2', 'Notes'], headingOrdinals: [1, 2] };
    check.equal('outline from another section', (await v1.readSection(second, { outline: true })).outline, entries);
    const cut = await v1.readSection(week1, { outline: true, maxChars: 20 });
    check.equal('truncated with maxChars 20', cut.truncated, true);
    check.equal('outline with maxChars 20', cut.outline, entries);
    check.equal('a note without headings', (await v1.readSection({ path: PLAIN }, { outline: true })).outline, []);

    // Absent unless asked.
    check.ok('no option', !('outline' in (await v1.readSection(week1))), 'an outline without the option');
    check.ok('outline false', !('outline' in (await v1.readSection(week1, { outline: false }))), 'an outline for false');

    // A changed answer changes nothing of the next.
    (entries[0] as { heading: string }).heading = 'changed';
    (read.outline as OutlineEntry[]).length = 0;
    check.equal('a changed answer', (await v1.readSection(week1, { outline: true })).outline?.[0]?.heading, 'Week 1');

    // Refusals: the excluded note, with or without a section, and a bad value.
    for (const locator of [{ path: SECRET }, { path: SECRET, headings: ['Secret'] }]) {
      await check.rejects('an excluded note with outline', () => v1.readSection(locator, { outline: true }), 'excluded', [SECRET, 'Secret', SECRET_WORD]);
    }
    await check.rejects('a missing section', () => v1.readSection({ path: PIPELINE, headings: ['Quokka'] }, { outline: true }), 'not-found', ['Quokka']);
    await check.rejects('outline as text', () => v1.readSection(week1, { outline: 'yes' as unknown as boolean }), 'invalid-argument', ['yes']);
  },
};

const events: Group = {
  name: 'events',
  needs: ['events', 'set-note'],
  async run({ v1, control, check, has, fixture }) {
    if (!has('events') || !has('set-note')) return;
    const heard: IndexChange[] = [];
    const stop = v1.onIndexChange((change) => heard.push(change));
    await control?.setNote?.(PLAIN, 'A changed note about the platform.\n');
    check.ok('a changed note', heard.some((change) => change.paths.includes(PLAIN)), `heard ${show(heard)}`);
    await control?.setNote?.(SECRET, `# Secret\n\nA changed ${SECRET_WORD}.\n`);
    const named = heard.flatMap((change) => change.paths).filter((path) => isExcludedPath(fixture, path));
    check.ok('an excluded note', named.length === 0, `named ${show(named)}`);
    for (const change of heard) {
      check.plain('a change', change);
      check.keysOnly('a change', change, ['paths']);
    }
    stop();
    const before = heard.length;
    await control?.setNote?.(PLAIN, 'Changed again.\n');
    check.equal('after unsubscribing', heard.length, before);
  },
};

const unload: Group = {
  name: 'unload',
  needs: ['unload'],
  async run({ v1, control, check, has }) {
    if (!has('unload')) return;
    let calls = 0;
    if (has('events')) {
      v1.onStatusChange(() => calls++);
      v1.onIndexChange(() => calls++);
    }
    await control?.unload?.();
    const before = calls;
    const refused = (name: string, call: () => Promise<unknown>): Promise<void> =>
      check.rejects(name, call, 'not-ready', [], 'unloaded');
    await refused('search', () => v1.search('lakehouse'));
    if (has('related')) await refused('related', () => v1.related({ path: GERMAN }));
    if (has('read-section')) await refused('readSection', () => v1.readSection({ path: GERMAN }));
    if (has('settle')) await refused('settle', () => v1.settle([GERMAN]));
    if (has('scopes')) await refused('scopes', () => v1.scopes());
    if (has('links')) await refused('links', () => v1.links(GERMAN));
    if (has('find-note')) await refused('findNote', () => v1.findNote('Lakehouse'));
    check.equal('status', v1.status().state, 'starting');
    // A change after the unload, when the backend can still make one.
    await control?.setNote?.(PLAIN, 'Changed after the unload.\n');
    check.equal('listeners', calls, before);
  },
};

const RELEVANCES: readonly Relevance[] = ['all', 'loose', 'normal', 'strict'];

const relevance: Group = {
  name: 'relevance',
  needs: ['relevance'],
  async run(context) {
    const { v1, check, has } = context;
    if (!has('relevance')) return;
    check.equal(`supports 'relevance'`, v1.supports('relevance'), true);
    const query = 'platform pipeline';
    const loud = 'loud' as Relevance;
    await check.rejects('an unknown level in search', () => v1.search(query, { relevance: loud }), 'invalid-argument', [query, 'loud']);
    if (has('related')) {
      await check.rejects('an unknown level in related', () => v1.related({ text: query }, { relevance: loud }), 'invalid-argument', [query, 'loud']);
    }
    let before = Number.POSITIVE_INFINITY;
    for (const level of RELEVANCES) {
      const name = `search at '${level}'`;
      const response = await v1.search(query, { relevance: level, limit: 100 });
      checkResponse(context, name, response, 'section', 100);
      if (level === 'all') {
        check.ok(name, response.results.every((hit) => !('match' in hit)), 'a hit has `match` without a cutoff');
        check.ok(name, !('cut' in response), 'the answer has `cut` without a cutoff');
      } else {
        for (const hit of response.results) check.ok(name, typeof hit.match === 'string' && hit.match !== '', `match is ${show(hit.match)}`);
        const { cut } = response;
        check.ok(name, Number.isInteger(cut) && (cut as number) >= 0, `cut is ${show(cut)}`);
      }
      check.ok(`counts at '${level}'`, response.results.length <= before, `${response.results.length} hits after ${before} at a looser level`);
      before = response.results.length;
      // A query no note holds answers at every level.
      checkResponse(context, `${name} of a query no note holds`, await v1.search('qqqqqqqq', { relevance: level }), 'section', 10);
    }
  },
};

const GROUPS: readonly Group[] = [surface, status, searchShape, links, roundTrip, related, filters, errors, privacy, settle, scopes, linkGraph, findNote, outline, relevance, events, unload];

function contextFor(
  group: string,
  backend: ConformanceBackend,
  fixture: ConformanceFixture,
  unsupported: readonly ConformanceGap[],
): Context {
  const { v1, control } = backend;
  const check = checksFor(group);
  const missing: Record<ConformanceGap, () => string | null> = {
    'set-note': () => (control?.setNote ? null : 'control.setNote'),
    unload: () => (control?.unload ? null : 'control.unload'),
    events: () => (v1.supports('events') ? null : "supports('events')"),
    related: () => (v1.supports('related') ? null : "supports('related')"),
    'read-section': () => (v1.supports('read-section') ? null : "supports('read-section')"),
    settle: () => (v1.supports('settle') ? null : "supports('settle')"),
    scopes: () => (v1.supports('scopes') ? null : "supports('scopes')"),
    links: () => (v1.supports('links') ? null : "supports('links')"),
    'find-note': () => (v1.supports('find-note') ? null : "supports('find-note')"),
    outline: () => (v1.supports('outline') ? null : "supports('outline')"),
    relevance: () => (v1.supports('relevance') ? null : "supports('relevance')"),
  };
  return {
    v1,
    control,
    fixture,
    check,
    has(gap) {
      if (unsupported.includes(gap)) return false;
      const lacking = missing[gap]();
      if (lacking !== null) check.fail('needs', `${lacking} is missing; list '${gap}' in unsupported`);
      return true;
    },
  };
}

/**
 * Checks a backend of `api.v1` against the contract, on its own vault. Registers one test per group
 * of cases at once, each with a new backend.
 *
 * @param name - the backend's name, which starts each test's name.
 * @param createBackend - a backend over the fixture's notes, with its excluded notes excluded.
 * @param options - see `ConformanceOptions`.
 */
export function runConformance(
  name: string,
  createBackend: (fixture: ConformanceFixture) => ConformanceBackend | Promise<ConformanceBackend>,
  options: ConformanceOptions,
): void {
  const unsupported = options.unsupported ?? [];
  for (const group of GROUPS) {
    const title = `${name}: ${group.name}`;
    const gap = group.needs.find((need) => unsupported.includes(need));
    if (gap !== undefined) {
      const reason = `'${gap}' is listed in unsupported`;
      if (options.skip) options.skip(title, reason);
      else options.test(`skipped: ${title} (${reason})`, async () => {});
      continue;
    }
    options.test(title, async () => {
      const fixture = conformanceFixture();
      const backend = await createBackend(fixture);
      try {
        await group.run(contextFor(group.name, backend, fixture, unsupported));
      } finally {
        await backend.dispose?.();
      }
    });
  }
}
