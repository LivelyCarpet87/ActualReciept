import { NextRequest } from 'next/server';
import { randomUUID } from 'crypto';
import db from '@/lib/db';
import { requireUser, unauthorized } from '@/lib/auth';
import { ensureActualWorker } from '@/lib/actualPool';

// Single parse endpoint: parse vs reparse is just body context.
// - pending/running job exists and no corrections → attach SSE to it
// - otherwise (no job, last failed, or corrections provided) → enqueue a new job
// The route never calls the LLM; it polls the DB the worker writes.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  ensureActualWorker(user.id);
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const receipt = db.prepare('SELECT id FROM receipts WHERE id = ? AND user_id = ?').get(id, user.id);
  if (!receipt) return new Response('not found', { status: 404 });

  const corrections = typeof body.corrections === 'string' ? body.corrections : '';
  const customContext = typeof body.customContext === 'string' ? body.customContext : '';
  const active = db
    .prepare(`SELECT id FROM jobs WHERE receipt_id=? AND status IN ('pending','running') ORDER BY created_at DESC LIMIT 1`)
    .get(id) as { id: string } | undefined;

  let jobId: string;
  if (active && !corrections) {
    jobId = active.id; // attach to the in-flight job, don't double-enqueue
  } else {
    jobId = randomUUID();
    const payload: Record<string, unknown> = {};
    if (customContext) payload.customContext = customContext;
    if (corrections) payload.corrections = corrections;
    db.prepare(`INSERT INTO jobs (id, receipt_id, status, attempts, payload, user_id, created_at, updated_at) VALUES (?,?,'pending',0,?,?,?,?)`)
      .run(jobId, id, JSON.stringify(payload), user.id, new Date().toISOString(), new Date().toISOString());
  }
  db.prepare(`UPDATE receipts SET status='parsing' WHERE id=?`).run(id);

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let sentContent = 0;
      let sentReasoning = 0;
      const timer = setInterval(() => {
        const s = db.prepare('SELECT stream_content, reasoning_content FROM model_streams WHERE id = ?').get(jobId) as { stream_content: string | null; reasoning_content: string | null } | undefined;
        const content = s?.stream_content || '';
        const reasoning = s?.reasoning_content || '';
        if (content.length > sentContent) {
          controller.enqueue(enc.encode(`data: ${content.slice(sentContent)}\n\n`));
          sentContent = content.length;
        }
        if (reasoning.length > sentReasoning) {
          controller.enqueue(enc.encode(`event: reasoning\ndata: ${reasoning.slice(sentReasoning)}\n\n`));
          sentReasoning = reasoning.length;
        }
        const job = db.prepare('SELECT status, error FROM jobs WHERE id = ?').get(jobId) as { status: string; error: string | null } | undefined;
        if (job?.status === 'completed' || job?.status === 'failed') {
          clearInterval(timer);
          controller.enqueue(
            enc.encode(job.status === 'completed' ? 'event: done\ndata: end\n\n' : `event: error\ndata: ${job.error}\n\n`)
          );
          controller.close();
        }
      }, 500);
      req.signal.addEventListener('abort', () => clearInterval(timer));
    },
  });

  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' },
  });
}