import { NextResponse } from 'next/server';
import { findUserByEmail, newSession, sessionCookie, verifyPassword } from '@/lib/auth';
import { getSystemSetting } from '@/lib/settings';

export async function POST(req: Request) {
  if (getSystemSetting('password_login') !== 'true') {
    return NextResponse.json({ error: 'Password login is disabled' }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  const row = findUserByEmail(email);
  // Same error text for unknown email and wrong password: no user enumeration.
  if (!row || !verifyPassword(password, row.password_hash)) {
    return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
  }
  const res = NextResponse.json({ id: row.id, email: row.email });
  res.headers.append('Set-Cookie', sessionCookie(newSession(row.id)));
  return res;
}