import { z } from 'zod';
import { positiveInt, seconds, secondsAllowingDisabled } from './helpers.js';
import type { RuntimeConfigSection } from '../types.js';

/**
 * Background maintenance task schedules and retention.
 *
 * Subsections:
 * - `pruning`: removing inactive users
 * - `backup`: scheduled encrypted database copies
 *
 * (Stream precache/preload behaviour now lives under `resources`; analytics
 * retention has moved to the dedicated `analytics` section.)
 */
export const tasksSchema = {
  pruning: {
    interval: {
      schema: seconds,
      default: 86400,
      label: 'Pruning interval',
      description:
        'How often to run the inactive-user pruning task (accepts e.g. "12h", "1d").',
      env: 'PRUNE_INTERVAL',
      requiresRestart: true,
      secret: false,
      ui: { kind: 'duration' },
    },
    maxDays: {
      schema: secondsAllowingDisabled,
      default: -1,
      label: 'Pruning max days',
      description:
        'Days of inactivity before a user is pruned. Use -1 to disable pruning entirely.',
      env: 'PRUNE_MAX_DAYS',
      requiresRestart: false,
      secret: false,
      ui: { kind: 'number', min: -1 },
    },
  },
  backup: {
    enabled: {
      schema: z.boolean(),
      default: true,
      label: 'Scheduled backups',
      description:
        'When enabled, Thiatro writes an encrypted copy of the database on the backup interval and keeps the configured number of copies.',
      env: 'BACKUP_ENABLED',
      requiresRestart: true,
      secret: false,
    },
    interval: {
      schema: seconds,
      default: 86400,
      label: 'Backup interval',
      description:
        'How often to write a scheduled encrypted database backup (accepts e.g. "12h", "1d"). Default is daily.',
      env: 'BACKUP_INTERVAL',
      requiresRestart: true,
      secret: false,
      ui: { kind: 'duration' },
    },
    keep: {
      schema: positiveInt,
      default: 7,
      label: 'Backups to keep',
      description:
        'How many scheduled encrypted backups to retain. Older scheduled copies are deleted after a successful backup. Safety copies taken before a restore are kept separately.',
      env: 'BACKUP_KEEP',
      requiresRestart: false,
      secret: false,
      ui: { kind: 'number', min: 1, max: 90 },
    },
  },
} as const satisfies RuntimeConfigSection;
