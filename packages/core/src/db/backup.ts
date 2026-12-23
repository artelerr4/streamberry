/**
 * Scheduled encrypted database backups, listing, download and restore.
 *
 * SQLite uses VACUUM INTO for a consistent snapshot. Postgres dumps every
 * public table inside a repeatable-read transaction. Files are encrypted
 * before they land on disk. Restore always writes a safety copy of the
 * current database first.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { bootstrap } from '../config/bootstrap.js';
import { getDataFolder } from '../utils/general.js';

import { closeDb, getDb, initDb } from './db.js';
import type { DbDriver } from './driver/types.js';
import { sqliteFilenameFromUri } from './connect.js';
import {
  backupKeyFingerprint,
  decryptBackup,
  encryptBackup,
  readBackupHeader,
  type BackupHeader,
} from './backup-crypto.js';

async function log() {
  const { createLogger } = await import('../logging/logger.js');
  return createLogger('backup');
}

const BACKUP_EXT = '.thiatro-backup';
const SAFETY_KEEP = 3;
const MAGIC_LEN = 10;

let backupLock: Promise<unknown> = Promise.resolve();

function withBackupLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = backupLock.then(fn, fn);
  backupLock = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export interface BackupInfo {
  id: string;
  filename: string;
  createdAt: number;
  size: number;
  dialect: 'sqlite' | 'postgres';
  safety: boolean;
  keyFingerprint: string;
  keyMatches: boolean;
}

export interface BackupRunResult {
  ok: boolean;
  message: string;
  backup?: BackupInfo;
}

function backupsDir(): string {
  return path.join(getDataFolder(), 'backups');
}

async function runtimeBackup(): Promise<{
  keep: number;
  interval: number;
  enabled: boolean;
}> {
  try {
    const { config } = await import('../config/index.js');
    return {
      keep: config.tasks.backup?.keep ?? 7,
      interval: config.tasks.backup?.interval ?? 86400,
      enabled: config.tasks.backup?.enabled !== false,
    };
  } catch {
    return { keep: 7, interval: 86400, enabled: true };
  }
}

async function reloadSettings(): Promise<void> {
  const { settingsStore } = await import('../config/index.js');
  await settingsStore.reload();
}

function ensureDir(): string {
  const dir = backupsDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 32-byte key. Never logged. */
export function resolveBackupKey(): Buffer {
  const dedicated = bootstrap.backupEncryptionKey?.trim();
  const hex = dedicated || bootstrap.secretKey;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(
      'BACKUP_ENCRYPTION_KEY must be a 64-character hex string when set'
    );
  }
  return Buffer.from(hex, 'hex');
}

export function backupKeySource(): 'BACKUP_ENCRYPTION_KEY' | 'SECRET_KEY' {
  return bootstrap.backupEncryptionKey?.trim()
    ? 'BACKUP_ENCRYPTION_KEY'
    : 'SECRET_KEY';
}

function stamp(at: number): string {
  return new Date(at).toISOString().replace(/[:.]/g, '-');
}

function backupPath(id: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(id) || id.includes('..')) {
    throw new Error('Invalid backup id');
  }
  const filename = id.endsWith(BACKUP_EXT) ? id : `${id}${BACKUP_EXT}`;
  return path.join(backupsDir(), filename);
}

function readHeaderOnly(full: string): BackupHeader {
  const fd = fs.openSync(full, 'r');
  try {
    const prefix = Buffer.alloc(MAGIC_LEN + 4);
    const n = fs.readSync(fd, prefix, 0, prefix.length, 0);
    if (n < prefix.length) throw new Error('Backup file is truncated');
    const headerLen = prefix.readUInt32BE(MAGIC_LEN);
    if (headerLen <= 0 || headerLen > 64 * 1024) {
      throw new Error('Backup file uses an unsupported format');
    }
    const buf = Buffer.alloc(prefix.length + headerLen);
    prefix.copy(buf);
    fs.readSync(fd, buf, prefix.length, headerLen, prefix.length);
    return readBackupHeader(buf);
  } finally {
    fs.closeSync(fd);
  }
}

function infoFromFile(filename: string, key: Buffer): BackupInfo | undefined {
  const full = path.join(backupsDir(), filename);
  try {
    const header = readHeaderOnly(full);
    const stat = fs.statSync(full);
    return {
      id: filename.replace(new RegExp(`${BACKUP_EXT}$`), ''),
      filename,
      createdAt: header.createdAt,
      size: stat.size,
      dialect: header.dialect,
      safety: !!header.safety,
      keyFingerprint: header.keyFingerprint,
      keyMatches: header.keyFingerprint === backupKeyFingerprint(key),
    };
  } catch {
    return undefined;
  }
}

