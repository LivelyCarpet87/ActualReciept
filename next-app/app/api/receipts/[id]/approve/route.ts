import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import db from '@/lib/db';
import { getActual } from '@/lib/actual';
import type { ImportOutcome, ImportTxs } from '@/lib/actual';
import type { Parsed, ParsedItem } from '@/lib/parseCommon';

type Agg = ParsedItem & { totalLine: number; totalTax: number; totalDiscount: number; notes: string[] };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = db.prepare('SELECT parsed_data FROM receipts WHERE id = ?').get(id) as { parsed_data: string | null } | undefined;
  if (!row || !row.parsed_data) return NextResponse.json({ error: 'No parsed data' }, { status: 400 });
  const data = JSON.parse(row.parsed_data) as Parsed;
  // Simple post-process: merge same category, build parent + children
  const itemsByCat = new Map<string, Agg>();
  for (const it of data.items || []) {
    const key = `${it.categoryId}`;
    if (!itemsByCat.has(key)) {
      itemsByCat.set(key, { ...it, totalLine: 0, totalTax: 0, totalDiscount: 0, notes: [] });
    }
    const agg = itemsByCat.get(key)!;
    agg.totalLine += it.line_total_cents;
    agg.totalTax += it.tax_cents;
    agg.totalDiscount += it.discount_cents;
    const totalItemCents = it.line_total_cents + it.tax_cents - it.discount_cents;
    const unitPriceCentsAfter = Math.round(totalItemCents / it.qty);
    const unitPriceDisplay = (unitPriceCentsAfter / 100).toFixed(2);
    const qtySuffix = it.qty > 1 ? `x${it.qty}` : '';
    agg.notes.push(`${it.item_name} ${unitPriceDisplay}${qtySuffix}${it.discount_note ? ', '+it.discount_note : ''}`);
  }

  const dryRun = process.env.DRY_RUN === 'true';
  const actual = await getActual();
  // Build transactions per category for import
  const txs: ImportTxs = [];
  for (const [catId, agg] of itemsByCat) {
    const amount = -(agg.totalLine + agg.totalTax - agg.totalDiscount);
    txs.push({
      date: data.transactionDate as string,
      amount,
      account: data.accountId,
      payee: data.payeeId || undefined,
      category: catId,
      notes: agg.notes.join('; ')
    });
  }
  // Add a summary transaction if needed to match total
  const sum = txs.reduce((s, t) => s + (t.amount ?? 0), 0);
  // Ensure total matches data.total_cents
  // If mismatch, adjust first tx
  const diff = -(data.total_cents) - sum;
  if (diff !== 0 && txs.length > 0) {
    const first = txs[0];
    if (first) first.amount = (first.amount ?? 0) + diff;
  }

  const subId = randomUUID();
  const t0 = new Date().toISOString();
  db.prepare('INSERT INTO submissions (id, receipt_id, user_id, status, parent_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(subId, id, null, 'running', null, t0, t0);

  let result: ImportOutcome = { added: [], updated: [] };
  let error: string | null = null;
  try {
    result = await actual.importTransactions(data.accountId, txs, { dryRun });
  } catch (e) {
    console.error('importTransactions error', e);
    error = String(e);
  }
  const now = new Date().toISOString();
  const parentId = error ? null : (dryRun ? 'dry-run' : (result.added?.[0] || 'unknown'));
  db.prepare('UPDATE submissions SET status = ?, parent_id = ?, updated_at = ? WHERE id = ?')
    .run(error ? 'error' : (dryRun ? 'dry_run_submitted' : 'submitted'), parentId, now, subId);
  db.prepare('UPDATE receipts SET status = ?, retention_delete_at = ? WHERE id = ?')
    .run('archived', new Date(Date.now() + 7*24*60*60*1000).toISOString(), id);
  return NextResponse.json({ ok: !error, parentId, dryRun, subId });
}
