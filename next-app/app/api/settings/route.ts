import { NextResponse } from 'next/server';
import { ACTUAL_KEYS, SETTING_KEYS, allSettings, setSetting, type SettingKey } from '@/lib/settings';
import { restartActualWorker } from '@/lib/actualCache';

export async function GET() {
  return NextResponse.json(allSettings());
}

/** Upsert settings; changing an Actual credential restarts the budget worker. */
export async function PUT(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'JSON object expected' }, { status: 400 });
  let actualChanged = false;
  for (const [key, value] of Object.entries(body)) {
    if (!SETTING_KEYS.includes(key as SettingKey)) continue;
    setSetting(key as SettingKey, String(value ?? ''));
    if (ACTUAL_KEYS.includes(key as SettingKey)) actualChanged = true;
  }
  if (actualChanged) restartActualWorker();
  return NextResponse.json({ ok: true, settings: allSettings() });
}