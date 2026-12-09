// The conformance fixture's links (Obsidian's `resolvedLinks` and `unresolvedLinks` shapes) as the
// fake takes them: per source note, `out` and `unresolved`.
function fakeLinksOf(fixture) {
  const links = {};
  for (const [source, targets] of Object.entries(fixture.links.resolved)) links[source] = { out: { ...targets } };
  for (const [source, texts] of Object.entries(fixture.links.unresolved)) links[source] = { ...links[source], unresolved: { ...texts } };
  return links;
}

module.exports = { fakeLinksOf };
