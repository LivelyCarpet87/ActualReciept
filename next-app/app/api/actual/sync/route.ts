import { NextRequest } from 'next/server';
import { enqueueCommand, readSyncStatus, recentCommands } from '@/lib/db';

/**
 * Sync control plane for the budget worker.
 *
 * GET reports the last observed sync outcome plus recent commands; POST queues
 * a command (resync reconciles local↔server, reset discards the local cache
 * and re-downloads from the authoritative server). The worker polls the
 * commands table and writes results back into sync_status / commands.
 */
export async function GET() {
  return Response.json({ ...readSyncStatus(), commands: recentCommands() });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const action = body?.action;
  if (action !== 'resync' && action !== 'reset') {
    return Response.json({ error: 'action must be resync or reset' }, { status: 400 });
  }
  return Response.json({ ok: true, id: enqueueCommand(action) }, { status: 202 });
}