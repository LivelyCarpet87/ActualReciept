import { NextRequest, NextResponse } from 'next/server';
import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { createHash, randomUUID } from 'crypto';
import db from '@/lib/db';
import { requireUser, unauthorized } from '@/lib/auth';

export async function POST(req: NextRequest) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  const form = await req.formData();
  const file = form.get('file') as File | null;
  if (!file) {
    console.error('Upload failed: No file found in FormData');
    return NextResponse.json({ error: 'No file' }, { status: 400 });
  }
  const buf = Buffer.from(await file.arrayBuffer());
  const hash = createHash('sha256').update(buf).digest('hex');
  // Per-user content hash: two users uploading identical bytes get separate
  // rows, so isolation never depends on who uploaded first.
  const id = createHash('sha256').update(`${user.id}:${hash}`).digest('hex');
  // '1' enqueues a vision-model parse job; anything else stores the image only.
  const parseWanted = form.get('parse') === '1';
  const existing = db.prepare('SELECT id FROM receipts WHERE id = ? AND user_id = ?').get(id, user.id);
  if (existing) {
    return NextResponse.json({ receiptId: id, existing: true });
  }
  const uploadDir = join(process.cwd(), 'data', 'uploads');
  await mkdir(uploadDir, { recursive: true });
  const ext = file.name.split('.').pop() || 'jpg';
  const filename = `${id}.${ext}`;
  const path = join(uploadDir, filename);
  await writeFile(path, buf);
  const now = new Date().toISOString();
  // Store the path relative to the data dir: rows must stay readable from
  // any host/container (cwd differs between them).
  db.prepare('INSERT INTO receipts (id, filename, path, uploaded_at, status, user_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, filename, join('uploads', filename), now, 'uploaded', user.id);
  if (!parseWanted) return NextResponse.json({ receiptId: id });
  const jobId = randomUUID();
  db.prepare('INSERT INTO jobs (id, receipt_id, status, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)').run(jobId, id, 'pending', now, now, user.id);
  return NextResponse.json({ receiptId: id, jobId });
}
