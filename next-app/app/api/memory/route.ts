import { NextResponse } from 'next/server';
import { requireUser, unauthorized } from '@/lib/auth';
import { getMemory, setMemory, MEMORY_MAX_CHARS } from '@/lib/memory';

/** Current per-user memory text ('' when learning is off or unused). */
export async function GET(req: Request) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  return NextResponse.json({ memory: getMemory(user.id), max_chars: MEMORY_MAX_CHARS });
}

/** Replace the user's memory text (capped at MEMORY_MAX_CHARS). */
export async function PUT(req: Request) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  const body = (await req.json().catch(() => null)) as { memory?: unknown } | null;
  const memory = typeof body?.memory === 'string' ? body.memory : '';
  setMemory(user.id, memory);
  return NextResponse.json({ ok: true });
}