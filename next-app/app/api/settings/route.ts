import { NextResponse } from 'next/server';
import { SETTING_KEYS, allSettings, setSetting, type SettingKey } from '@/lib/settings';
import { requireUser, unauthorized } from '@/lib/auth';

export async function GET(req: Request) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  return NextResponse.json(allSettings(user.id));
}

/** Upsert settings; changing an Actual credential restarts the budget worker. */
export async function PUT(req: Request) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'JSON object expected' }, { status: 400 });
  for (const [key, value] of Object.entries(body)) {
    if (!SETTING_KEYS.includes(key as SettingKey)) continue;
    setSetting(user.id, key as SettingKey, String(value ?? ''));
  }
  // The actual worker watches the settings table itself and reconnects on change.
  return NextResponse.json({ ok: true, settings: allSettings(user.id) });
}