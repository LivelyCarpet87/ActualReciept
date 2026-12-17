import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';

export async function GET(req: Request) {
  const user = requireUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ id: user.id, email: user.email, is_admin: user.is_admin });
}