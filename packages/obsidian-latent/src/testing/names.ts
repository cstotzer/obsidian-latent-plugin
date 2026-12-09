// The fake's name matcher (find-note design Q1): a simple stand-in for Obsidian's quick switcher
// matcher, in the testing entry because it may import nothing of Obsidian. Case and accents are
// folded and the query's spaces are ignored; a name matches when the query's letters appear in it in
// order. Scores come in bands, so an exact name always wins: exact 4, prefix 3, substring 2, letters
// in order 1, minus a small penalty for the gaps between the letters. Its order beyond these bands
// differs from Obsidian's, which the contract allows.

const COMBINING = /\p{M}/gu;

const fold = (text: string): string => text.toLowerCase().normalize('NFD').replace(COMBINING, '').replace(/ß/g, 'ss');
const squash = (text: string): string => fold(text).replace(/\s+/g, ' ').trim();

/** A prepared query: `score(name)` is a number (higher is better) or null for no match. */
export function prepareName(query: string): (name: string) => number | null {
  const wanted = squash(query);
  const letters = [...wanted.replace(/\s+/g, '')];
  return (name) => {
    const held = squash(name);
    if (held === wanted) return 4;
    if (held.startsWith(wanted)) return 3;
    if (held.includes(wanted)) return 2;
    let at = -1;
    let first = -1;
    for (const letter of letters) {
      at = held.indexOf(letter, at + 1);
      if (at < 0) return null;
      if (first < 0) first = at;
    }
    const gaps = at - first + 1 - letters.length;
    return 1 - gaps / (held.length + 1);
  };
}
