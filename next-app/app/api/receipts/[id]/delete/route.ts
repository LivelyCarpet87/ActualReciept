import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { unlink } from 'fs/promises';
import { requireUser, unauthorized } from '@/lib/auth';

type Receipt = { path: string };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  const row = db.prepare('SELECT path FROM receipts WHERE id = ? AND user_id = ?').get(id, user.id) as Receipt | undefined;
  if (row?.path) {
    // Uploads are content-addressed per user; the file on disk may still be
    // referenced by another user's identical upload. Only unlink when this
    // was the last reference.
    const stillUsed = db.prepare('SELECT 1 FROM receipts WHERE path = ? AND id != ?').get(row.path, id);
    if (!stillUsed) { try { await unlink(row.path); } catch {} }
  }
  db.transaction(() => {
    db.prepare('DELETE FROM jobs WHERE receipt_id = ?').run(id);
    db.prepare('DELETE FROM model_streams WHERE receipt_id = ?').run(id);
    db.prepare('DELETE FROM submissions WHERE receipt_id = ?').run(id);
    db.prepare('DELETE FROM receipts WHERE id = ?').run(id);
  })();
  return NextResponse.json({ ok: true });
}
