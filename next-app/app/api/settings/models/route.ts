import { NextResponse } from 'next/server';
import { getSetting } from '@/lib/settings';
import { requireUser, unauthorized } from '@/lib/auth';

/** Lists model ids from the configured OpenAI-compatible provider (/v1/models). */
export async function GET(req: Request) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  const base = getSetting(user.id, 'openai_base_url').replace(/\/+$/, '');
  const apiKey = getSetting(user.id, 'openai_api_key');
  if (!base) return NextResponse.json({ models: [], error: 'no provider URL configured' });
  try {
    const res = await fetch(`${base}/models`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return NextResponse.json({ models: [], error: `provider returned ${res.status}` });
    const data = (await res.json()) as { data?: { id?: string }[] };
    const models = (data.data || [])
      .map((m) => m.id)
      .filter((id): id is string => !!id)
      .sort();
    return NextResponse.json({ models });
  } catch (e) {
    return NextResponse.json({ models: [], error: e instanceof Error ? e.message : String(e) });
  }
}