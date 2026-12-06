// The "Index scope" group of the settings tab (index-scope design D7): "Use Obsidian's excluded
// files" (and a line when Obsidian's list cannot be read), the two rule boxes, the count and the
// two property fields. No button. The rule boxes and the property fields save when they are left
// (the input's `change` event), never while typing, so no half-typed rule reaches the stored data
// or the log. The count is made when the row renders, and again on a scope event while the tab is shown.

import type { Setting, SettingGroupItem } from 'obsidian';
import {
  formatRuleLines,
  issuesOfStored,
  parseRuleLines,
  ruleIssueMessage,
  type RuleLineIssue,
  type StoredRuleLine,
} from '../../core/index-scope/rules';
import type { ScopeCount } from '../../core/index-scope/scope';
import { indexScopeTabGroup, parsePropertyNames } from '../../core/index-scope/settings';
import type { SettingsContext, SettingsGroup, TabView } from './context';

const numbers = new Intl.NumberFormat();

/** "312 of 1,204 notes in scope", and how many are not decided yet while Obsidian reads metadata. */
export function countText(count: ScopeCount): string {
  const text = `${numbers.format(count.inScope)} of ${numbers.format(count.total)} notes in scope`;
  return count.pending > 0 ? `${text}; ${numbers.format(count.pending)} not decided yet (Obsidian is still reading them)` : text;
}

/** The text under a rule box: one "Line N: reason" per invalid line. */
export function issuesText(issues: readonly RuleLineIssue[]): string {
  return issues.map((issue) => `Line ${issue.line}: ${ruleIssueMessage(issue.reason)}`).join('\n');
}

const RULE_ROWS = [
  {
    list: 'include',
    name: 'Include rules',
    desc: 'One rule per line: folder: Private, glob: **/*.secret.md, tag: #secret, property: share-with-ai = true. An empty list includes every note.',
  },
  {
    list: 'exclude',
    name: 'Exclude rules',
    desc: 'Notes that match any line are never indexed, even when an include rule matches. One rule per line: folder: Private, glob: **/*.secret.md, tag: #secret, property: share-with-ai = true.',
  },
] as const;

const PROPERTY_ROWS = [
  {
    list: 'indexed',
    name: 'Indexed properties',
    desc: 'Properties embedded with each section, for example status, project. Empty: none.',
  },
  {
    list: 'returnable',
    name: 'Returnable properties',
    desc: 'Properties that may be returned with results to other plugins and AI tools. Empty: none.',
  },
] as const;

/** The count row of the group instance that is rendered, so a scope event can update its text. */
const rendered: { count: Setting | null } = { count: null };

function saveFailed(context: SettingsContext, error: unknown): void {
  context.notice(`Latent: could not save the settings: ${error instanceof Error ? error.message : String(error)}`);
}

function ruleRow(context: SettingsContext, row: (typeof RULE_ROWS)[number]): SettingGroupItem {
  return {
    name: row.name,
    desc: row.desc,
    aliases: ['folder', 'glob', 'tag', 'property', 'rules', 'scope', 'exclude', 'include'],
    render: (setting) => {
      const line = setting.descEl.createDiv({ cls: 'latent-rule-issues' });
      const stored = (): readonly StoredRuleLine[] =>
        row.list === 'include' ? context.indexScope.get().includeRules : context.indexScope.get().excludeRules;
      line.setText(issuesText(issuesOfStored(stored())));
      setting.addTextArea((text) => {
        text.inputEl.classList.add('latent-rule-box');
        text.inputEl.rows = 4;
        text.setValue(formatRuleLines(stored()));
        text.inputEl.addEventListener('change', () => {
          const parsed = parseRuleLines(text.inputEl.value);
          line.setText(issuesText(parsed.issues));
          if (JSON.stringify(parsed.lines) === JSON.stringify(stored())) return;
          context.indexScope.setRules(row.list, parsed.lines).catch((error: unknown) => saveFailed(context, error));
        });
      });
    },
  };
}

function propertyRow(context: SettingsContext, row: (typeof PROPERTY_ROWS)[number]): SettingGroupItem {
  return {
    name: row.name,
    desc: row.desc,
    aliases: ['properties', 'frontmatter', 'metadata'],
    render: (setting) => {
      const stored = (): string[] =>
        row.list === 'indexed' ? context.indexScope.get().indexedProperties : context.indexScope.get().returnableProperties;
      setting.addText((text) => {
        text.setPlaceholder('status, project').setValue(stored().join(', '));
        text.inputEl.addEventListener('change', () => {
          const names = parsePropertyNames(text.inputEl.value);
          text.setValue(names.join(', '));
          if (JSON.stringify(names) === JSON.stringify(stored())) return;
          context.indexScope.setProperties(row.list, names).catch((error: unknown) => saveFailed(context, error));
        });
      });
    },
  };
}

function updateCount(context: SettingsContext): void {
  rendered.count?.setDesc(countText(context.indexScope.count()));
}

export const indexScopeGroup: SettingsGroup = {
  info: indexScopeTabGroup,

  definitions: (context: SettingsContext, view?: TabView): SettingGroupItem[] => [
    {
      name: "Use Obsidian's excluded files",
      desc: "Notes in Obsidian's Settings → Files and links → Excluded files are not indexed.",
      aliases: ['excluded', 'ignore', 'exclude'],
      control: { type: 'toggle', key: 'useObsidianExcludedFiles' },
    },
    {
      name: 'This version of Obsidian does not let Latent read its excluded files, so no note is in scope. Turn this off to use only the rules below.',
      visible: () => context.indexScope.get().useObsidianExcludedFiles && !context.indexScope.obsidianExcludedFilesAvailable(),
    },
    ...RULE_ROWS.map((row) => ruleRow(context, row)),
    {
      name: 'Notes in scope',
      render: (setting) => {
        rendered.count = setting;
        setting.setDesc(countText(context.indexScope.count()));
        view?.shown();
      },
    },
    ...PROPERTY_ROWS.map((row) => propertyRow(context, row)),
  ],

  onShow: (context: SettingsContext, refresh: () => void): (() => void) =>
    context.indexScope.subscribe(() => {
      updateCount(context);
      refresh();
    }),
};
