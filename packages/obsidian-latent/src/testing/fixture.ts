// The conformance suite's vault (api-conformance design D3): six notes in English and German, in the
// source so that nothing is read from disk and every line ends with LF. One note is excluded, and it
// alone holds the word `zebrafinch`. Two notes have an alias in their frontmatter (`Q3 roadmap` on the plan,
// `Passwords` on the excluded note); `aliases` is not a returnable property, and a name lookup finds the plan by it. Three search scopes are defined: one over a folder, one over the
// excluded folder and one that cannot be used.

import type { Filter } from '../v1';

/** The vault the suite runs a backend over. */
export interface ConformanceFixture {
  /** The notes by vault path, as Markdown. */
  readonly notes: Readonly<Record<string, string>>;
  /** The note paths a backend must treat as excluded. */
  readonly excluded: readonly string[];
  /** The folder every excluded note lies in. */
  readonly excludedFolder: string;
  /** The properties a filter may name. */
  readonly returnableProperties: readonly string[];
  /**
   * The search scopes a backend must offer, in this order: `Projects` and `Private notes` are usable (the
   * second lies over the excluded folder, so it never returns a note), `Done` is not (`status` is not returnable).
   */
  readonly scopes: readonly { readonly name: string; readonly where: Filter }[];
  /**
   * The links between the notes, in the shape of Obsidian's metadata cache: `resolved` maps a source note to the
   * files it links with how often (a file may be an attachment or an excluded note; a note may link itself), and
   * `unresolved` maps it to the link texts that resolve to no file. A backend must answer `links` from these.
   */
  readonly links: {
    readonly resolved: Readonly<Record<string, Readonly<Record<string, number>>>>;
    readonly unresolved: Readonly<Record<string, Readonly<Record<string, number>>>>;
  };
}

export const LAKEHOUSE = 'Notes/Lakehouse.md';
export const PIPELINE = 'Notes/Pipeline.md';
export const PLAIN = 'Notes/Plain.md';
export const GERMAN = 'Latent DE/Datenqualität.md';
export const PLAN = 'Projects/Plan.md';
export const SECRET = 'Private/Secret.md';
/** A file the links point to that is no note. */
export const DIAGRAM = 'Notes/diagram.png';

/** The names of the fixture's search scopes. */
export const SCOPE_PROJECTS = 'Projects';
export const SCOPE_PRIVATE = 'Private notes';
export const SCOPE_DONE = 'Done';

/** The plan's alias, which `findNote` matches whatever the returnable properties are. */
export const PLAN_ALIAS = 'Q3 roadmap';
/** The excluded note's alias, which no call may return. */
export const SECRET_ALIAS = 'Passwords';

/** Only the excluded note holds it. */
export const SECRET_WORD = 'zebrafinch';

const text = (...lines: string[]): string => `${lines.join('\n')}\n`;

const NOTES: Readonly<Record<string, string>> = {
  [LAKEHOUSE]: text(
    '---',
    'owner: team-a',
    'tags: [data]',
    '---',
    '',
    'A lakehouse keeps open files and warehouse tables in one platform.',
    '',
    '# Lakehouse',
    '',
    'The lakehouse platform joins both worlds.',
    '',
    '## Advantages',
    '',
    'Lakehouse advantages are one copy of the data and cheap storage.',
    '',
    '## Operations',
    '',
    'Operations of the lakehouse need compaction.',
  ),
  [PIPELINE]: text(
    '# Week 1',
    '',
    'Planning the pipeline.',
    '',
    '## Notes',
    '',
    'Pipeline notes of the first week.',
    '',
    '# Week 2',
    '',
    'Building the pipeline.',
    '',
    '## Notes',
    '',
    'Pipeline notes from the morning.',
    '',
    '## Notes',
    '',
    'Pipeline notes from the evening.',
  ),
  [PLAIN]: text('A plain note about the warehouse platform, without any heading.'),
  [GERMAN]: text(
    '# Datenqualität',
    '',
    'Gute Datenqualität braucht Regeln. #qualität',
    '',
    '## Prüfungen',
    '',
    'Prüfungen finden Fehler früh, bevor Berichte falsch werden.',
  ),
  [PLAN]: text('---', 'owner: team-b', 'status: done', 'aliases: [Q3 roadmap]', '---', '', '## Budget', '', 'The budget of the platform project.'),
  [SECRET]: text('---', 'aliases: [Passwords]', '---', '', '# Secret', '', `The ${SECRET_WORD} password is kept here.`),
};

const LINKS = {
  resolved: {
    [LAKEHOUSE]: { [PIPELINE]: 2, [PLAIN]: 1, [SECRET]: 1, [DIAGRAM]: 1, [LAKEHOUSE]: 1 },
    [PIPELINE]: { [LAKEHOUSE]: 1 },
    [PLAN]: { [LAKEHOUSE]: 1, [PIPELINE]: 1 },
    [GERMAN]: { [LAKEHOUSE]: 1 },
    [SECRET]: { [LAKEHOUSE]: 1, [PLAN]: 1 },
  },
  unresolved: { [LAKEHOUSE]: { 'Missing page': 2, 'Other gap': 1 } },
};

/** A new copy for every backend, so that one cannot change what the next gets. */
export function conformanceFixture(): ConformanceFixture {
  return {
    notes: { ...NOTES },
    excluded: [SECRET],
    excludedFolder: 'Private',
    returnableProperties: ['owner'],
    scopes: [
      { name: SCOPE_PROJECTS, where: { folder: 'Projects' } },
      { name: SCOPE_PRIVATE, where: { folder: 'Private' } },
      { name: SCOPE_DONE, where: { property: 'status', op: 'eq', value: 'done' } },
    ],
    links: structuredClone(LINKS),
  };
}
