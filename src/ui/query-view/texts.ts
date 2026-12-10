// Every text of the search panel and the error texts by code (query-view design Q3, Q5 to Q7).
// Nothing here holds a query, a filter value, a path or a title.

import type { IndexStatus, LatentErrorCode, PropertyOperator } from '../../api/contract';

export const VIEW_TYPE = 'latent-search';
export const VIEW_NAME = 'Latent search';
export const VIEW_ICON = 'scan-search';

export const PLACEHOLDER = 'Search notes by meaning and keywords';
export const NAMES_HEADING = 'Notes named like this';
export const NO_MATCH = 'No matching notes.';
export const NO_CLOSE_MATCH = 'No notes match closely enough.';
export const SHOW_WEAKER = 'Show weaker matches';
export const SEARCHING = 'Searching…';
export const NO_SCOPE = 'No scope';
export const ADD_FILTER = '+ Filter';

export const KEYWORD_ONLY = 'Keyword search only.';
export const PARTIAL = 'Partial: some notes are not indexed yet.';

const FAILED = 'Search failed. The log has the details.';
export const STARTING = 'The index is starting. Try again in a moment.';

export const PROPERTY_REFUSED = 'Not one of the returnable properties, or true/false compared with <, ≤, > or ≥.';
export const SCOPE_REFUSED = "This scope cannot be used. Check it in Latent's settings.";
export const FILTER_REFUSED = 'This filter cannot be used.';
export const TOGETHER_REFUSED = 'These filters cannot be used together.';

export const OPERATOR_LABELS: Record<PropertyOperator, string> = {
  exists: 'exists',
  eq: '=',
  ne: '≠',
  contains: 'contains',
  lt: '<',
  lte: '≤',
  gt: '>',
  gte: '≥',
};

/** The text shown in place of hits for a failed search; '' for a stopped call, which says nothing. */
export function errorText(code: LatentErrorCode): string {
  if (code === 'aborted') return '';
  if (code === 'not-ready') return STARTING;
  return FAILED;
}

/** The status line (design Q6); an unknown state counts as starting. */
export function statusText(status: IndexStatus | null): string {
  if (status === null) return 'Starting…';
  let text: string;
  switch (status.state) {
    case 'indexing':
      text = status.progress ? `Indexing: ${status.progress.done} of ${status.progress.total} notes` : 'Indexing…';
      break;
    case 'ready':
      text = `Ready: ${status.counts.notes} notes, ${status.counts.sections} sections`;
      break;
    case 'error':
      text = 'Index error. The log has the details.';
      break;
    default:
      return 'Starting…';
  }
  if (status.semantic) return text;
  return `${text.endsWith('.') || text.endsWith('…') ? text : `${text}.`} ${KEYWORD_ONLY}`;
}
