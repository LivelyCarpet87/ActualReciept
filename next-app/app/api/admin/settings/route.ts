import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { SYSTEM_SETTING_KEYS, setSystemSetting, systemSettings, type SystemSettingKey } from '@/lib/settings';

/** Admin-controlled system flags: registration_password, registration_oidc,
 *  password_login. Values are 'true'/'false'. */
export async function GET(req: Request) {
  if (!requireAdmin(req)) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  return NextResponse.json(systemSettings());
}

export async function PUT(req: Request) {
  if (!requireAdmin(req)) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'JSON object expected' }, { status: 400 });
  for (const [key, value] of Object.entries(body)) {
    if (!SYSTEM_SETTING_KEYS.includes(key as SystemSettingKey)) continue;
    setSystemSetting(key as SystemSettingKey, value === true || value === 'true' ? 'true' : 'false');
  }
  return NextResponse.json(systemSettings());
}