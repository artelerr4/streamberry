import type { Migration } from './types.js';

/** The profile PIN a device last unlocked, so a PIN change signs that device out. */
const ddl = `
      ALTER TABLE device_tokens ADD COLUMN unlocked_lock_tag TEXT NOT NULL DEFAULT '';
`;

export const deviceLockTag: Migration = {
  id: 63,
  name: 'device_lock_tag',
  up: { sqlite: ddl, postgres: ddl },
};
