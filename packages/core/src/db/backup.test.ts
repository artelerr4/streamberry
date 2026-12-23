import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import {
  encryptBackup,
  decryptBackup,
  backupKeyFingerprint,
} from './backup-crypto.js';
import { pruneBackups, listBackups } from './backup.js';
import { getDataFolder } from '../utils/general.js';

const keyA = Buffer.from('11'.repeat(32), 'hex');
const keyB = Buffer.from('22'.repeat(32), 'hex');

describe('backup encrypt/decrypt', () => {
  it('round-trips plaintext and keeps the key out of the file', () => {
    const plain = Buffer.from('sqlite-bytes-here');
    const file = encryptBackup(plain, keyA, {
      dialect: 'sqlite',
      createdAt: 1,
    });
    assert.equal(file.includes(keyA), false);
    assert.equal(file.toString('utf8').includes('11'.repeat(32)), false);
    const { plaintext, header } = decryptBackup(file, keyA);
    assert.equal(plaintext.toString(), 'sqlite-bytes-here');
    assert.equal(header.keyFingerprint, backupKeyFingerprint(keyA));
    assert.equal(header.dialect, 'sqlite');
  });

  it('fails when the key no longer matches', () => {
    const file = encryptBackup(Buffer.from('db'), keyA, { dialect: 'sqlite' });
    assert.throws(() => decryptBackup(file, keyB), /does not match/);
  });

  it('reports a damaged file separately from a key mismatch', () => {
    const file = encryptBackup(Buffer.from('db'), keyA, { dialect: 'sqlite' });
    file[file.length - 1] ^= 0xff;
    assert.throws(() => decryptBackup(file, keyA), /damaged or truncated/);
  });
});

describe('backup retention', () => {
  const dir = path.join(getDataFolder(), 'backups');
  const created: string[] = [];

  before(() => {
    fs.mkdirSync(dir, { recursive: true });
  });

  after(() => {
    for (const f of created) fs.rmSync(f, { force: true });
  });

  it('keeps only the last N scheduled copies', () => {
    for (let i = 0; i < 5; i++) {
      const createdAt = 1_700_000_000_000 + i * 1000;
      const buf = encryptBackup(
        Buffer.from(`db-${i}`),
        Buffer.from(process.env.SECRET_KEY ?? '0'.repeat(64), 'hex'),
        { dialect: 'sqlite', createdAt }
      );
      const name = `backup-test-${i}.thiatro-backup`;
      const full = path.join(dir, name);
      fs.writeFileSync(full, buf);
      created.push(full);
    }
    const removed = pruneBackups(3);
    assert.ok(removed >= 2);
    const left = listBackups().filter((b) => b.id.startsWith('backup-test-'));
    assert.equal(left.length, 3);
    assert.deepEqual(
      left.map((b) => b.id),
      ['backup-test-4', 'backup-test-3', 'backup-test-2']
    );
  });
});
