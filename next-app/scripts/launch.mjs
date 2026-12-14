// Starts the Next server and the parse worker as sibling processes.
// Modes: `node scripts/launch.mjs dev` (next dev) or `... start` (next start).
// The worker is deliberately NOT forked from the server: Turbopack compiles
// instrumentation.ts for the Edge runtime in every environment and reports the
// Node APIs it uses as warnings/errors (vercel/next.js#86479), so startup
// wiring lives here. supervisord.conf is provided for environments whose
// package manager is reachable (the build network here blocks apt).
import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';

const mode = process.argv[2] === 'start' ? 'start' : 'dev';
const cwd = process.cwd();
let worker = null;
let stopping = false;

const envFile = existsSync(join(cwd, '.env.local')) ? ['--env-file=.env.local'] : [];

function spawnWorker() {
  if (stopping) return;
  worker = spawn(process.execPath, [...envFile, join(cwd, 'scripts', 'parse-worker.mjs')], { cwd, stdio: 'inherit' });
  worker.on('exit', (code) => {
    if (stopping) return;
    console.log(`[launch] parse worker exited (code=${code}), respawning in 2s`);
    setTimeout(spawnWorker, 2000);
  });
}

const next = spawn(process.execPath, [join(cwd, 'node_modules', 'next', 'dist', 'bin', 'next'), mode], { cwd, stdio: 'inherit' });
next.on('exit', (code) => {
  stopping = true;
  worker?.kill('SIGTERM');
  process.exit(code ?? 0);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => {
  stopping = true;
  worker?.kill(sig);
  next.kill(sig);
});

spawnWorker();