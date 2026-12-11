// Builds and packs the API package `obsidian-latent` (api-package design Q1, Q3, Q5):
//
//   node packages/obsidian-latent/build.mjs     (or `npm run api:pack` from the repo root)
//
// builds dist/ (declarations by tsc, a rolled-up .d.ts per entry by api-extractor, one JavaScript
// file per entry by esbuild), copies the repo's LICENSE into the package folder and packs
// obsidian-latent-<version>.tgz into packages/obsidian-latent/packed/. The tests import
// buildPackage() and packPackage() (tests/api-package.test.cjs). Node APIs only, no shell syntax:
// it runs on Windows, macOS and Linux. Prints to the console like build.js; the package has no logger.

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(PACKAGE_DIR, '../..');
const require = createRequire(import.meta.url);

const ENTRIES = [
  { name: 'main entry', source: 'src/index.ts', output: 'dist/index.js', config: 'api-extractor.json' },
  { name: 'testing entry', source: 'src/testing/index.ts', output: 'dist/testing/index.js', config: 'api-extractor.testing.json' },
];

/** Builds dist/ and copies LICENSE. Throws on a type error, an API report that differs or a build error. */
export async function buildPackage() {
  const { Extractor, ExtractorConfig } = require('@microsoft/api-extractor');
  const { build } = require('esbuild');

  rmSync(join(PACKAGE_DIR, 'dist'), { recursive: true, force: true });

  console.log('api-package: tsc (declarations)');
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', join(PACKAGE_DIR, 'tsconfig.api.json')], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  for (const entry of ENTRIES) {
    console.log(`api-package: api-extractor (${entry.name})`);
    const config = ExtractorConfig.loadFileAndPrepare(join(PACKAGE_DIR, entry.config));
    // Not a local build: a report that differs fails, so a pack never carries an unreported API change.
    const result = Extractor.invoke(config, { localBuild: false, showVerboseMessages: false });
    if (!result.succeeded) {
      throw new Error(
        `api-extractor failed for the ${entry.name}: ${result.errorCount} errors, ${result.warningCount} warnings` +
          (result.apiReportChanged ? '; the API report differs (run npm run api:report and read the diff)' : ''),
      );
    }
  }

  for (const entry of ENTRIES) {
    console.log(`api-package: esbuild (${entry.name})`);
    await build({
      absWorkingDir: PACKAGE_DIR,
      entryPoints: [join(PACKAGE_DIR, entry.source)],
      outfile: join(PACKAGE_DIR, entry.output),
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      target: 'es2020',
      minify: false,
      sourcemap: false,
      logLevel: 'warning',
    });
  }

  copyFileSync(join(ROOT, 'LICENSE'), join(PACKAGE_DIR, 'LICENSE'));
}

/** Packs the built package into `destination` and returns the path of the .tgz. */
export function packPackage({ destination }) {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('npm_execpath is not set: run this through npm (npm run api:pack or npm test)');
  mkdirSync(destination, { recursive: true });
  execFileSync(process.execPath, [npm, 'pack', '-w', 'obsidian-latent', '--pack-destination', destination], {
    cwd: ROOT,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const { version } = JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8'));
  const file = join(destination, `obsidian-latent-${version}.tgz`);
  if (!existsSync(file)) throw new Error(`npm pack did not write ${file}`);
  return file;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildPackage();
  const file = packPackage({ destination: join(PACKAGE_DIR, 'packed') });
  console.log(`api-package: ${file}`);
}
