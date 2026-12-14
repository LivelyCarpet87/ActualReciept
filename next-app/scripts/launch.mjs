// Starts the Next server plus worker siblings: N parse workers (LLM vision
// parsing) and one actual-worker (owns the @actual-app/api connection).
// Workers are deliberately NOT forked from the server: Turbopack compiles
// instrumentation.ts for the Edge runtime in every environment and reports the
// Node APIs it uses as warnings/errors (vercel/next.js#86479), so startup
// wiring lives here. supervisord.conf is provided for environments whose
// package manager is reachable (the build network here blocks apt).
// A lockfile keeps two launches from double-spawning workers on one DB.
import { spawn } from 'child_process';
import Database from 'better-sqlite3';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';

const mode = process.argv[2] === 'start' ? 'start' : 'dev';
const cwd = process.cwd();
let stopping = false;

const envFile = existsSync(join(cwd, '.env.local')) ? ['--env-file=.env.local'] : [];
const PARSE_WORKERS = Math.max(1, parseInt(process.env.PARSE_WORKERS || '1', 10) || 1);

// ---- single-instance lock (data/launch.lock holds the pid) ----
const lockPath = join(cwd, 'data', 'launch.lock');
try {
  const prev = parseInt(readFileSync(lockPath, 'utf8').trim(), 10);
  if (prev && prev !== process.pid) {
    process.kill(prev, 0); // throws if dead -> steal the lock
    console.error(`[launch] another instance is running (pid ${prev}); refusing to start`);
    process.exit(1);
  }
} catch (e) {
  // ENOENT = no lock yet; ESRCH = stale lock from a dead pid: both mean start.
  if (e.code !== 'ESRCH' && e.code !== 'ENOENT') throw e;
}
writeFileSync(lockPath, String(process.pid));
const releaseLock = () => { try { rmSync(lockPath, { force: true }); } catch {} };
process.on('exit', releaseLock);

// ---- supervised siblings: respawn on exit while we run ----
function supervise(name, script) {
  let child = null;
  const start = () => {
    if (stopping) return;
    child = spawn(process.execPath, [...envFile, join(cwd, 'scripts', script)], { cwd, stdio: 'inherit' });
    child.on('exit', (code) => {
      if (stopping) return;
      console.log(`[launch] ${name} exited (code=${code}), respawning in 2s`);
      setTimeout(start, 2000);
    });
  };
  start();
  return () => child;
}

const parseWorkers = Array.from({ length: PARSE_WORKERS }, (_, i) => supervise(`parse worker ${i + 1}/${PARSE_WORKERS}`, 'parse-worker.mjs'));
const getActualWorker = supervise('actual worker', 'actual-worker.mjs');
const workers = [...parseWorkers, getActualWorker];

// ---- liveness monitor: kill the actual worker if it stops heartbeating ----
// The worker writes its heartbeat every 2s; a hung process (alive but stuck)
// is killed so the supervisor respawns it and boot-time stale recovery runs.
// Opened lazily: on a fresh machine the DB file may not exist yet.
const dbPath = join(cwd, 'data', 'receipts.db');
let db = null;
setInterval(() => {
  if (stopping) return;
  try {
    if (!db) db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const row = db.prepare('SELECT max(heartbeat_at) AS h FROM workers').get();
    const ageMs = row?.h ? Date.now() - Date.parse(row.h) : Infinity;
    const child = getActualWorker();
    if (ageMs > 60_000 && child && child.exitCode === null) {
      console.warn(`[launch] actual worker heartbeat stale (${Math.round(ageMs / 1000)}s), killing for respawn`);
      child.kill('SIGTERM');
    }
  } catch {
    // DB not created yet or locked: drop the handle and retry next tick
    db = null;
  }
}, 15_000);

const next = spawn(process.execPath, [join(cwd, 'node_modules', 'next', 'dist', 'bin', 'next'), mode], { cwd, stdio: 'inherit' });
next.on('exit', (code) => {
  stopping = true;
  for (const get of workers) get()?.kill('SIGTERM');
  db?.close();
  process.exit(code ?? 0);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => {
  stopping = true;
  for (const get of workers) get()?.kill(sig);
  next.kill(sig);
});