// LinkText port (public-api design D4): the link text of a note or one of its sections, ready to be
// written as `[[link]]`. Synchronous, from what Obsidian holds in memory. The adapter is
// src/adapters/obsidian/link-text.ts.

export interface LinkText {
  /** `headings` is the section's heading path; none or empty links to the note. */
  linkText(path: string, headings?: readonly string[]): string;
}
