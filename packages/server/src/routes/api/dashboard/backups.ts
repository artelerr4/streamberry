import { Router } from 'express';
import {
  backupStatus,
  createBackup,
  createLogger,
  listBackups,
  readBackupFile,
  restoreBackup,
} from '@aiostreams/core';
import { createResponse } from '../../../utils/responses.js';

const router: Router = Router();
const logger = createLogger('dashboard:backups');

function username(req: { user?: { username?: string } }): string {
  return req.user?.username ?? 'admin';
}

function badRequest(res: import('express').Response, message: string) {
  return res.status(400).json(
    createResponse({
      success: false,
      error: { code: 'BAD_REQUEST', message },
    })
  );
}

// GET /dashboard/backups — list encrypted copies and key status (never the key).
router.get('/', async (_req, res, next) => {
  try {
    res.status(200).json(
      createResponse({
        success: true,
        data: { backups: listBackups(), status: await backupStatus() },
      })
    );
  } catch (err) {
    next(err);
  }
});

// POST /dashboard/backups — write a backup now.
router.post('/', async (req, res, next) => {
  try {
    const backup = await createBackup();
    logger.info({ id: backup.id, username: username(req) }, 'manual backup');
    res.status(200).json(createResponse({ success: true, data: { backup } }));
  } catch (err) {
    next(err);
  }
});

// GET /dashboard/backups/:id/download — encrypted file, still encrypted.
router.get('/:id/download', (req, res, next) => {
  try {
    const { filename, data } = readBackupFile(req.params.id);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(data);
  } catch (err) {
    next(err);
  }
});

// POST /dashboard/backups/:id/restore — safety copy, then replace the database.
router.post('/:id/restore', async (req, res, next) => {
  try {
    if ((req.body ?? {}).confirm !== true) {
      return badRequest(
        res,
        'Restore replaces every configuration and requires confirmation.'
      );
    }
    const typed = String((req.body ?? {}).typed ?? '');
    if (typed !== 'RESTORE') {
      return badRequest(res, 'Type RESTORE to confirm.');
    }
    const result = await restoreBackup(req.params.id);
    logger.warn(
      {
        id: req.params.id,
        safety: result.safety.id,
        username: username(req),
      },
      'database restored from backup'
    );
    res.status(200).json(createResponse({ success: true, data: result }));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (
      message.includes('does not match') ||
      message.includes('damaged') ||
      message.includes('not found') ||
      message.includes('Invalid backup') ||
      message.includes('safety copy')
    ) {
      return res.status(400).json(
        createResponse({
          success: false,
          error: { code: 'RESTORE_FAILED', message },
        })
      );
    }
    next(err);
  }
});

export default router;
