// Parse worker: the sole LLM executor, a standalone OS process started by the
// server (instrumentation.ts). Claims are atomic UPDATE...RETURNING guarded on
// assigned_worker IS NULL, so any number of workers is safe and nobody steals
// in-flight work; a dead worker's jobs are recovered via stale heartbeat.
import { randomUUID } from 'crypto';
import { readFile } from 'fs/promises';
import sharp from 'sharp';
import db, { claimNext, recoverOrphans, resolveUpload } from '../lib/db.ts';
import { getBudgetContext } from '../lib/context.ts';
import { buildSystemPrompt, validateParsed, parseFailure } from '../lib/parseCommon.ts';
import { createParseStream } from '../lib/parseStream.ts';

const UID = `${process.pid}:${randomUUID().slice(0, 8)}`;
const POLL_MS = 3000;
const FLUSH_MS = 250;
const MAX_RETRIES = 3;
const BATCH = 5;

const ts = () => new Date().toISOString();

function heartbeat(jobId) {
  db.prepare(`UPDATE jobs SET updated_at=? WHERE id=? AND assigned_worker=?`).run(ts(), jobId, UID);
}

function upsertStream(jobId, receiptId, content, reasoning) {
  db.prepare(
    `INSERT INTO model_streams (id, receipt_id, stream_content, reasoning_content, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET stream_content=excluded.stream_content, reasoning_content=excluded.reasoning_content, updated_at=excluded.updated_at`
  ).run(jobId, receiptId, content, reasoning, ts(), ts());
}

// Failure path: re-enqueue with the error as feedback for the next attempt,
// or park the job failed once attempts are exhausted.
function failJob(jobId, error) {
  const job = db.prepare(`SELECT attempts, payload FROM jobs WHERE id=?`).get(jobId);
  const attempts = (job?.attempts ?? 0) + 1;
  const payload = job?.payload ? JSON.parse(job.payload) : {};
  payload.lastError = String(error);
  if (attempts <= MAX_RETRIES) {
    db.prepare(
      `UPDATE jobs SET status='pending', assigned_worker=NULL, attempts=?, error=?, payload=?, updated_at=?
       WHERE id=? AND status='running' AND assigned_worker=?`
    ).run(attempts, String(error), JSON.stringify(payload), ts(), jobId, UID);
  } else {
    db.prepare(
      `UPDATE jobs SET status='failed', attempts=?, error=?, updated_at=? WHERE id=? AND status='running' AND assigned_worker=?`
    ).run(attempts, String(error), ts(), jobId, UID);
  }
  return attempts > MAX_RETRIES;
}

async function processJob(job) {
  const { id, receipt_id } = job;
  const userId = job.user_id ?? null;
  const data = job.payload ? JSON.parse(job.payload) : {};
  let content = '';
  let reasoning = '';
  let lastFlush = 0;
  const hb = setInterval(() => heartbeat(id), FLUSH_MS);
  try {
    const row = db.prepare(`SELECT path, parsed_data FROM receipts WHERE id = ?`).get(receipt_id);
    if (!row) throw new Error(`receipt ${receipt_id} missing`);
    const buf = await readFile(resolveUpload(row.path));
    // rotate() applies EXIF orientation (phone photos ship rotated) before resize.
    const resized = await sharp(buf).rotate().resize({ width: 1900, height: 1900, fit: 'inside' }).jpeg({ quality: 85 }).toBuffer();
    const b64 = resized.toString('base64');
    const ctx = await getBudgetContext(userId);
    if (!ctx.accounts?.length || !ctx.categories?.length) throw new Error('ActualBudget context unavailable');

    const notes = [];
    if (data.customContext) notes.push(`Additional context from user:\n${data.customContext}`);
    if (data.corrections) notes.push(`User corrections: ${data.corrections}`);
    if (data.lastError) notes.push(`Previous attempt failed: ${data.lastError}`);
    if (row.parsed_data) notes.push(`Previous attempt: ${row.parsed_data}`);
    const messages = [
      {
        role: 'user',
        content: [
          { type: 'text', text: `Extract receipt data as JSON.${notes.length ? '\n\n' + notes.join('\n\n') : ''}` },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}`, detail: 'auto' } },
        ],
      },
    ];

    db.prepare(`UPDATE receipts SET status='parsing' WHERE id=?`).run(receipt_id);
    for await (const ev of createParseStream({ systemPrompt: buildSystemPrompt(ctx), messages, ctx, userId })) {
      if (ev.type === 'data') content += ev.data;
      if (ev.type === 'reasoning') reasoning += ev.data;
      // Throttled progress persistence doubles as the liveness heartbeat.
      const now = Date.now();
      if (now - lastFlush >= FLUSH_MS) {
        lastFlush = now;
        upsertStream(id, receipt_id, content, reasoning);
        heartbeat(id);
      }
    }

    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON found');
    const parsed = JSON.parse(jsonMatch[0]);
    const failure = parseFailure(parsed);
    if (failure) throw new Error(failure);
    if (!validateParsed(parsed)) throw new Error('Invalid parsed output');

    upsertStream(id, receipt_id, content, reasoning);
    db.transaction(() => {
      db.prepare(`UPDATE receipts SET status='parsed', parsed_data=?, merchant=?, date=? WHERE id=?`)
        .run(JSON.stringify(parsed), parsed.transaction_description || null, parsed.transactionDate || null, receipt_id);
      db.prepare(`UPDATE jobs SET status='completed', error=NULL, updated_at=? WHERE id=? AND status='running' AND assigned_worker=?`)
        .run(ts(), id, UID);
    })();
    console.log(`[parse-worker] ${UID} job ${id} completed for receipt ${receipt_id}`);
  } catch (e) {
    console.error(`[parse-worker] ${UID} job ${id} failed:`, e);
    if (/context unavailable/.test(String(e?.message ?? e))) {
      // Precondition, not an LLM error: the user's Actual context has not been
      // pushed by their worker yet. Re-queue without burning a retry.
      db.prepare(`UPDATE jobs SET status='pending', assigned_worker=NULL, updated_at=? WHERE id=? AND status='running' AND assigned_worker=?`)
        .run(ts(), id, UID);
    } else {
      const terminal = failJob(id, e);
      if (terminal) db.prepare(`UPDATE receipts SET status='failed' WHERE id=?`).run(receipt_id);
    }
  } finally {
    clearInterval(hb);
  }
}

async function poll() {
  for (let i = 0; i < BATCH; i++) {
    const claimed = claimNext(UID);
    if (!claimed) break;
    await processJob(claimed);
  }
}

recoverOrphans();
console.log(`[parse-worker] ${UID} started`);
// A dead worker's in-flight jobs stay 'running' forever unless someone re-queues
// them; the heartbeat keeps live jobs fresh, so stale recovery is safe here.
setInterval(() => {
  try {
    const n = recoverOrphans();
    if (n) console.log(`[parse-worker] ${UID} recovered ${n} orphan job(s)`);
  } catch (e) {
    console.error(`[parse-worker] ${UID} recover error`, e);
  }
}, 30000);

// Child of a fork(): exit with the spawner instead of being orphaned.
process.on('disconnect', () => process.exit(0));
poll();
setInterval(poll, POLL_MS);