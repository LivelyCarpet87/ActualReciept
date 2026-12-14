import { NextResponse } from 'next/server';
import db from '@/lib/db';

/**
 * Two-generals human gate. A submission that died mid-flight (`unknown`) or
 * was rejected (`error`) is resolved here by a human: `retry` re-queues it
 * (the worker's atomic claim is the only re-send path), `mark_submitted`
 * records that the transaction landed despite a lost ack, `cancel` closes it
 * without sending. Resolvable states are guarded in SQL so concurrent
 * resolves are harmless.
 */
const RESOLVABLE = "status IN ('unknown','error')";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  const now = new Date().toISOString();
  let changes = 0;
  if (body.action === 'retry') {
    changes = db.prepare(`UPDATE submissions SET status='pending', error=NULL, updated_at=? WHERE id=? AND ${RESOLVABLE}`).run(now, id).changes;
  } else if (body.action === 'mark_submitted') {
    changes = db.prepare(`UPDATE submissions SET status='submitted', parent_id=COALESCE(parent_id,'unknown'), error=NULL, updated_at=? WHERE id=? AND ${RESOLVABLE}`).run(now, id).changes;
    if (changes) {
      const sub = db.prepare('SELECT receipt_id FROM submissions WHERE id = ?').get(id) as { receipt_id: string } | undefined;
      if (sub) db.prepare("UPDATE receipts SET status='archived', retention_delete_at=? WHERE id=?").run(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(), sub.receipt_id);
    }
  } else if (body.action === 'cancel') {
    changes = db.prepare(`UPDATE submissions SET status='cancelled', error=NULL, updated_at=? WHERE id=? AND ${RESOLVABLE}`).run(now, id).changes;
  } else {
    return NextResponse.json({ error: 'action must be retry|mark_submitted|cancel' }, { status: 400 });
  }
  if (!changes) return NextResponse.json({ error: 'submission not resolvable' }, { status: 409 });
  return NextResponse.json({ ok: true });
}