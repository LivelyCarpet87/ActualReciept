// Forked child that owns the @actual-app/api connection; the web process talks
// to it over IPC (lib/actualCache.ts) so a broken budget sync never takes the
// web server down with it.
import * as api from '@actual-app/api';
import { mkdirSync } from 'fs';

let initialized = false;
let initPromise = null;

function serializeError(e) {
  if (e instanceof Error) return e.message;
  if (typeof e === 'object' && e !== null) return JSON.stringify(e);
  return String(e);
}

async function init() {
  if (initialized) return;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const dataDir = process.env.ACTUAL_DATA_DIR || '/tmp/actual-cache';
      mkdirSync(dataDir, { recursive: true });
      const serverURL = process.env.ACTUAL_SERVER_URL;
      const initConfig = { dataDir, serverURL };
      if (process.env.ACTUAL_SESSION_TOKEN) {
        initConfig.sessionToken = process.env.ACTUAL_SESSION_TOKEN;
      } else if (process.env.ACTUAL_SYNC_PASSWORD) {
        initConfig.password = process.env.ACTUAL_SYNC_PASSWORD;
      }
      try {
        await api.init(initConfig);
      } catch (e) {
        console.error('[ActualWorker] init failed', serializeError(e));
      }
      const syncId = process.env.ACTUAL_SYNC_USER;
      if (syncId) {
        try {
          const fileKey = process.env.ACTUAL_FILE_KEY;
          if (fileKey) {
            await api.downloadBudget(syncId, { password: fileKey });
          } else {
            await api.downloadBudget(syncId);
          }
        } catch (e) {
          console.error('[ActualWorker] downloadBudget failed', serializeError(e));
        }
      }
      initialized = true;
    } catch (e) {
      console.error('[ActualWorker] init error', serializeError(e));
    }
  })();
  return initPromise;
}

async function withRetry(fn, max = 8) {
  let lastError;
  for (let i = 0; i < max; i++) {
    try {
      return await fn();
    } catch (e) {
      lastError = e;
      console.error(`[ActualWorker] attempt ${i + 1}/${max} failed:`, serializeError(e));
      if (i < max - 1) await new Promise(r => setTimeout(r, 100 * (i + 1)));
    }
  }
  throw lastError;
}

async function handle(msg) {
  const { type, id } = msg;
  try {
    await init();
    let data = [];
    if (type === 'getAccounts') {
      data = await withRetry(() => api.getAccounts());
    } else if (type === 'getPayees') {
      data = await withRetry(() => api.getPayees());
    } else if (type === 'getCategories') {
      data = await withRetry(() => api.getCategories());
    } else {
      throw new Error(`Unknown message type: ${type}`);
    }
    process.send({ id, type, data });
  } catch (e) {
    console.error('[ActualWorker] handle error', serializeError(e));
    process.send({ id, type: msg.type, error: serializeError(e) });
  }
}

process.on('message', handle);

// Child of a fork(): when the spawner (server or parse worker) dies, the IPC
// channel closes and this process exits instead of being orphaned.
process.on('disconnect', () => process.exit(0));
