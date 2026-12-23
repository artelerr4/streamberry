/**
 * Encrypt and decrypt database backup files.
 *
 * The key stays outside the backup: it comes from BACKUP_ENCRYPTION_KEY, or
 * from SECRET_KEY when that variable is unset. The key is never written into
 * the file and never logged. A short fingerprint of the key is stored so the
 * dashboard can tell when a backup was made with a different key.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'crypto';

const MAGIC = Buffer.from('THIATROBK1');
const ALG = 'aes-256-gcm';

export interface BackupHeader {
  v: 1;
  alg: typeof ALG;
  iv: string;
  tag: string;
  createdAt: number;
  dialect: 'sqlite' | 'postgres';
  sha256: string;
  keyFingerprint: string;
  safety?: boolean;
}

export function backupKeyFingerprint(key: Buffer): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 12);
}

export function encryptBackup(
  plaintext: Buffer,
  key: Buffer,
  meta: { dialect: 'sqlite' | 'postgres'; createdAt?: number; safety?: boolean }
): Buffer {
  if (key.length !== 32) {
    throw new Error('Backup encryption key must be 32 bytes');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALG, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const header: BackupHeader = {
    v: 1,
    alg: ALG,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    createdAt: meta.createdAt ?? Date.now(),
    dialect: meta.dialect,
    sha256: createHash('sha256').update(plaintext).digest('hex'),
    keyFingerprint: backupKeyFingerprint(key),
    safety: meta.safety || undefined,
  };
  const headerBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(headerBuf.length, 0);
  return Buffer.concat([MAGIC, len, headerBuf, ciphertext]);
}

export function readBackupHeader(file: Buffer): BackupHeader {
  if (file.length < MAGIC.length + 4) {
    throw new Error('Backup file is truncated');
  }
  if (!file.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Backup file is not a Thiatro encrypted backup');
  }
  const headerLen = file.readUInt32BE(MAGIC.length);
  const start = MAGIC.length + 4;
  const end = start + headerLen;
  if (end > file.length) throw new Error('Backup file is truncated');
  const header = JSON.parse(
    file.subarray(start, end).toString('utf8')
  ) as BackupHeader;
  if (header.v !== 1 || header.alg !== ALG) {
    throw new Error('Backup file uses an unsupported format');
  }
  return header;
}

export function decryptBackup(
  file: Buffer,
  key: Buffer
): {
  header: BackupHeader;
  plaintext: Buffer;
} {
  if (key.length !== 32) {
    throw new Error('Backup encryption key must be 32 bytes');
  }
  const header = readBackupHeader(file);
  if (header.keyFingerprint !== backupKeyFingerprint(key)) {
    throw new Error(
      'The encryption key does not match the key used to create this backup'
    );
  }
  const headerLen = file.readUInt32BE(MAGIC.length);
  const ciphertext = file.subarray(MAGIC.length + 4 + headerLen);
  try {
    const decipher = createDecipheriv(
      ALG,
      key,
      Buffer.from(header.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(header.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    const sha = createHash('sha256').update(plaintext).digest('hex');
    if (sha !== header.sha256) {
      throw new Error('Backup contents failed the integrity check');
    }
    return { header, plaintext };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('does not match') ||
        err.message.includes('integrity'))
    ) {
      throw err;
    }
    throw new Error('Backup file is damaged or truncated');
  }
}

/** Read only the file prefix needed to parse the header. */
export function readBackupHeaderPrefix(prefix: Buffer): BackupHeader {
  return readBackupHeader(prefix);
}
