# Latent

**Semantic search for your notes, with a stable API other plugins can build on.**

Latent keeps a semantic index of your Obsidian vault on your device and offers it to other plugins through a versioned API, to AI agents through an MCP endpoint (desktop), and to you through a simple search view. Status: planning; nothing to install yet.

Planned for v1:

- Hybrid search (meaning plus keywords) over note sections, with filters for folders, tags and properties
- Related notes, and a note's links and backlinks ranked by relevance
- A stable API for other plugins (`api.v1`, npm types package `obsidian-latent`)
- An MCP endpoint with a bearer token, off by default (desktop)
- Fine-grained rules for what gets indexed: excluded content never leaves Latent
- Desktop and mobile; the embedding model runs on your device

## License

[MIT](LICENSE)
