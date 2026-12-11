# obsidian-latent

Types and helpers for the API of the [Latent](https://github.com/cstotzer/obsidian-latent-plugin) Obsidian plugin (`api.v1`): reach Latent from another plugin, and test your plugin against a fake of it. The package has no dependency and imports neither Obsidian nor a Node module, so it runs wherever your plugin runs, on desktop and mobile.

It is not published to npm yet. Install it from the packed file you were given (or make one with `npm run api:pack` in a checkout of Latent), for example one you committed under `vendor/`:

```bash
npm install ./vendor/obsidian-latent-<version>.tgz
```

The file name carries the version, which is the version of the Latent plugin it was made from.

## Entries

```ts
import { getAPI, whenReady, isLatentError } from 'obsidian-latent'; // the contract and the helpers to reach it
import { createFakeLatent, runConformance } from 'obsidian-latent/testing'; // a fake of api.v1 and the conformance suite, for tests
```

A plugin that imports only `obsidian-latent` bundles none of the testing code.

## Requirements

- The package is ES modules only. A bundler (esbuild, for example) reads it as it is. To `require()` it from CommonJS code, such as a test, use Node 20.19 or newer.
- The declarations use `AbortSignal`, so the TypeScript program needs the DOM library (TypeScript's default) or Node's types, as any Obsidian plugin has.
- Resolvers that ignore `exports` (TypeScript's `node10` resolution) get the main entry only, not `obsidian-latent/testing`.

The calls, the options and what each result holds are described in [docs/api.md](https://github.com/cstotzer/obsidian-latent-plugin/blob/main/docs/api.md).
