import db from '@/lib/db';
import { requireUser, unauthorized } from '@/lib/auth';

export async function GET(req: Request) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  // total_cents prefers the human-edited proposal over the raw parse when present.
  const rows = db
    .prepare(
      `SELECT id, filename, uploaded_at, status, merchant, date,
              COALESCE(
                json_extract(NULLIF(edited_data, ''), '$.total_cents'),
                json_extract(parsed_data, '$.total_cents')
              ) AS total_cents
       FROM receipts WHERE user_id = ? ORDER BY uploaded_at DESC`,
    )
    .all(user.id);
  return Response.json(rows);
}
