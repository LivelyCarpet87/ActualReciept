import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import db from '@/lib/db';

/**
 * Human approval gate. Records a `pending` submission for the actual-worker
 * to drain; this route never talks to the budget server itself, so approval
 * returns immediately and the outcome arrives as a submissions row
 * (pending -> submitting -> submitted/dry_run_submitted/error/unknown).
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = db.prepare('SELECT parsed_data FROM receipts WHERE id = ?').get(id) as { parsed_data: string | null } | undefined;
  if (!row?.parsed_data) return NextResponse.json({ error: 'No parsed data' }, { status: 400 });
  // Idempotent: at most one in-flight submission per receipt.
  const existing = db.prepare("SELECT id FROM submissions WHERE receipt_id = ? AND status IN ('pending','submitting')").get(id) as { id: string } | undefined;
  if (existing) return NextResponse.json({ subId: existing.id });
  const subId = randomUUID();
  const t0 = new Date().toISOString();
  db.prepare('INSERT INTO submissions (id, receipt_id, user_id, status, parent_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(subId, id, null, 'pending', null, t0, t0);
  return NextResponse.json({ subId });
}