#!/usr/bin/env node
/**
 * Resolves PisoLite Owner mobile app release versions & tags,
 * and patches apps/mobile/app.json (expo.version + expo.android.versionCode) prior to `expo prebuild`.
 *
 * Tag format:
 *   Stable:     owner-v0.1.0, owner-v0.1.1, ...
 *   Prerelease: owner-v0.1.2-pre.1, owner-v0.1.2-qr.1, ...
 *   Test:       no git tag published (uses unique SemVer test version + filename slug)
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const KNOWN_APPS = ['owner'];
const VALID_RELEASE_MODES = ['test', 'prerelease', 'production'];
const SEMVER_FULL_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const PRERELEASE_HINT_RE = /(?:^|[-.])(alpha|beta|rc|dev|preview|canary|nightly|pre|test)(?:[-.]?\d*)?$/i;

function parseSemver(value) {
  const match = String(value ?? '').trim().match(SEMVER_FULL_RE);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || '',
  };
}

function compareCore(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

function formatCore(v) {
  return `${v.major}.${v.minor}.${v.patch}`;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeSlug(raw, maxLen = 32) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^0-9a-z-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, maxLen)
    .replace(/-$/g, '');
}

function bumpSemver(base, bumpType) {
  switch (bumpType) {
    case 'major':
      return { major: base.major + 1, minor: 0, patch: 0, prerelease: '' };
    case 'minor':
      return { major: base.major, minor: base.minor + 1, patch: 0, prerelease: '' };
    case 'patch':
      return { major: base.major, minor: base.minor, patch: base.patch + 1, prerelease: '' };
    case 'none':
      return { major: base.major, minor: base.minor, patch: base.patch, prerelease: '' };
    default:
      throw new Error(`Unsupported version_bump "${bumpType}". Expected patch, minor, major, or none.`);
  }
}

function computeVersionCode(semver, existingCode = 0) {
  const computed = semver.major * 1_000_000 + semver.minor * 1_000 + semver.patch;
  const existing = Number.isInteger(existingCode) && existingCode > 0 ? existingCode : 0;
  return Math.max(computed, existing, 1);
}

function validateGitTag(tag) {
  if (!tag) {
    throw new Error('Release tag cannot be empty.');
  }
  if (/\s/.test(tag)) {
    throw new Error(`Invalid tag "${tag}": whitespace is not allowed.`);
  }
  if (/[~^:?*[\]\\]/.test(tag) || tag.includes('..') || tag.includes('@{')) {
    throw new Error(`Invalid tag "${tag}": contains forbidden git tag characters.`);
  }
  if (
    tag.startsWith('/') ||
    tag.endsWith('/') ||
    tag.startsWith('.') ||
    tag.endsWith('.') ||
    tag.endsWith('.lock')
  ) {
    throw new Error(`Invalid tag "${tag}": invalid leading or trailing characters.`);
  }
}

function assertNotOtherAppPrefix(rawTag, appId) {
  for (const otherApp of KNOWN_APPS) {
    if (otherApp !== appId && rawTag.startsWith(`${otherApp}-`)) {
      throw new Error(
        `Tag/label "${rawTag}" starts with another app's prefix ("${otherApp}-"). ` +
          `Use "${appId}-..." or omit the app prefix (for example "v1.2.0" or "qr").`
      );
    }
  }
}

function normalizeCustomTag(rawTag, appId) {
  const trimmed = rawTag.trim();
  validateGitTag(trimmed);
  assertNotOtherAppPrefix(trimmed, appId);

  let normalized = trimmed;
  if (!trimmed.startsWith(`${appId}-`)) {
    if (SEMVER_FULL_RE.test(trimmed)) {
      normalized = `${appId}-v${trimmed}`;
    } else {
      normalized = `${appId}-${trimmed}`;
    }
  }

  validateGitTag(normalized);
  return normalized;
}

function listGitTags() {
  if (process.env.MOCK_GIT_TAGS !== undefined) {
    return process.env.MOCK_GIT_TAGS.split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }
  const stdout = execFileSync('git', ['tag', '--list'], { encoding: 'utf8' });
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function findHighestStableTag(tags, appId, excludeTag = '') {
  const stableRe = new RegExp(`^${escapeRegex(appId)}-v(\\d+)\\.(\\d+)\\.(\\d+)$`);
  let best = null;

  for (const tag of tags) {
    if (tag === excludeTag) continue;
    const match = tag.match(stableRe);
    if (!match) continue;
    const parsed = {
      major: Number(match[1]),
      minor: Number(match[2]),
      patch: Number(match[3]),
      prerelease: '',
    };
    if (!best || compareCore(parsed, best.version) > 0) {
      best = { tag, version: parsed };
    }
  }

  return best;
}

function findNextPrereleaseNumber(tags, appId, coreStr, slug) {
  const preRe = new RegExp(`^${escapeRegex(`${appId}-v${coreStr}-${slug}`)}\\.(\\d+)$`);
  let highest = 0;

  for (const tag of tags) {
    const match = tag.match(preRe);
    if (!match) continue;
    const num = Number(match[1]);
    if (Number.isInteger(num) && num > highest) {
      highest = num;
    }
  }

  return highest + 1;
}

function tryExtractExplicitSemver(rawInput, appId) {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  assertNotOtherAppPrefix(trimmed, appId);
  const withoutApp = trimmed.startsWith(`${appId}-`) ? trimmed.slice(`${appId}-`.length) : trimmed;
  const candidate = withoutApp.startsWith('v') || withoutApp.startsWith('V') ? withoutApp.slice(1) : withoutApp;
  const parsed = parseSemver(candidate);
  if (!parsed) return null;
  return {
    parsed,
    appVersion: candidate,
    releaseTag: normalizeCustomTag(trimmed, appId),
  };
}

function writeGithubOutput(outputs) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}`);
  fs.appendFileSync(outputPath, `${lines.join('\n')}\n`, 'utf8');
}

function main() {
  const appId = (process.env.APP_ID || 'owner').trim();
  const appDir = (process.env.APP_DIR || 'apps/mobile').trim();
  const releaseMode = (process.env.RELEASE_MODE || 'production').trim();
  const versionBump = (process.env.VERSION_BUMP || 'patch').trim();
  const labelOrCustomTag = (process.env.LABEL || process.env.CUSTOM_TAG || '').trim();
  const branchName = (process.env.BRANCH_NAME || 'dev').trim();
  const runNumber = (process.env.RUN_NUMBER || '1').trim().replace(/[^0-9]/g, '') || '1';
  const writeFiles = (process.env.WRITE_FILES ?? 'true') !== 'false';

  if (!KNOWN_APPS.includes(appId)) {
    throw new Error(`Unsupported APP_ID "${appId}". Expected one of: ${KNOWN_APPS.join(', ')}.`);
  }
  if (!VALID_RELEASE_MODES.includes(releaseMode)) {
    throw new Error(
      `Unsupported RELEASE_MODE "${releaseMode}". Expected one of: ${VALID_RELEASE_MODES.join(', ')}.`
    );
  }
  if (!appDir) {
    throw new Error('APP_DIR is required.');
  }

  const appJsonPath = path.resolve(appDir, 'app.json');
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const appName = appJson?.expo?.name;
  const androidPackage = appJson?.expo?.android?.package;
  const appJsonVersionRaw = appJson?.expo?.version || '0.0.1';
  const existingVersionCode = appJson?.expo?.android?.versionCode ?? 0;

  if (!appName || !androidPackage) {
    throw new Error(`Missing expo.name or expo.android.package in ${appJsonPath}.`);
  }

  const appJsonSemver = parseSemver(appJsonVersionRaw) || {
    major: 0,
    minor: 0,
    patch: 1,
    prerelease: '',
  };

  const tags = listGitTags();
  const latestStable = findHighestStableTag(tags, appId);

  const baseSemver =
    latestStable && compareCore(latestStable.version, appJsonSemver) > 0
      ? latestStable.version
      : appJsonSemver;

  let releaseTag;
  let appVersion;
  let versionCode;
  let isPrerelease;
  let releaseTitle;
  let versionSource;

  if (releaseMode === 'test') {
    const explicit = labelOrCustomTag ? tryExtractExplicitSemver(labelOrCustomTag, appId) : null;
    if (explicit) {
      appVersion = explicit.appVersion;
      releaseTag = explicit.releaseTag;
      versionCode = computeVersionCode(explicit.parsed, existingVersionCode);
      versionSource = 'test_explicit';
    } else {
      const coreStr = formatCore(baseSemver);
      const slug = sanitizeSlug(labelOrCustomTag || branchName, 24) || 'local';
      appVersion = `${coreStr}-test.${slug}.r${runNumber}`;
      releaseTag = `${appId}-v${appVersion}`;
      versionCode = computeVersionCode(baseSemver, existingVersionCode);
      versionSource = labelOrCustomTag ? 'test_label' : 'test_branch';
    }
    releaseTitle = `${appName} v${appVersion} (Test)`;
    isPrerelease = true;
  } else if (releaseMode === 'prerelease') {
    const explicit = labelOrCustomTag ? tryExtractExplicitSemver(labelOrCustomTag, appId) : null;
    if (explicit) {
      appVersion = explicit.appVersion;
      releaseTag = explicit.releaseTag;
      versionCode = computeVersionCode(explicit.parsed, existingVersionCode);
      releaseTitle = `${appName} v${appVersion}`;
      isPrerelease = true;
      versionSource = 'prerelease_explicit';
    } else {
      const targetSemver = bumpSemver(baseSemver, versionBump);
      const coreStr = formatCore(targetSemver);
      const slug = sanitizeSlug(labelOrCustomTag, 24) || 'pre';
      const nextNum = findNextPrereleaseNumber(tags, appId, coreStr, slug);
      appVersion = `${coreStr}-${slug}.${nextNum}`;
      releaseTag = `${appId}-v${appVersion}`;
      versionCode = computeVersionCode(targetSemver, existingVersionCode);
      releaseTitle = `${appName} v${appVersion}`;
      isPrerelease = true;
      versionSource = labelOrCustomTag ? 'auto_prerelease_label' : 'auto_prerelease';
    }
  } else {
    // production
    if (labelOrCustomTag) {
      releaseTag = normalizeCustomTag(labelOrCustomTag, appId);
      const suffix = releaseTag.slice(`${appId}-`.length);
      const candidateVersion = suffix.startsWith('v') || suffix.startsWith('V') ? suffix.slice(1) : suffix;
      const parsedCustom = parseSemver(candidateVersion);

      if (parsedCustom) {
        appVersion = candidateVersion;
        versionCode = computeVersionCode(parsedCustom, existingVersionCode);
        releaseTitle = `${appName} v${appVersion}`;
        isPrerelease = Boolean(parsedCustom.prerelease);
      } else {
        appVersion = formatCore(baseSemver);
        versionCode = computeVersionCode(baseSemver, existingVersionCode);
        releaseTitle = `${appName} (${releaseTag})`;
        isPrerelease = PRERELEASE_HINT_RE.test(suffix);
      }
      versionSource = 'custom_tag';
    } else {
      const nextSemver = bumpSemver(baseSemver, versionBump);
      appVersion = formatCore(nextSemver);
      releaseTag = `${appId}-v${appVersion}`;
      versionCode = computeVersionCode(nextSemver, existingVersionCode);
      releaseTitle = `${appName} v${appVersion}`;
      isPrerelease = false;
      versionSource = versionBump === 'none' ? 'unchanged' : `auto_${versionBump}`;
    }
  }

  const previousTagEntry = findHighestStableTag(tags, appId, releaseTag);
  const previousTag = previousTagEntry ? previousTagEntry.tag : '';
  const releaseTagSlug = releaseTag.replace(/[^0-9A-Za-z._-]/g, '-');

  if (writeFiles) {
    appJson.expo.version = appVersion;
    appJson.expo.android = appJson.expo.android || {};
    appJson.expo.android.versionCode = versionCode;
    fs.writeFileSync(appJsonPath, `${JSON.stringify(appJson, null, 2)}\n`, 'utf8');
  }

  const result = {
    app_name: appName,
    android_package: androidPackage,
    app_version: appVersion,
    android_version_code: String(versionCode),
    release_tag: releaseTag,
    release_tag_slug: releaseTagSlug,
    release_title: releaseTitle,
    is_prerelease: String(isPrerelease),
    previous_tag: previousTag,
    version_source: versionSource,
  };

  writeGithubOutput(result);

  console.log(`[version] app=${appId} mode=${releaseMode} source=${versionSource}`);
  console.log(`[version] tag=${releaseTag} version=${appVersion} versionCode=${versionCode}`);
  console.log(`[version] previous_tag=${previousTag || '(none)'} prerelease=${isPrerelease}`);
  if (process.env.PRINT_JSON === 'true') {
    console.log(JSON.stringify(result));
  }
}

try {
  main();
} catch (error) {
  console.error(`::error::${error.message}`);
  process.exit(1);
}
