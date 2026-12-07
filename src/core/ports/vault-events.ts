// VaultEvents port (index-sync design D1, D3): what happens to the vault's Markdown notes. Events
// carry paths only, never content. The adapter is src/adapters/obsidian/vault-events.ts.

export type VaultEvent =
  /** Created, edited, or Obsidian finished its metadata. */
  | { readonly kind: 'changed'; readonly path: string }
  | { readonly kind: 'deleted'; readonly path: string }
  | { readonly kind: 'renamed'; readonly path: string; readonly oldPath: string };

export interface VaultEvents {
  /** Calls `listener` for every event from now on; the result stops listening. */
  subscribe(listener: (event: VaultEvent) => void): () => void;
}
