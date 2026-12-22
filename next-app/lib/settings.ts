/**
 * App settings: SQLite key/value rows, with env vars as fallback and built-in
 * defaults last. The settings UI writes here; env files stay the headless path.
 */
import db from './db.ts';

export type SettingKey =
  | 'openai_base_url'
  | 'openai_api_key'
  | 'openai_model'
  | 'actual_server_url'
  | 'actual_session_token'
  | 'actual_sync_password'
  | 'actual_sync_user'
  | 'dry_run'
  | 'sync_interval_minutes'
  | 'learning';

export const SETTING_KEYS: SettingKey[] = [
  'openai_base_url',
  'openai_api_key',
  'openai_model',
  'actual_server_url',
  'actual_session_token',
  'actual_sync_password',
  'actual_sync_user',
  'dry_run',
  'sync_interval_minutes',
  'learning',
];


const ENV_NAMES: Record<SettingKey, string> = {
  openai_base_url: 'OPENAI_COMPATIBLE_BASE_URL',
  openai_api_key: 'OPENAI_COMPATIBLE_API_KEY',
  openai_model: 'OPENAI_COMPATIBLE_MODEL',
  actual_server_url: 'ACTUAL_SERVER_URL',
  actual_session_token: 'ACTUAL_SESSION_TOKEN',
  actual_sync_password: 'ACTUAL_SYNC_PASSWORD',
  actual_sync_user: 'ACTUAL_SYNC_USER',
  dry_run: 'DRY_RUN',
  sync_interval_minutes: 'ACTUAL_SYNC_INTERVAL_MINUTES',
  learning: 'LEARNING',
};

const DEFAULTS: Partial<Record<SettingKey, string>> = {
  // Empty base URL = "configure your provider on the settings page" (the models
  // route returns an error and the UI prompts for one). Never ship a real
  // endpoint here; it belongs in .env.local or the per-user settings row.
  openai_base_url: '',
  openai_model: '',
  openai_api_key: '',
  sync_interval_minutes: '5',
  learning: 'false',
};

/** System-wide settings: admin-controlled flags plus the OIDC provider config.
 *  OIDC keys are *locked* when the corresponding env var is set: the env wins
 *  and the admin UI shows them read-only (see oidcConfigLocked). */
export type SystemSettingKey = 'registration_password' | 'registration_oidc' | 'password_login' | 'oidc_login' | 'oidc_discovery_url' | 'oidc_client_id' | 'oidc_client_secret' | 'oidc_admin_group';
export const SYSTEM_SETTING_KEYS: SystemSettingKey[] = ['registration_password', 'registration_oidc', 'password_login', 'oidc_login', 'oidc_discovery_url', 'oidc_client_id', 'oidc_client_secret', 'oidc_admin_group'];
const SYSTEM_DEFAULTS: Record<SystemSettingKey, string> = {
  registration_password: 'true',
  registration_oidc: 'true',
  password_login: 'true',
  oidc_login: 'true',
  oidc_discovery_url: '',
  oidc_client_id: '',
  oidc_client_secret: '',
  oidc_admin_group: '',
};

/** Env var that locks each OIDC system setting, if set. A locked value cannot
 *  be changed from the admin UI; the env value wins at read time. */
const OIDC_ENV_LOCKS: Partial<Record<SystemSettingKey, string>> = {
  oidc_discovery_url: 'OIDC_DISCOVERY_URL',
  oidc_client_id: 'OIDC_CLIENT_ID',
  oidc_client_secret: 'OIDC_CLIENT_SECRET',
  oidc_admin_group: 'OIDC_ADMIN_GROUP',
};

/** Keys whose value is forced by an env var (read-only in the admin UI). */
export function oidcConfigLocked(key: SystemSettingKey): boolean {
  return !!OIDC_ENV_LOCKS[key] && !!process.env[OIDC_ENV_LOCKS[key]!];
}

/** System-wide setting, admin-controlled; OIDC keys are env-locked when the
 *  corresponding env var is set (env wins over the DB row). */
export function getSystemSetting(key: SystemSettingKey): string {
  if (oidcConfigLocked(key)) return process.env[OIDC_ENV_LOCKS[key]!]!;
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? SYSTEM_DEFAULTS[key];
}

export function setSystemSetting(key: SystemSettingKey, value: string): void {
  if (oidcConfigLocked(key)) throw new Error(`locked by env (${OIDC_ENV_LOCKS[key]})`);
  db.prepare('INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

/** All system settings plus which OIDC keys are env-locked (for the UI). */
export function systemSettings(): Record<SystemSettingKey, string> {
  const out = {} as Record<SystemSettingKey, string>;
  for (const key of SYSTEM_SETTING_KEYS) out[key] = getSystemSetting(key);
  return out;
}

export function systemSettingsLocked(): Record<SystemSettingKey, boolean> {
  const out = {} as Record<SystemSettingKey, boolean>;
  for (const key of SYSTEM_SETTING_KEYS) out[key] = oidcConfigLocked(key);
  return out;
}

/** Per-user settings row, falling back to env then built-in defaults. */
export function getSetting(userId: string | null, key: SettingKey): string {
  if (userId) {
    const row = db.prepare('SELECT value FROM settings WHERE user_id = ? AND key = ?').get(userId, key) as { value: string } | undefined;
    if (row) return row.value;
  }
  return process.env[ENV_NAMES[key]] || DEFAULTS[key] || '';
}

export function setSetting(userId: string, key: SettingKey, value: string): void {
  db.prepare('INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value').run(userId, key, value);
}

export function allSettings(userId: string): Record<SettingKey, string> {
  const out = {} as Record<SettingKey, string>;
  for (const key of SETTING_KEYS) out[key] = getSetting(userId, key);
  return out;
}