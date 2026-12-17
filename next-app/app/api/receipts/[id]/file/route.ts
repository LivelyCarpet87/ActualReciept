import db, { resolveUpload } from '@/lib/db';
import { requireUser, unauthorized } from '@/lib/auth';
import { readFile } from 'fs/promises';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  const row = db.prepare('SELECT path, filename FROM receipts WHERE id = ? AND user_id = ?').get(id, user.id) as { path: string; filename: string | null } | undefined;
  if (!row) return new Response('Not found', { status: 404 });
  try {
    const buffer = await readFile(resolveUpload(row.path));
    const ext = (row.filename || '').split('.').pop()?.toLowerCase();
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    return new Response(buffer, {
      headers: { 'Content-Type': mime, 'Cache-Control': 'public, max-age=31536000' }
    });
  } catch {
    return new Response('File not found', { status: 404 });
  }
}
