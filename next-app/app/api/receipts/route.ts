import db from '@/lib/db';

export async function GET() {
  // total_cents prefers the human-edited proposal over the raw parse when present.
  const rows = db
    .prepare(
      `SELECT id, filename, uploaded_at, status, merchant, date,
              COALESCE(
                json_extract(NULLIF(edited_data, ''), '$.total_cents'),
                json_extract(parsed_data, '$.total_cents')
              ) AS total_cents
       FROM receipts ORDER BY uploaded_at DESC`,
    )
    .all();
  return Response.json(rows);
}
