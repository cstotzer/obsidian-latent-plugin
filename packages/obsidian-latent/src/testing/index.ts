// The public surface of `obsidian-latent/testing`: tools for the tests of a caller's plugin. Every
// name here shows in etc/obsidian-latent-testing.api.md. Nothing of the main entry imports this
// folder, so a caller's plugin never bundles it. The contract's types are re-exported so a test
// imports from one entry.

export { createFakeLatent, type FakeControl, type FakeLatent, type FakeLatentOptions, type FakeNote } from './fake';
export type { LatentErrorCode, NotReadyReason } from '../errors';
export type {
  Feature,
  Filter,
  Hit,
  IndexChange,
  IndexState,
  IndexStatus,
  LatentApi,
  LatentV1,
  Locator,
  PropertyOperator,
  ReadSectionOptions,
  RelatedOptions,
  RelatedTarget,
  SearchLevel,
  SearchMode,
  SearchOptions,
  SearchResponse,
  SectionText,
  Unsubscribe,
} from '../v1';
