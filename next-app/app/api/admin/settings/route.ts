import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { SYSTEM_SETTING_KEYS, oidcConfigLocked, setSystemSetting, systemSettings, systemSettingsLocked, type SystemSettingKey } from '@/lib/settings';

/** Admin-controlled system settings: access flags (registration_password,
 *  registration_oidc, password_login, oidc_login) and the OIDC provider config
 *  (oidc_issuer, oidc_client_id, oidc_client_secret, oidc_admin_group).
 *  OIDC keys locked by an env var are read-only: the env value wins. */
export async function GET(req: Request) {
  if (!requireAdmin(req)) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  const values = systemSettings();
  const locked = systemSettingsLocked();
  return NextResponse.json({ values, locked });
}

export async function PUT(req: Request) {
  if (!requireAdmin(req)) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'JSON object expected' }, { status: 400 });
  for (const [key, value] of Object.entries(body)) {
    if (!SYSTEM_SETTING_KEYS.includes(key as SystemSettingKey)) continue;
    if (oidcConfigLocked(key as SystemSettingKey)) continue; // env-locked: ignore silently
    if (key === 'oidc_client_secret') {
      setSystemSetting(key as SystemSettingKey, String(value ?? ''));
      continue;
    }
    setSystemSetting(key as SystemSettingKey, value === true || value === 'true' ? 'true' : 'false');
  }
  return NextResponse.json({ values: systemSettings(), locked: systemSettingsLocked() });
}