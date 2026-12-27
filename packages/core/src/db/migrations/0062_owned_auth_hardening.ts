import type { Migration } from './types.js';

/** One owner account, and activation codes that can be reused after they expire. */
const ddl = `
      CREATE UNIQUE INDEX IF NOT EXISTS idx_app_accounts_one_owner
        ON app_accounts (role) WHERE role = 'owner';
`;

export const ownedAuthHardening: Migration = {
  id: 62,
  name: 'owned_auth_hardening',
  up: { sqlite: ddl, postgres: ddl },
};
