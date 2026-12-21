// Starts the Next server plus N parse-worker siblings. The actual-worker is
// NOT started here: the web pool (lib/actualPool.ts) spawns one per user on
// demand, since credentials are per-user and the API lib allows one init per
// process.
// Workers are deliberately NOT forked from the server: Turbopack compiles
// instrumentation.ts for the Edge runtime in every environment and reports the
// Node APIs it uses as warnings/errors (vercel/next.js#86479), so startup
// wiring lives here. supervisord.conf is provided for environments whose
// package manager is reachable (the build network here blocks apt).
// A lockfile keeps two launches from double-spawning workers on one DB.
import { spawn } from 'child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';

const mode = process.argv[2] === 'start' ? 'start' : 'dev';
const cwd = process.cwd();
let stopping = false;

const envFile = existsSync(join(cwd, '.env.local')) ? ['--env-file=.env.local'] : [];
const PARSE_WORKERS = Math.max(1, parseInt(process.env.PARSE_WORKERS || '1', 10) || 1);

// ---- single-instance lock (data/launch.lock holds the pid) ----
const dataDir = join(cwd, 'data');
// The data dir is a bind mount in Docker; if it was created by root (docker
// creates missing bind-mount sources as root:root), the unprivileged node user
// cannot write here. mkdir is a no-op when it exists and fails loudly with a
// clear message rather than a bare EACCES deep in the lockfile write.
try {
  mkdirSync(dataDir, { recursive: true });
} catch (e) {
  console.error(`[launch] cannot create/access data dir ${dataDir}: ${e.code || e}`);
  console.error('In Docker, chown the host data dir to uid 1000 (the node user):');
  console.error('  sudo chown -R 1000:1000 next-app/data');
  process.exit(1);
}
const lockPath = join(dataDir, 'launch.lock');
try {
  const prev = parseInt(readFileSync(lockPath, 'utf8').trim(), 10);
  if (prev && prev !== process.pid) {
    process.kill(prev, 0); // throws if dead/not ours -> steal the lock
    console.error(`[launch] another instance is running (pid ${prev}); refusing to start`);
    process.exit(1);
  }
} catch (e) {
  // ENOENT = no lock yet; ESRCH = stale lock from a dead pid; EPERM = the pid
  // exists but belongs to someone else (e.g. a recycled pid owned by root).
  // All three mean the recorded launcher is gone: steal the lock and start.
  if (e.code !== 'ESRCH' && e.code !== 'ENOENT' && e.code !== 'EPERM') throw e;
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

const workers = Array.from({ length: PARSE_WORKERS }, (_, i) => supervise(`parse worker ${i + 1}/${PARSE_WORKERS}`, 'parse-worker.mjs'));

// `next start`/`next dev` read the PORT env var (default 3000); the container
// sets it to a non-standard port (8231) to avoid clashing with other local
// dev servers.
const next = spawn(process.execPath, [join(cwd, 'node_modules', 'next', 'dist', 'bin', 'next'), mode], { cwd, stdio: 'inherit' });
next.on('exit', (code) => {
  stopping = true;
  for (const get of workers) get()?.kill('SIGTERM');
  process.exit(code ?? 0);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => {
  stopping = true;
  for (const get of workers) get()?.kill(sig);
  next.kill(sig);
});