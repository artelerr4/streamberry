const { writeFileSync, mkdirSync } = require('fs');
const { execFileSync } = require('child_process');
const path = require('path');

function argValue(name) {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  if (!found) return null;
  const value = found.slice(prefix.length).trim();
  return value || null;
}

function envValue(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function git(...args) {
  try {
    return execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

function toIsoTime(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}

const channel =
  argValue('channel') || envValue('CHANNEL', 'METADATA_CHANNEL') || 'stable';
const tagOverride =
  argValue('tag') ||
  argValue('ref') ||
  envValue('TAG', 'METADATA_TAG', 'REF') ||
  null;
const commitOverride =
  argValue('commit') ||
  envValue('GIT_COMMIT', 'SOURCE_COMMIT', 'COMMIT_HASH') ||
  null;
const commitTimeOverride =
  argValue('commit-time') || envValue('COMMIT_TIME', 'GIT_COMMIT_TIME') || null;

const { version, description } = require('../package.json');
const packageTag = `v${version}`;

let tag;
if (tagOverride) {
  tag = tagOverride;
} else if (channel === 'nightly') {
  // Server nightlies start with a digit, e.g. 2026.12.25.1016-nightly.
  // Client tags such as desktop-nightly and android-nightly must not match.
  tag =
    git('describe', '--tags', '--abbrev=0', '--match', '[0-9]*-nightly') ||
    packageTag;
} else {
  // Stable (and untagged dev) server builds follow package.json. Client-app
  // tags such as v0.22.20 live in the same repo and must not become the
  // server tag.
  tag = packageTag;
}

let commitHash;
if (commitOverride) {
  commitHash = commitOverride.substring(0, 8);
} else {
  commitHash = git('rev-parse', '--short', 'HEAD') || 'unknown';
}

let commitTime;
if (commitTimeOverride) {
  commitTime = toIsoTime(commitTimeOverride);
} else {
  const gitCommitTime = git('log', '-1', '--format=%cd', '--date=iso');
  commitTime = gitCommitTime ? toIsoTime(gitCommitTime) : 'unknown';
}

const versionInfo = {
  version,
  description,
  tag,
  channel,
  commitHash,
  buildTime: new Date().toISOString(),
  commitTime,
};

const outputPath = path.resolve(__dirname, '../resources/metadata.json');
mkdirSync(path.dirname(outputPath), { recursive: true });
writeFileSync(outputPath, JSON.stringify(versionInfo, null, 2), 'utf8');
console.log('Version info generated:', versionInfo);

try {
  const { writeChangelogJson } = require('./changelog-entries.cjs');
  const changelogPath = path.resolve(__dirname, '../resources/changelog.json');
  const changelog = writeChangelogJson(changelogPath);
  console.log(`Changelog entries generated: ${changelog.length}`);
} catch (error) {
  console.error('Error generating changelog.json', error);
}
