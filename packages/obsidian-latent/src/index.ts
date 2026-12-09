// The public surface of `obsidian-latent`: the types of `api.v1` and the helpers to reach it. Every
// name here is part of the contract and shows in etc/obsidian-latent.api.md.

export { getAPI, whenReady, LATENT_API_READY_EVENT, type AppLike } from './access';
export { isLatentError, type LatentError, type LatentErrorCode, type NotReadyReason } from './errors';
export type {
  Feature,
  Filter,
  FindNoteOptions,
  FindNoteResponse,
  Hit,
  IndexChange,
  IndexState,
  IndexStatus,
  LatentApi,
  LatentV1,
  LinkDirection,
  LinkHit,
  LinksOptions,
  LinksResponse,
  Locator,
  MatchedOn,
  NoteMatch,
  OutlineEntry,
  PropertyOperator,
  ReadSectionOptions,
  RelatedOptions,
  RelatedTarget,
  SearchLevel,
  SearchMode,
  SearchOptions,
  SearchResponse,
  SearchScope,
  SectionText,
  SettleOptions,
  SettleResult,
  UnresolvedLink,
  Unsubscribe,
} from './v1';
