import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { requireUser, unauthorized } from '@/lib/auth';
import type { AliasRow } from '@/lib/types';

export async function GET(req: Request) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  const rows = db.prepare('SELECT entity_type, entity_id, alias FROM aliases WHERE user_id = ?').all(user.id) as AliasRow[];
  const map = new Map<string, Map<string, string[]>>();
  for (const r of rows) {
    const type = r.entity_type;
    if (!map.has(type)) map.set(type, new Map());
    const inner = map.get(type)!;
    if (!inner.has(r.entity_id)) inner.set(r.entity_id, []);
    inner.get(r.entity_id)!.push(r.alias);
  }
  const out: Record<string, Record<string, string[]>> = {};
  for (const [type, inner] of map) {
    out[type] = Object.fromEntries(inner);
  }
  return NextResponse.json(out);
}

export async function POST(req: Request) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  const body = await req.json();
  const { entity_type, entity_id, alias } = body;
  if (!entity_type || !entity_id || !alias) {
    return NextResponse.json({ error: 'Missing fields' }, { status: 400 });
  }
  db.prepare('INSERT OR IGNORE INTO aliases (user_id, entity_type, entity_id, alias) VALUES (?, ?, ?, ?)').run(user.id, entity_type, entity_id, alias);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  const { searchParams } = new URL(req.url);
  const entity_type = searchParams.get('entity_type');
  const entity_id = searchParams.get('entity_id');
  const alias = searchParams.get('alias');
  if (!entity_type || !entity_id || !alias) {
    return NextResponse.json({ error: 'Missing query params' }, { status: 400 });
  }
  db.prepare('DELETE FROM aliases WHERE user_id = ? AND entity_type = ? AND entity_id = ? AND alias = ?').run(user.id, entity_type, entity_id, alias);
  return NextResponse.json({ ok: true });
}
