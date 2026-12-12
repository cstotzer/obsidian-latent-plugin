#!/usr/bin/env node
// Version checks for CI and the release workflow. No dependencies: runs before `npm ci`.
//
//   node .github/scripts/check-versions.mjs [--root <dir>]
//     The repo's versions agree: package.json and manifest.json carry the same version,
//     it is a stable version (main never carries a pre-release: BRAT pre-releases put
//     their version only into the built manifest), and versions.json maps it to
//     manifest.json's minAppVersion. The API package follows the plugin's version:
//     packages/obsidian-latent/package.json, and its workspace entry in package-lock.json
//     when there is one, carry the same version as manifest.json (ADR 0014). Before the scaffold exists (no manifest.json and
//     no package.json) there is nothing to check and it passes.
//
//   node .github/scripts/check-versions.mjs --release <version> [--root <dir>]
//     <version> may be released from this commit: a stable version must equal
//     manifest.json's version; a pre-release (1.2.0-beta.1) must be newer than it.
//
// Exit code 0 when the checks pass, 1 otherwise; errors go to stderr as GitHub
// annotations.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function parseVersion(text) {
  const m = VERSION.exec(text ?? '');
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ?? null };
}

// Compares major.minor.patch only.
function compareCore(a, b) {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

function readJson(root, name, errors) {
  const path = join(root, name);
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    errors.push(`${name} is not valid JSON: ${e.message}`);
    return null;
  }
}

/** Returns a list of error messages; empty when the repo's versions agree. */
export function checkRepo(root) {
  const errors = [];
  const pkg = readJson(root, 'package.json', errors);
  const manifest = readJson(root, 'manifest.json', errors);
  if (pkg === undefined && manifest === undefined) return errors; // before the scaffold
  if (pkg === undefined) return [...errors, 'package.json is missing (manifest.json exists)'];
  if (manifest === undefined) return [...errors, 'manifest.json is missing (package.json exists)'];
  if (!pkg || !manifest) return errors;

  const version = manifest.version;
  const parsed = parseVersion(version);
  if (!parsed) errors.push(`manifest.json version "${version}" is not x.y.z`);
  else if (parsed.pre) {
    errors.push(
      `manifest.json version "${version}" is a pre-release. The repo carries only stable ` +
        'versions; cut a pre-release with the Release workflow (workflow_dispatch) instead.',
    );
  }
  if (pkg.version !== version) {
    errors.push(`package.json version "${pkg.version}" differs from manifest.json version "${version}"`);
  }
  if (typeof manifest.minAppVersion !== 'string' || !manifest.minAppVersion) {
    errors.push('manifest.json has no minAppVersion');
  }

  const versions = readJson(root, 'versions.json', errors);
  if (versions === undefined) errors.push('versions.json is missing');
  else if (versions) {
    if (!(version in versions)) {
      errors.push(`versions.json has no entry for "${version}" (expected "${version}": "${manifest.minAppVersion}")`);
    } else if (versions[version] !== manifest.minAppVersion) {
      errors.push(
        `versions.json maps "${version}" to "${versions[version]}", manifest.json's minAppVersion is "${manifest.minAppVersion}"`,
      );
    }
  }

  // The API package follows the plugin's version (ADR 0014): its package.json and its lock entry.
  const apiPackage = readJson(root, 'packages/obsidian-latent/package.json', errors);
  if (apiPackage && apiPackage.version !== version) {
    errors.push(
      `packages/obsidian-latent/package.json version "${apiPackage.version}" differs from manifest.json version "${version}"`,
    );
  }
  if (apiPackage) {
    const lock = readJson(root, 'package-lock.json', errors);
    const entry = lock?.packages?.['packages/obsidian-latent'];
    if (entry && entry.version !== version) {
      errors.push(
        `package-lock.json entry packages/obsidian-latent version "${entry.version}" differs from manifest.json version "${version}"`,
      );
    }
  }
  return errors;
}

/** Returns a list of error messages; empty when `release` may be released from this commit. */
export function checkRelease(root, release) {
  const errors = [];
  const manifest = readJson(root, 'manifest.json', errors);
  if (manifest === undefined) return [...errors, 'manifest.json is missing: nothing to release before the scaffold'];
  if (!manifest) return errors;

  const wanted = parseVersion(release);
  if (!wanted) return [`"${release}" is not a version (x.y.z or x.y.z-beta.N)`];
  const current = parseVersion(manifest.version);
  if (!current) return [`manifest.json version "${manifest.version}" is not x.y.z`];

  if (wanted.pre) {
    if (compareCore(wanted, current) <= 0) {
      errors.push(
        `pre-release "${release}" must be newer than the current version "${manifest.version}" ` +
          `(for example ${current.major}.${current.minor + 1}.0-beta.1)`,
      );
    }
  } else if (release !== manifest.version) {
    errors.push(`stable version "${release}" must equal manifest.json's version "${manifest.version}"`);
  }
  return errors;
}

function main(argv) {
  let root = process.cwd();
  let release = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root') root = argv[++i];
    else if (argv[i] === '--release') release = argv[++i];
    else {
      console.error(`::error::unknown argument ${argv[i]}`);
      return 1;
    }
  }
  const errors = release === null ? checkRepo(root) : checkRelease(root, release);
  for (const e of errors) console.error(`::error::${e}`);
  if (errors.length === 0) {
    const exists = existsSync(join(root, 'manifest.json'));
    console.log(release !== null ? `ok: ${release} can be released` : exists ? 'ok: versions agree' : 'ok: no manifest.json yet');
  }
  return errors.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
