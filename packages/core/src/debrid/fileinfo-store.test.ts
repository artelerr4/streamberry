import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../index.js';
import { initDb, closeDb } from '../db/index.js';
import { initialiseConfig, config as appConfig } from '../config/index.js';
import { generatePlaybackUrl, fileInfoStore } from './utils.js';
import { decodeFileInfo, parsePlaybackUrl } from '../main/failover.js';
import { toUrlSafeBase64 } from '../utils/general.js';
import type { FileInfo } from './base.js';

describe('fileInfo store playback URLs', () => {
  before(async () => {
    await initDb(appConfig.bootstrap.databaseUri);
    await initialiseConfig();
  });

  after(async () => {
    await closeDb();
  });

  it('resolves a stored fileInfo as soon as the playback URL is returned', async () => {
    const fileInfo: FileInfo = {
      type: 'usenet',
      hash: 'fileinfo-store-test',
      nzb: 'https://example.com/' + 'n'.repeat(600) + '.nzb',
    };
    assert.ok(toUrlSafeBase64(JSON.stringify(fileInfo)).length > 500);
    assert.ok(fileInfoStore());

    const url = await generatePlaybackUrl('auth', 'meta', fileInfo, 'file.mkv');
    const target = parsePlaybackUrl(url);
    assert.ok(target);
    const decoded = await decodeFileInfo(target.fileInfoRaw);
    assert.equal(decoded?.type, 'usenet');
    assert.equal(
      decoded && 'hash' in decoded ? decoded.hash : undefined,
      fileInfo.hash
    );
  });
});
