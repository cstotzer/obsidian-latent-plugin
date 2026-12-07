// The content hash of a section or part (section-index design D5): SHA-256 of the whole embedded
// text, so a change of title, aliases, tags, allowed properties or heading path changes it.

import type { Sha256Factory } from '../ports/sha256';

export function textHash(text: string, factory: Sha256Factory): string {
  const hash = factory.create();
  hash.update(new TextEncoder().encode(text));
  return hash.hex();
}
