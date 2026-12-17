import { NextRequest } from 'next/server';
import { enqueueCommand, readSyncStatus, recentCommands } from '@/lib/db';
import { requireUser, unauthorized } from '@/lib/auth';
import { ensureActualWorker } from '@/lib/actualPool';

/**
 * Sync control plane for the budget worker.
 *
 * GET reports the last observed sync outcome plus recent commands; POST queues
 * a command (resync reconciles local↔server, reset discards the local cache
 * and re-downloads from the authoritative server). The worker polls the
 * commands table and writes results back into sync_status / commands.
 */
export async function GET(req: Request) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  return Response.json({ ...readSyncStatus(user.id), commands: recentCommands(user.id) });
}

export async function POST(req: NextRequest) {
  const user = requireUser(req);
  if (!user) return unauthorized();
  const body = await req.json().catch(() => ({}));
  const action = body?.action;
  if (action !== 'resync' && action !== 'reset') {
    return Response.json({ error: 'action must be resync or reset' }, { status: 400 });
  }
  ensureActualWorker(user.id);
  return Response.json({ ok: true, id: enqueueCommand(action, user.id) }, { status: 202 });
}