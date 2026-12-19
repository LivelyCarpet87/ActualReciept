/**
 * Per-user Actual worker pool. The @actual-app/api library allows one init per
 * process, so a shared process cannot hold several credentials/servers: each
 * user gets their own actual-worker sibling, spawned lazily on first use and
 * reaped when idle. Children watch their IPC channel and exit when this web
 * process dies, so restarts cannot orphan them.
 */
import { spawn, type ChildProcess } from 'child_process';
import { join } from 'path';

type Entry = { child: ChildProcess; lastUsed: number };
const pool = new Map<string, Entry>();

const IDLE_MS = Math.max(0, parseInt(process.env.ACTUAL_IDLE_EXIT_MINUTES || '10', 10) || 0) * 60_000;

function spawnWorker(userId: string) {
  const child = spawn(process.execPath, [join(process.cwd(), 'scripts', 'actual-worker.mjs')], {
    cwd: process.cwd(),
    env: { ...process.env, ACTUAL_USER: userId },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  pool.set(userId, { child, lastUsed: Date.now() });
  child.on('exit', () => {
    const entry = pool.get(userId);
    if (entry?.child === child) pool.delete(userId);
  });
}

/** Idempotent: keeps one live worker per user, touching the idle clock. */
export function ensureActualWorker(userId: string) {
  const entry = pool.get(userId);
  if (entry && entry.child.exitCode === null) {
    entry.lastUsed = Date.now();
    return;
  }
  spawnWorker(userId);
}

function killAll() {
  for (const entry of pool.values()) {
    if (entry.child.exitCode === null) entry.child.kill('SIGTERM');
  }
  pool.clear();
}

const reaper = setInterval(() => {
  const now = Date.now();
  for (const [userId, entry] of pool) {
    if (entry.child.exitCode !== null) {
      pool.delete(userId);
    } else if (IDLE_MS > 0 && now - entry.lastUsed > IDLE_MS) {
      entry.child.kill('SIGTERM');
      pool.delete(userId);
    }
  }
}, 30_000);
reaper.unref();

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, killAll);
process.on('exit', killAll);