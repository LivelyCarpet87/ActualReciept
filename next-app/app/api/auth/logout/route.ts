import { NextResponse } from 'next/server';
import { SESSION_COOKIE, clearedSessionCookie, deleteSession, parseCookie } from '@/lib/auth';

export async function POST(req: Request) {
  const token = parseCookie(req.headers.get('cookie'), SESSION_COOKIE);
  if (token) deleteSession(token);
  const res = NextResponse.json({ ok: true });
  res.headers.append('Set-Cookie', clearedSessionCookie());
  return res;
}