export function listBackups(): BackupInfo[] {
  const dir = backupsDir();
  if (!fs.existsSync(dir)) return [];
  let key: Buffer;
  try {
    key = resolveBackupKey();
  } catch {
    key = Buffer.alloc(32);
  }
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(BACKUP_EXT))
    .map((f) => infoFromFile(f, key))
    .filter((x): x is BackupInfo => !!x)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function readBackupFile(id: string): { filename: string; data: Buffer } {
  const full = backupPath(id);
  if (!fs.existsSync(full)) throw new Error('Backup not found');
  return { filename: path.basename(full), data: fs.readFileSync(full) };
}

function stagingDir(): string {
  const dir = path.join(getDataFolder(), 'backup-staging');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  return dir;
}

function cleanupStaging(): void {
  const dirs = [stagingDir(), backupsDir(), getDataFolder()];
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (
        name.startsWith('.snap-') ||
        name.startsWith('.restore-') ||
        name.startsWith('thiatro-snap-') ||
        (dir === stagingDir() && name.endsWith('.sqlite'))
      ) {
        fs.rmSync(path.join(dir, name), { force: true });
      }
    }
  }
  // Previous builds staged plaintext snapshots in the shared temp directory.
  const tmp = os.tmpdir();
  if (fs.existsSync(tmp)) {
    for (const name of fs.readdirSync(tmp)) {
      if (name.startsWith('thiatro-snap-')) {
        fs.rmSync(path.join(tmp, name), { force: true });
      }
    }
  }
}

async function snapshotSqlite(): Promise<Buffer> {
  const tmp = path.join(
    stagingDir(),
    `thiatro-snap-${process.pid}-${Date.now()}.sqlite`
  );
  try {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    const escaped = tmp.replace(/'/g, "''");
    await getDb().exec(`VACUUM INTO '${escaped}'`);
    fs.chmodSync(tmp, 0o600);
    return fs.readFileSync(tmp);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

interface PgDump {
  dialect: 'postgres';
  dumpedAt: number;
  tables: Record<string, Record<string, unknown>[]>;
}

function encodeValue(value: unknown): unknown {
  if (Buffer.isBuffer(value)) return { __b64: value.toString('base64') };
  if (value instanceof Date) return { __date: value.toISOString() };
  return value;
}

function decodeValue(value: unknown): unknown {
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (typeof o.__b64 === 'string') return Buffer.from(o.__b64, 'base64');
    if (typeof o.__date === 'string') return o.__date;
  }
  return value;
}

async function snapshotPostgres(): Promise<Buffer> {
  const db = getDb();
  const dump: PgDump = {
    dialect: 'postgres',
    dumpedAt: Date.now(),
    tables: {},
  };
  await db.tx(async (tx) => {
    await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const tables = await tx.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
    );
    for (const { tablename } of tables) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(tablename)) continue;
      const rows = await tx.query<Record<string, unknown>>(
        `SELECT * FROM "${tablename}"`
      );
      dump.tables[tablename] = rows.map((row) => {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) out[k] = encodeValue(v);
        return out;
      });
    }
  });
  return Buffer.from(JSON.stringify(dump), 'utf8');
}

async function snapshot(): Promise<{
  dialect: 'sqlite' | 'postgres';
  plaintext: Buffer;
}> {
  const dialect = getDb().dialect;
  const plaintext =
    dialect === 'sqlite' ? await snapshotSqlite() : await snapshotPostgres();
  return { dialect, plaintext };
}

async function writeEncrypted(
  plaintext: Buffer,
  dialect: 'sqlite' | 'postgres',
  safety: boolean
): Promise<BackupInfo> {
  const key = resolveBackupKey();
  const createdAt = Date.now();
  const encrypted = encryptBackup(plaintext, key, {
    dialect,
    createdAt,
    safety,
  });
  const prefix = safety ? 'safety' : 'backup';
  const id = `${prefix}-${stamp(createdAt)}`;
  const filename = `${id}${BACKUP_EXT}`;
  const full = path.join(ensureDir(), filename);
  fs.writeFileSync(full, encrypted);
  (await log()).info(
    { id, bytes: encrypted.length, dialect, safety },
    'wrote encrypted database backup'
  );
  return {
    id,
    filename,
    createdAt,
    size: encrypted.length,
    dialect,
    safety,
    keyFingerprint: backupKeyFingerprint(key),
    keyMatches: true,
  };
}

