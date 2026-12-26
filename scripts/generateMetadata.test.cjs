const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  cpSync,
} = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const packageJson = JSON.parse(
  readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
);

function runGenerator({ cwd, args = [], env = {}, git = true } = {}) {
  const result = spawnSync(
    process.execPath,
    [path.join(cwd, 'scripts', 'generateMetadata.cjs'), ...args],
    {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        CHANNEL: '',
        METADATA_CHANNEL: '',
        TAG: '',
        METADATA_TAG: '',
        REF: '',
        GIT_COMMIT: '',
        SOURCE_COMMIT: '',
        COMMIT_HASH: '',
        COMMIT_TIME: '',
        GIT_COMMIT_TIME: '',
        ...(git ? {} : { GIT_DIR: path.join(cwd, 'missing-git') }),
        ...env,
      },
    }
  );
  return result;
}

function readMetadata(cwd) {
  return JSON.parse(
    readFileSync(path.join(cwd, 'resources', 'metadata.json'), 'utf8')
  );
}

describe('generateMetadata', () => {
  it('uses the server package.json version for a stable tag even when client-app git tags exist', () => {
    const result = runGenerator({ cwd: repoRoot });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const metadata = readMetadata(repoRoot);
    assert.equal(metadata.version, packageJson.version);
    assert.equal(metadata.tag, `v${packageJson.version}`);
    assert.equal(metadata.description, packageJson.description);
    assert.equal(metadata.channel, 'stable');
    assert.ok(metadata.buildTime);
    assert.notEqual(metadata.tag, 'v0.22.20');
    assert.match(metadata.commitHash, /^[0-9a-f]{7,40}$|^unknown$/);
  });

  describe('without git', () => {
    let tempRoot;

    before(() => {
      tempRoot = mkdtempSync(path.join(os.tmpdir(), 'thiatro-metadata-'));
      mkdirSync(path.join(tempRoot, 'scripts'));
      mkdirSync(path.join(tempRoot, 'resources'));
      cpSync(
        path.join(repoRoot, 'scripts', 'generateMetadata.cjs'),
        path.join(tempRoot, 'scripts', 'generateMetadata.cjs')
      );
      cpSync(
        path.join(repoRoot, 'scripts', 'changelog-entries.cjs'),
        path.join(tempRoot, 'scripts', 'changelog-entries.cjs')
      );
      writeFileSync(
        path.join(tempRoot, 'package.json'),
        JSON.stringify(
          {
            name: 'aiostreams',
            version: packageJson.version,
            description: packageJson.description,
          },
          null,
          2
        )
      );
    });

    after(() => {
      rmSync(tempRoot, { recursive: true, force: true });
    });

    it('succeeds and writes the package version, tag, description, channel, and buildTime', () => {
      const result = runGenerator({ cwd: tempRoot, git: false });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const metadata = readMetadata(tempRoot);
      assert.deepEqual(
        {
          version: metadata.version,
          description: metadata.description,
          tag: metadata.tag,
          channel: metadata.channel,
          commitHash: metadata.commitHash,
          commitTime: metadata.commitTime,
        },
        {
          version: packageJson.version,
          description: packageJson.description,
          tag: `v${packageJson.version}`,
          channel: 'stable',
          commitHash: 'unknown',
          commitTime: 'unknown',
        }
      );
      assert.ok(!Number.isNaN(Date.parse(metadata.buildTime)));
    });

    it('honours commit, commit time, tag, and channel overrides', () => {
      const result = runGenerator({
        cwd: tempRoot,
        git: false,
        env: {
          GIT_COMMIT: 'abcdef1234567890',
          COMMIT_TIME: '2026-12-24T14:04:23.000Z',
          TAG: 'v2.39.2-hotfix',
          CHANNEL: 'dev',
        },
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const metadata = readMetadata(tempRoot);
      assert.equal(metadata.commitHash, 'abcdef12');
      assert.equal(metadata.commitTime, '2026-12-24T14:04:23.000Z');
      assert.equal(metadata.tag, 'v2.39.2-hotfix');
      assert.equal(metadata.channel, 'dev');
      assert.equal(metadata.version, packageJson.version);
    });

    it('accepts the same overrides as CLI flags', () => {
      const result = runGenerator({
        cwd: tempRoot,
        git: false,
        args: [
          '--channel=nightly',
          '--ref=2026.12.25.1016-nightly',
          '--commit=1234abcdffff',
          '--commit-time=2026-12-25 10:16:00 +0000',
        ],
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const metadata = readMetadata(tempRoot);
      assert.equal(metadata.channel, 'nightly');
      assert.equal(metadata.tag, '2026.12.25.1016-nightly');
      assert.equal(metadata.commitHash, '1234abcd');
      assert.equal(metadata.commitTime, '2026-12-25T10:16:00.000Z');
    });

    it('keeps commitTime unknown when only a commit hash override is supplied', () => {
      const result = runGenerator({
        cwd: tempRoot,
        git: false,
        env: { GIT_COMMIT: 'abcdef1234567890' },
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const metadata = readMetadata(tempRoot);
      assert.equal(metadata.commitHash, 'abcdef12');
      assert.equal(metadata.commitTime, 'unknown');
    });
  });

  it('selects a server nightly tag and ignores client-app nightly tags', () => {
    const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'thiatro-nightly-'));
    try {
      mkdirSync(path.join(tempRoot, 'scripts'));
      mkdirSync(path.join(tempRoot, 'resources'));
      cpSync(
        path.join(repoRoot, 'scripts', 'generateMetadata.cjs'),
        path.join(tempRoot, 'scripts', 'generateMetadata.cjs')
      );
      cpSync(
        path.join(repoRoot, 'scripts', 'changelog-entries.cjs'),
        path.join(tempRoot, 'scripts', 'changelog-entries.cjs')
      );
      writeFileSync(
        path.join(tempRoot, 'package.json'),
        JSON.stringify(
          {
            name: 'aiostreams',
            version: packageJson.version,
            description: packageJson.description,
          },
          null,
          2
        )
      );
      const git = (args) => {
        const result = spawnSync('git', args, {
          cwd: tempRoot,
          encoding: 'utf8',
        });
        assert.equal(result.status, 0, result.stderr || result.stdout);
      };
      git(['init']);
      git(['config', 'user.email', 'metadata@example.com']);
      git(['config', 'user.name', 'Metadata Test']);
      writeFileSync(path.join(tempRoot, 'README'), 'nightly\n');
      git(['add', 'README']);
      git(['commit', '-m', 'init']);
      git(['tag', 'desktop-nightly']);
      git(['tag', 'android-nightly']);
      git(['tag', '2026.12.25.1016-nightly']);

      const result = runGenerator({
        cwd: tempRoot,
        args: ['--channel=nightly'],
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const metadata = readMetadata(tempRoot);
      assert.equal(metadata.channel, 'nightly');
      assert.equal(metadata.tag, '2026.12.25.1016-nightly');
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
