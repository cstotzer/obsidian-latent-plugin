// What the panel in src/ui/query-view/ may know of the public API: the contract's types and
// `isLatentError`, re-exported so the panel never imports the types package itself (only src/api/ may,
// ADR 0001's amendment) and never a core service (ADR 0010, decision 7). No logic belongs here.

export type {
  Filter,
  Hit,
  IndexStatus,
  LatentErrorCode,
  LatentV1,
  Match,
  NoteMatch,
  PropertyOperator,
  Relevance,
  SearchResponse,
  SearchScope,
  Unsubscribe,
} from '../../packages/obsidian-latent/src';
export { isLatentError } from '../../packages/obsidian-latent/src';
