import db from '@/lib/db';
import { requireUser, unauthorized } from '@/lib/auth';
import type { ReceiptDetail } from '@/lib/types';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  const row = db.prepare(`
    SELECT r.id, r.filename, r.status, r.parsed_data, r.merchant, r.date, r.path,
           (SELECT reasoning_content FROM model_streams WHERE receipt_id = r.id ORDER BY updated_at DESC LIMIT 1) AS reasoning_content,
          (SELECT error FROM jobs WHERE receipt_id = r.id ORDER BY updated_at DESC LIMIT 1) AS last_error,
          (SELECT attempts FROM jobs WHERE receipt_id = r.id ORDER BY updated_at DESC LIMIT 1) AS last_attempts,
          (SELECT json_group_array(json_object('id', s.id, 'status', s.status, 'parent_id', s.parent_id, 'error', s.error))
             FROM submissions s WHERE s.receipt_id = r.id) AS submissions
    FROM receipts r WHERE r.id = ? AND r.user_id = ?
  `).get(id, user.id) as ReceiptDetail | undefined;
  if (!row) return new Response('Not found', { status: 404 });
  const detail = row as ReceiptDetail & { submissions: string | null };
  return Response.json({ ...detail, submissions: detail.submissions ? JSON.parse(detail.submissions) : [] });
}
