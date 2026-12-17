import { NextResponse } from 'next/server';
import { createUser, findUserByEmail, isFirstUser, newSession, sessionCookie } from '@/lib/auth';
import { getSystemSetting } from '@/lib/settings';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (getSystemSetting('registration_password') !== 'true') {
    return NextResponse.json({ error: 'Registration is disabled' }, { status: 403 });
  }
  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  if (!EMAIL_RE.test(email)) return NextResponse.json({ error: 'Invalid email address' }, { status: 400 });
  if (password.length < 8) return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 });
  if (findUserByEmail(email)) return NextResponse.json({ error: 'Email already registered' }, { status: 409 });
  // The first account to register bootstraps the admin role.
  let user;
  try {
    user = createUser(email, password, isFirstUser());
  } catch {
    return NextResponse.json({ error: 'Email already registered' }, { status: 409 });
  }
  const res = NextResponse.json({ id: user.id, email: user.email });
  res.headers.append('Set-Cookie', sessionCookie(newSession(user.id)));
  return res;
}