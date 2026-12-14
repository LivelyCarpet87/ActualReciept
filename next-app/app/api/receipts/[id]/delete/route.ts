import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { unlink } from 'fs/promises';

type Receipt = { path: string };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = db.prepare('SELECT path FROM receipts WHERE id = ?').get(id) as Receipt | undefined;
  if (row?.path) {
    try { await unlink(row.path); } catch {}
  }
  db.transaction(() => {
    db.prepare('DELETE FROM jobs WHERE receipt_id = ?').run(id);
    db.prepare('DELETE FROM model_streams WHERE receipt_id = ?').run(id);
    db.prepare('DELETE FROM submissions WHERE receipt_id = ?').run(id);
    db.prepare('DELETE FROM receipts WHERE id = ?').run(id);
  })();
  return NextResponse.json({ ok: true });
}
