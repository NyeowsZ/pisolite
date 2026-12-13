import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';

const SCRIPT_PATH = path.resolve('.github/scripts/resolve-mobile-version.mjs');

function runResolver(envOverrides = {}) {
  const stdout = execFileSync(process.execPath, [SCRIPT_PATH], {
    encoding: 'utf8',
    env: {
      ...process.env,
      APP_ID: 'owner',
      APP_DIR: 'apps/mobile',
      WRITE_FILES: 'false',
      PRINT_JSON: 'true',
      MOCK_GIT_TAGS: '',
      ...envOverrides,
    },
  });
  const jsonLine = stdout
    .trim()
    .split(/\r?\n/)
    .findLast((line) => line.startsWith('{'));
  assert.ok(jsonLine, `Expected JSON output in:\n${stdout}`);
  return JSON.parse(jsonLine);
}

test('test mode generates branch-scoped test version without bumping stable core', () => {
  const out = runResolver({
    RELEASE_MODE: 'test',
    BRANCH_NAME: 'dev',
    RUN_NUMBER: '42',
    MOCK_GIT_TAGS: 'owner-v0.1.0\nowner-v0.2.3\n',
  });
  assert.equal(out.app_version, '0.2.3-test.dev.r42');
  assert.equal(out.release_tag, 'owner-v0.2.3-test.dev.r42');
  assert.equal(out.android_version_code, '2003');
  assert.equal(out.is_prerelease, 'true');
  assert.equal(out.previous_tag, 'owner-v0.2.3');
});

test('prerelease mode auto-increments labeled prerelease numbers', () => {
  const out = runResolver({
    RELEASE_MODE: 'prerelease',
    VERSION_BUMP: 'patch',
    LABEL: 'qr',
    MOCK_GIT_TAGS: 'owner-v0.1.0\nowner-v0.1.1-qr.1\nowner-v0.1.1-qr.2\n',
  });
  assert.equal(out.app_version, '0.1.1-qr.3');
  assert.equal(out.release_tag, 'owner-v0.1.1-qr.3');
  assert.equal(out.is_prerelease, 'true');
  assert.equal(out.version_source, 'auto_prerelease_label');
});

test('production mode bumps minor version cleanly and sets previous_tag', () => {
  const out = runResolver({
    RELEASE_MODE: 'production',
    VERSION_BUMP: 'minor',
    MOCK_GIT_TAGS: 'owner-v0.1.4\n',
  });
  assert.equal(out.app_version, '0.2.0');
  assert.equal(out.release_tag, 'owner-v0.2.0');
  assert.equal(out.android_version_code, '2000');
  assert.equal(out.is_prerelease, 'false');
  assert.equal(out.previous_tag, 'owner-v0.1.4');
});

test('production mode accepts explicit semver tag with or without owner- prefix', () => {
  const out = runResolver({
    RELEASE_MODE: 'production',
    LABEL: 'v1.0.0',
    MOCK_GIT_TAGS: 'owner-v0.9.0\n',
  });
  assert.equal(out.app_version, '1.0.0');
  assert.equal(out.release_tag, 'owner-v1.0.0');
  assert.equal(out.android_version_code, '1000000');
  assert.equal(out.is_prerelease, 'false');
});

test('rejects invalid git tag characters', () => {
  assert.throws(() =>
    runResolver({
      RELEASE_MODE: 'production',
      LABEL: 'bad tag..name',
    })
  );
});
