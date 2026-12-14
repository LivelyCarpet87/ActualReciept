import db from '@/lib/db';
import { readFile } from 'fs/promises';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = db.prepare('SELECT path, filename FROM receipts WHERE id = ?').get(id) as { path: string; filename: string | null } | undefined;
  if (!row) return new Response('Not found', { status: 404 });
  try {
    const buffer = await readFile(row.path);
    const ext = (row.filename || '').split('.').pop()?.toLowerCase();
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    return new Response(buffer, {
      headers: { 'Content-Type': mime, 'Cache-Control': 'public, max-age=31536000' }
    });
  } catch {
    return new Response('File not found', { status: 404 });
  }
}
