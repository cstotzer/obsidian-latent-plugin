# Architecture fixtures

Files that mirror `src/` and `packages/obsidian-latent/` for `tests/architecture-rules.test.cjs`. The test lints them with the repo's `eslint.config.mjs` and checks that every forbidden line is reported and nothing else is. Each file's lines are listed in the test; change both together. They are not compiled and not part of the plugin (`eslint.config.mjs` ignores `tests/fixtures/`).
