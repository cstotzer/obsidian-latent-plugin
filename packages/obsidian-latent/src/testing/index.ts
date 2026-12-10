// The public surface of `obsidian-latent/testing`: tools for the tests of a caller's plugin. Every
// name here shows in etc/obsidian-latent-testing.api.md. Nothing of the main entry imports this
// folder, so a caller's plugin never bundles it. The contract's types are re-exported so a test
// imports from one entry.

export {
  createFakeLatent,
  type FakeControl,
  type FakeLatent,
  type FakeLatentOptions,
  type FakeLinks,
  type FakeNote,
  type FakeScope,
} from './fake';
export {
  runConformance,
  type ConformanceBackend,
  type ConformanceControl,
  type ConformanceGap,
  type ConformanceOptions,
} from './conformance';
export type { ConformanceFixture } from './fixture';
export type { LatentErrorCode, NotReadyReason } from '../errors';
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
  Match,
  MatchedOn,
  NoteMatch,
  OutlineEntry,
  PropertyOperator,
  ReadSectionOptions,
  RelatedOptions,
  RelatedTarget,
  Relevance,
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
} from '../v1';
