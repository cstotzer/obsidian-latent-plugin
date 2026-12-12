// Tests for check-versions.mjs. Run: node --test .github/scripts/check-versions.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkRepo, checkRelease, parseVersion } from './check-versions.mjs';

function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'latent-versions-'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}

function withRepo(files, fn) {
  const dir = repo(files);
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const good = {
  'package.json': { version: '0.1.0' },
  'manifest.json': { version: '0.1.0', minAppVersion: '1.8.0' },
  'versions.json': { '0.0.1': '1.7.0', '0.1.0': '1.8.0' },
};

test('parseVersion reads stable and pre-release versions', () => {
  assert.deepEqual(parseVersion('1.2.3'), { major: 1, minor: 2, patch: 3, pre: null });
  assert.deepEqual(parseVersion('1.2.3-beta.4'), { major: 1, minor: 2, patch: 3, pre: 'beta.4' });
  assert.equal(parseVersion('v1.2.3'), null);
  assert.equal(parseVersion('1.2'), null);
});

test('an empty repo (before the scaffold) passes', () => {
  withRepo({}, (dir) => assert.deepEqual(checkRepo(dir), []));
});

test('matching versions with a versions.json entry pass', () => {
  withRepo(good, (dir) => assert.deepEqual(checkRepo(dir), []));
});

test('package.json and manifest.json must agree', () => {
  withRepo({ ...good, 'package.json': { version: '0.2.0' } }, (dir) => {
    assert.match(checkRepo(dir).join('\n'), /differs from manifest\.json/);
  });
});

test('one of package.json and manifest.json alone fails', () => {
  withRepo({ 'package.json': { version: '0.1.0' } }, (dir) => {
    assert.match(checkRepo(dir).join('\n'), /manifest\.json is missing/);
  });
});

test('the repo never carries a pre-release version', () => {
  withRepo(
    {
      'package.json': { version: '0.2.0-beta.1' },
      'manifest.json': { version: '0.2.0-beta.1', minAppVersion: '1.8.0' },
      'versions.json': { '0.2.0-beta.1': '1.8.0' },
    },
    (dir) => assert.match(checkRepo(dir).join('\n'), /is a pre-release/),
  );
});

test('versions.json must exist and map the version to minAppVersion', () => {
  const { 'versions.json': _, ...noVersions } = good;
  withRepo(noVersions, (dir) => assert.match(checkRepo(dir).join('\n'), /versions\.json is missing/));
  withRepo({ ...good, 'versions.json': { '0.0.1': '1.7.0' } }, (dir) => {
    assert.match(checkRepo(dir).join('\n'), /no entry for "0\.1\.0"/);
  });
  withRepo({ ...good, 'versions.json': { '0.1.0': '1.7.0' } }, (dir) => {
    assert.match(checkRepo(dir).join('\n'), /maps "0\.1\.0" to "1\.7\.0"/);
  });
});

test('invalid JSON is reported, not thrown', () => {
  withRepo({ ...good, 'manifest.json': '{ nope' }, (dir) => {
    assert.match(checkRepo(dir).join('\n'), /manifest\.json is not valid JSON/);
  });
});

test('a pre-release must be newer than the current version', () => {
  withRepo(good, (dir) => {
    assert.deepEqual(checkRelease(dir, '0.1.1-beta.1'), []);
    assert.deepEqual(checkRelease(dir, '0.2.0-beta.3'), []);
    assert.match(checkRelease(dir, '0.1.0-beta.1').join('\n'), /must be newer/);
    assert.match(checkRelease(dir, '0.0.9-beta.1').join('\n'), /must be newer/);
  });
});

test('a stable release must equal the manifest version', () => {
  withRepo(good, (dir) => {
    assert.deepEqual(checkRelease(dir, '0.1.0'), []);
    assert.match(checkRelease(dir, '0.1.1').join('\n'), /must equal/);
  });
});

test('a malformed release version or a missing manifest fails', () => {
  withRepo(good, (dir) => assert.match(checkRelease(dir, 'v0.2.0').join('\n'), /is not a version/));
  withRepo({}, (dir) => assert.match(checkRelease(dir, '0.1.0-beta.1').join('\n'), /before the scaffold/));
});

const PACKAGE = 'packages/obsidian-latent/package.json';
const withPackage = (version, extra = {}) => ({ ...good, [PACKAGE]: { name: 'obsidian-latent', version }, ...extra });
const lockWith = (version) => ({ 'package-lock.json': { packages: { '': { version: '0.1.0' }, 'packages/obsidian-latent': { version } } } });

test('the API package version must equal the plugin version', () => {
  withRepo(withPackage('0.1.0'), (dir) => assert.deepEqual(checkRepo(dir), []));
  withRepo(withPackage('0.0.1'), (dir) => {
    const text = checkRepo(dir).join('\n');
    assert.match(text, /packages\/obsidian-latent\/package\.json version "0\.0\.1"/);
    assert.match(text, /manifest\.json version "0\.1\.0"/);
  });
});

test('the lock entry of the API package must equal the plugin version', () => {
  withRepo(withPackage('0.1.0', lockWith('0.1.0')), (dir) => assert.deepEqual(checkRepo(dir), []));
  withRepo(withPackage('0.1.0', lockWith('0.0.1')), (dir) => {
    const text = checkRepo(dir).join('\n');
    assert.match(text, /package-lock\.json.*"0\.0\.1"/);
    assert.match(text, /"0\.1\.0"/);
  });
  // A lock without the workspace entry (an older repo) is not an error.
  withRepo({ ...withPackage('0.1.0'), 'package-lock.json': { packages: { '': { version: '0.1.0' } } } }, (dir) => {
    assert.deepEqual(checkRepo(dir), []);
  });
});

test('a repo without the API package folder passes', () => {
  withRepo({ ...good, ...lockWith('0.0.1') , 'package-lock.json': { packages: {} } }, (dir) => assert.deepEqual(checkRepo(dir), []));
});
