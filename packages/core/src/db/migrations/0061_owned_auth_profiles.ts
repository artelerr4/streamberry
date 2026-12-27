import type { Migration } from './types.js';

/**
 * Owned accounts, family profiles, device sessions and TV activation codes.
 *
 * `persona_key` is the same partition `watch_state.persona` already uses.
 * The empty string stays reserved for the legacy primary profile, so every
 * Continue Watching, history and watchlist row already stored under `''`
 * remains attached to that profile.
 */
const ddl = (big: string) => `
      CREATE TABLE IF NOT EXISTS app_accounts (
        id                   TEXT PRIMARY KEY,
        username             TEXT NOT NULL,
        password_hash        TEXT NOT NULL,
        role                 TEXT NOT NULL,
        config_uuid          TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
        encrypted_password   TEXT NOT NULL,
        created_at           ${big} NOT NULL,
        updated_at           ${big} NOT NULL,
        CHECK (role IN ('owner', 'member')),
        CHECK (length(username) BETWEEN 1 AND 64 AND trim(username) = username)
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_app_accounts_username
        ON app_accounts (username);

      CREATE INDEX IF NOT EXISTS idx_app_accounts_config_uuid
        ON app_accounts (config_uuid);

      CREATE TABLE IF NOT EXISTS app_profiles (
        id                    TEXT PRIMARY KEY,
        account_id            TEXT NOT NULL REFERENCES app_accounts(id) ON DELETE CASCADE,
        name                  TEXT NOT NULL,
        persona_key           TEXT NOT NULL,
        audio_languages       TEXT NOT NULL DEFAULT '["eng","spa"]',
        subtitle_languages    TEXT NOT NULL DEFAULT '["eng","spa"]',
        subtitle_mode         TEXT NOT NULL DEFAULT 'Default',
        avatar                TEXT,
        color                 TEXT,
        pin_hash              TEXT,
        auto_skip_picker      INTEGER NOT NULL DEFAULT 0,
        created_at            ${big} NOT NULL,
        updated_at            ${big} NOT NULL,
        CHECK (length(name) BETWEEN 1 AND 32 AND trim(name) = name),
        CHECK (persona_key = '' OR (length(persona_key) BETWEEN 1 AND 32))
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_app_profiles_account_persona
        ON app_profiles (account_id, persona_key);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_app_profiles_account_name
        ON app_profiles (account_id, name);

      CREATE TABLE IF NOT EXISTS device_tokens (
        id                  TEXT PRIMARY KEY,
        account_id          TEXT NOT NULL REFERENCES app_accounts(id) ON DELETE CASCADE,
        token_hash          TEXT NOT NULL,
        device_name         TEXT NOT NULL,
        client_type         TEXT NOT NULL,
        active_profile_id   TEXT REFERENCES app_profiles(id) ON DELETE SET NULL,
        last_seen_at        ${big} NOT NULL,
        revoked_at          ${big},
        created_at          ${big} NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_device_tokens_hash
        ON device_tokens (token_hash);

      CREATE INDEX IF NOT EXISTS idx_device_tokens_account
        ON device_tokens (account_id, revoked_at);

      CREATE TABLE IF NOT EXISTS device_activation_codes (
        id                      TEXT PRIMARY KEY,
        code                    TEXT NOT NULL,
        poll_secret_hash        TEXT NOT NULL,
        device_name             TEXT NOT NULL,
        client_type             TEXT NOT NULL,
        expires_at              ${big} NOT NULL,
        consumed_at             ${big},
        approved_account_id     TEXT REFERENCES app_accounts(id) ON DELETE SET NULL,
        approved_profile_id     TEXT REFERENCES app_profiles(id) ON DELETE SET NULL,
        issued_token            TEXT,
        created_at              ${big} NOT NULL,
        CHECK (length(code) = 6)
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_device_activation_codes_code
        ON device_activation_codes (code);

      CREATE INDEX IF NOT EXISTS idx_device_activation_codes_expires
        ON device_activation_codes (expires_at);
`;

export const ownedAuthProfiles: Migration = {
  id: 61,
  name: 'owned_auth_profiles',
  up: { sqlite: ddl('INTEGER'), postgres: ddl('BIGINT') },
};
