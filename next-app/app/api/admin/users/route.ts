import { NextResponse } from 'next/server';
import { createUser, requireAdmin } from '@/lib/auth';
import db from '@/lib/db';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Admin user directory. GET lists accounts; POST creates one directly
 *  (admin-provisioned users bypass the registration flags by design). */
export async function GET(req: Request) {
  if (!requireAdmin(req)) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  const users = db.prepare('SELECT id, email, is_admin, created_at FROM users ORDER BY created_at').all();
  return NextResponse.json({ users });
}

export async function POST(req: Request) {
  if (!requireAdmin(req)) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { email?: string; password?: string; is_admin?: boolean } | null;
  const email = String(body?.email ?? '').trim().toLowerCase();
  const password = String(body?.password ?? '');
  if (!EMAIL_RE.test(email)) return NextResponse.json({ error: 'Invalid email address' }, { status: 400 });
  if (password.length < 8) return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 });
  try {
    const user = createUser(email, password, Boolean(body?.is_admin));
    return NextResponse.json({ id: user.id, email: user.email }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Email already registered' }, { status: 409 });
  }
}