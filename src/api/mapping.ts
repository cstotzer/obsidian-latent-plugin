// Core answers to the contract (public-api design D3, D4): field by field into new plain objects, so
// a field added in core never reaches a caller unless it is mapped here, and a caller who changes a
// result changes nothing of Latent's. Absent keys are left out. The link is added here, from the port.

import type { FindNoteResponse, Hit, LinkHit, LinksResponse, Locator, NoteMatch, OutlineEntry, SearchResponse, SectionText } from '../../packages/obsidian-latent/src';
import type { LinkText } from '../core/ports/link-text';
import type { FindNoteResponse as CoreFindNoteResponse, NoteMatch as CoreNoteMatch } from '../core/retrieval/find-note';
import type { LinkHit as CoreLinkHit, LinksResponse as CoreLinksResponse } from '../core/retrieval/links';
import type { OutlineEntry as CoreOutlineEntry, SectionText as CoreSectionText } from '../core/retrieval/read-section';
import type { Locator as CoreLocator, SearchHit, SearchResponse as CoreSearchResponse } from '../core/retrieval/search';

function mapLocator({ path, headings, headingOrdinals, lines }: CoreLocator): Locator {
  return {
    path,
    ...(headings ? { headings: [...headings] } : {}),
    ...(headingOrdinals ? { headingOrdinals: [...headingOrdinals] } : {}),
    ...(lines ? { lines: [lines[0], lines[1]] as const } : {}),
  };
}

const linkFor = ({ path, headings }: CoreLocator, links: LinkText): string => links.linkText(path, headings);

function mapHit({ locator, title, snippet, score, band }: SearchHit, links: LinkText): Hit {
  return { locator: mapLocator(locator), title, link: linkFor(locator, links), snippet, score, ...(band ? { match: band } : {}) };
}

export function mapResponse({ results, partial, mode, cut }: CoreSearchResponse, links: LinkText): SearchResponse {
  return { results: results.map((hit) => mapHit(hit, links)), partial, mode, ...(cut === undefined ? {} : { cut }) };
}

function mapOutlineEntry({ level, heading, line, locator }: CoreOutlineEntry): OutlineEntry {
  return { level, heading, line, locator: mapLocator(locator) };
}

export function mapSection({ locator, text, stale, truncated, outline }: CoreSectionText, links: LinkText): SectionText {
  return {
    locator: mapLocator(locator),
    link: linkFor(locator, links),
    text,
    stale,
    ...(truncated ? { truncated } : {}),
    ...(outline ? { outline: outline.map(mapOutlineEntry) } : {}),
  };
}

function mapNoteMatch({ path, title, matchedOn, alias }: CoreNoteMatch, links: LinkText): NoteMatch {
  return { path, title, link: links.linkText(path), matchedOn, ...(matchedOn === 'alias' && alias !== undefined ? { alias } : {}) };
}

/** A find-note answer field by field; `alias` only on an alias hit. */
export function mapFindNote({ results }: CoreFindNoteResponse, links: LinkText): FindNoteResponse {
  return { results: results.map((hit) => mapNoteMatch(hit, links)) };
}

function mapLinkHit({ path, title, mentions, degree, hub, score }: CoreLinkHit, links: LinkText): LinkHit {
  return { path, title, link: links.linkText(path), mentions, degree, hub, ...(score === undefined ? {} : { score }) };
}

/** A links answer field by field: no field core adds later reaches a caller unless it is named here. */
export function mapLinks({ outgoing, backlinks, totals, unresolved, partial, mode }: CoreLinksResponse, links: LinkText): LinksResponse {
  return {
    outgoing: outgoing.map((hit) => mapLinkHit(hit, links)),
    backlinks: backlinks.map((hit) => mapLinkHit(hit, links)),
    totals: { outgoing: totals.outgoing, backlinks: totals.backlinks, unresolved: totals.unresolved },
    unresolved: unresolved.map(({ text, mentions }) => ({ text, mentions })),
    partial,
    ...(mode ? { mode } : {}),
  };
}