export function pruneBackups(keep: number): number {
  const all = listBackups();
  const scheduled = all.filter((b) => !b.safety);
  const safety = all.filter((b) => b.safety);
  let removed = 0;
  for (const extra of scheduled.slice(Math.max(0, keep))) {
    fs.rmSync(path.join(backupsDir(), extra.filename), { force: true });
    removed++;
  }
  for (const extra of safety.slice(SAFETY_KEEP)) {
    fs.rmSync(path.join(backupsDir(), extra.filename), { force: true });
    removed++;
  }
  return removed;
}

async function createBackupUnlocked(options?: {
  safety?: boolean;
  keep?: number;
  prune?: boolean;
}): Promise<BackupInfo> {
  cleanupStaging();
  const { dialect, plaintext } = await snapshot();
  const info = await writeEncrypted(plaintext, dialect, !!options?.safety);
  if (options?.prune !== false) {
    const keep = options?.keep ?? (await runtimeBackup()).keep;
    pruneBackups(keep);
  }
  return info;
}

export async function createBackup(options?: {
  safety?: boolean;
  keep?: number;
}): Promise<BackupInfo> {
  return withBackupLock(() => createBackupUnlocked(options));
}

export async function runScheduledBackup(): Promise<BackupRunResult> {
  const backupCfg = await runtimeBackup();
  if (!backupCfg.enabled) {
    return { ok: true, message: 'scheduled backups disabled' };
  }
  try {
    const info = await createBackup({ keep: backupCfg.keep });
    return {
      ok: true,
      message: `wrote ${info.filename}`,
      backup: info,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    (await log()).warn({ err: message }, 'scheduled backup failed');
    return { ok: false, message };
  }
}

async function restoreSqlite(plaintext: Buffer): Promise<void> {
  if (plaintext.subarray(0, 16).toString('utf8') !== 'SQLite format 3\0') {
    throw new Error('Decrypted backup is not a SQLite database');
  }
  const filename = sqliteFilenameFromUri(bootstrap.databaseUri);
  const tmp = path.join(
    path.dirname(filename),
    `.restore-${process.pid}-${Date.now()}.sqlite`
  );
  fs.writeFileSync(tmp, plaintext, { mode: 0o600 });
  await closeDb();
  try {
    // Drop the previous WAL before the replace so a crash cannot replay it
    // onto the restored file. rename is atomic on the same filesystem.
    fs.rmSync(`${filename}-wal`, { force: true });
    fs.rmSync(`${filename}-shm`, { force: true });
    fs.renameSync(tmp, filename);
  } catch (err) {
    await initDb(bootstrap.databaseUri).catch(() => undefined);
    throw err;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  await initDb(bootstrap.databaseUri);
}

async function restorePostgres(plaintext: Buffer): Promise<void> {
  const dump = JSON.parse(plaintext.toString('utf8')) as PgDump;
  if (dump.dialect !== 'postgres' || !dump.tables) {
    throw new Error('Decrypted backup is not a Postgres dump');
  }
  const db = getDb();
  await db.tx(async (tx) => {
    const names = Object.keys(dump.tables).filter((n) =>
      /^[A-Za-z_][A-Za-z0-9_]*$/.test(n)
    );
    if (names.length) {
      await tx.exec(
        `TRUNCATE ${names.map((n) => `"${n}"`).join(', ')} RESTART IDENTITY CASCADE`
      );
    }
    const order = await tableInsertOrder(tx, names);
    for (const name of order) {
      const rows = dump.tables[name] ?? [];
      for (const row of rows) {
        const cols = Object.keys(row);
        if (cols.length === 0) continue;
        const values = cols.map((c) => decodeValue(row[c]));
        const placeholders = cols.map(() => '?').join(', ');
        const colSql = cols.map((c) => `"${c}"`).join(', ');
        await tx.exec(
          `INSERT INTO "${name}" (${colSql}) VALUES (${placeholders})`,
          values
        );
      }
    }
    await resetPostgresSequences(tx, order);
  });
}

function bareTable(name: string): string {
  return name.replace(/"/g, '').split('.').pop() ?? name;
}

async function tableInsertOrder(
  tx: DbDriver,
  names: string[]
): Promise<string[]> {
  const wanted = new Set(names);
  const edges = await tx.query<{ child: string; parent: string }>(
    `SELECT c.conrelid::regclass::text AS child,
            c.confrelid::regclass::text AS parent
       FROM pg_constraint c
       JOIN pg_namespace n ON n.oid = c.connamespace
      WHERE c.contype = 'f' AND n.nspname = 'public'`
  );
  const incoming = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const name of names) {
    incoming.set(name, 0);
    children.set(name, []);
  }
  for (const edge of edges) {
    const child = bareTable(edge.child);
    const parent = bareTable(edge.parent);
    if (!wanted.has(child) || !wanted.has(parent) || child === parent) continue;
    children.get(parent)!.push(child);
    incoming.set(child, (incoming.get(child) ?? 0) + 1);
  }
  const queue = names.filter((n) => (incoming.get(n) ?? 0) === 0);
  const order: string[] = [];
  while (queue.length) {
    const name = queue.shift()!;
    order.push(name);
    for (const child of children.get(name) ?? []) {
      const next = (incoming.get(child) ?? 1) - 1;
      incoming.set(child, next);
      if (next === 0) queue.push(child);
    }
  }
  for (const name of names) {
    if (!order.includes(name)) order.push(name);
  }
  return order;
}

async function resetPostgresSequences(
  tx: DbDriver,
  names: string[]
): Promise<void> {
  for (const name of names) {
    const cols = await tx.query<{ column_name: string; seq: string }>(
      `SELECT a.attname AS column_name,
              pg_get_serial_sequence(format('%I.%I', 'public', ?), a.attname) AS seq
         FROM pg_attribute a
         JOIN pg_class t ON t.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public'
          AND t.relname = ?
          AND a.attnum > 0
          AND NOT a.attisdropped
          AND pg_get_serial_sequence(format('%I.%I', 'public', ?), a.attname) IS NOT NULL`,
      [name, name, name]
    );
    for (const col of cols) {
      if (!col.seq || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(col.column_name))
        continue;
      await tx.exec(
        `SELECT setval(?, COALESCE((SELECT MAX("${col.column_name}") FROM "${name}"), 1), (SELECT MAX("${col.column_name}") FROM "${name}") IS NOT NULL)`,
        [col.seq]
      );
    }
  }
}

export async function restoreBackup(id: string): Promise<{
  restored: BackupInfo;
  safety: BackupInfo;
}> {
  return withBackupLock(async () => {
    cleanupStaging();
    const { data } = readBackupFile(id);
    const key = resolveBackupKey();
    let header: BackupHeader;
    let plaintext: Buffer;
    try {
      ({ header, plaintext } = decryptBackup(data, key));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(message);
    }
    if (header.dialect !== getDb().dialect) {
      throw new Error(
        `This backup is for ${header.dialect}, but this instance uses ${getDb().dialect}`
      );
    }

    const restored: BackupInfo = {
      id,
      filename: `${id}${BACKUP_EXT}`,
      createdAt: header.createdAt,
      size: data.length,
      dialect: header.dialect,
      safety: !!header.safety,
      keyFingerprint: header.keyFingerprint,
      keyMatches: true,
    };

    // Safety copy must not prune the file being restored.
    const safety = await createBackupUnlocked({ safety: true, prune: false });

    try {
      if (header.dialect === 'sqlite') {
        await restoreSqlite(plaintext);
      } else {
        await restorePostgres(plaintext);
      }
      await reloadSettings();
    } catch (err) {
      (await log()).error(
        { err: err instanceof Error ? err.message : String(err) },
        'restore failed; rolling back to the safety copy'
      );
      try {
        const safetyFile = readBackupFile(safety.id);
        const recovered = decryptBackup(safetyFile.data, key);
        if (recovered.header.dialect === 'sqlite') {
          await restoreSqlite(recovered.plaintext);
        } else {
          await restorePostgres(recovered.plaintext);
        }
        await reloadSettings();
      } catch (rollbackErr) {
        const rollbackMessage =
          rollbackErr instanceof Error
            ? rollbackErr.message
            : String(rollbackErr);
        (await log()).error(
          { err: rollbackMessage },
          'safety rollback also failed'
        );
        throw new Error(
          `Restore failed and the safety copy could not be put back: ${rollbackMessage}`
        );
      }
      throw err;
    }

    pruneBackups((await runtimeBackup()).keep);
    (await log()).info(
      { id, safety: safety.id },
      'database restored from backup'
    );
    return { restored, safety };
  });
}

export async function backupStatus(): Promise<{
  keySource: 'BACKUP_ENCRYPTION_KEY' | 'SECRET_KEY';
  keyFingerprint: string;
  directory: string;
  keep: number;
  intervalSeconds: number;
  enabled: boolean;
}> {
  const runtime = await runtimeBackup();
  let keyFingerprint = '';
  try {
    keyFingerprint = backupKeyFingerprint(resolveBackupKey());
  } catch {
    keyFingerprint = '';
  }
  return {
    keySource: backupKeySource(),
    keyFingerprint,
    directory: backupsDir(),
    keep: runtime.keep,
    intervalSeconds: runtime.interval,
    enabled: runtime.enabled,
  };
}
