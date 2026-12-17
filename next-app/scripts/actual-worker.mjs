// Sibling worker that owns every @actual-app/api connection. All IPC with the
// web server is SQLite rows (see lib/db.ts): submissions are claimed here and
// terminally written here, entity snapshots are pushed here, and a heartbeat row
// records liveness for stale-submission recovery. Started standalone via
// `npm run worker:actual`, or as a supervised sibling by scripts/launch.mjs.
// cwd must be the next-app directory: the DB path is cwd-relative.
import * as api from '@actual-app/api';
import { randomUUID } from 'crypto';
import { mkdirSync, rmSync } from 'fs';
import { hostname } from 'os';
import { join } from 'path';
import db, { claimSubmission, recoverStaleSubmissions, heartbeat, touchSubmission, upsertSnapshot, claimCommand, finishCommand, markSyncOk, markSyncError } from '../lib/db.ts';
import { getSetting } from '../lib/settings.ts';

const UID = `${hostname()}:${process.pid}:${Date.now()}`;
const USER = process.env.ACTUAL_USER || null;
const PROFILE = USER ?? 'default'; // credential-set identity; one process per user
const REFRESH_MS = 5 * 60 * 1000;
const STALE_MS = 60 * 1000; // submissions stuck in `submitting` past this become `unknown`
const TICK_MS = 2000;

let ready = false; // api connection established
let initFails = 0;
let nextInitAt = 0;
let pushFails = 0;
let nextPushAt = 0;
let ticking = false;

const serializeError = (e) => (e instanceof Error ? e.message : typeof e === 'object' && e !== null ? JSON.stringify(e) : String(e));
const backoff = (fails) => Math.min(REFRESH_MS, 2000 * 2 ** Math.min(fails, 7));
function withTimeout(promise, ms, label) {
  let t;
  return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${label} timed out after ${ms}ms`)), ms); })])
    .finally(() => clearTimeout(t));
}

// ---- connection lifecycle (lazy, deadline-bounded, backoff on failure) ----
function budgetDataDir() {
  const dir = join(process.cwd(), 'data', 'actual', PROFILE);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function initConfig() {
  const serverURL = getSetting(USER, 'actual_server_url');
  const dataDir = budgetDataDir();
  const sessionToken = getSetting(USER, 'actual_session_token');
  const password = getSetting(USER, 'actual_sync_password');
  if (serverURL && sessionToken) return { dataDir, serverURL, sessionToken };
  if (serverURL && password) return { dataDir, serverURL, password };
  return { dataDir };
}

async function ensureConnection() {
  if (ready) return true;
  if (Date.now() < nextInitAt) return false;
  try {
    await withTimeout(api.init(initConfig()), 30000, 'api.init');
    const syncId = getSetting(USER, 'actual_sync_user');
    if (syncId) {
      try {
        await withTimeout(api.downloadBudget(syncId), 60000, 'downloadBudget');
      } catch (e) {
        console.error('[actual-worker] downloadBudget failed:', serializeError(e));
      }
    }
    // init() can succeed in local-file mode even when no server is reachable;
    // probe with a real read so a dead server trips the backoff circuit.
    await withTimeout(api.getPayees(), 15000, 'probe getPayees');
    ready = true;
    if (initFails > 0) console.log('[actual-worker] connection established');
    initFails = 0;
    return true;
  } catch (e) {
    ready = false;
    initFails++;
    nextInitAt = Date.now() + backoff(initFails);
    if (initFails === 1 || initFails % 10 === 0) console.error(`[actual-worker] init failed (${initFails}x, retry in ${Math.round((nextInitAt - Date.now()) / 1000)}s):`, serializeError(e));
    return false;
  }
}

// ---- entity snapshots: the read-side IPC to the web app ----
async function pushEntities() {
  if (Date.now() < nextPushAt) return;
  if (!(await ensureConnection())) return;
  try {
    const [payees, accounts, categories] = await Promise.all([
      withTimeout(api.getPayees(), 30000, 'getPayees'),
      withTimeout(api.getAccounts(), 30000, 'getAccounts'),
      withTimeout(api.getCategories(), 30000, 'getCategories'),
    ]);
    upsertSnapshot(PROFILE, 'payee', payees);
    upsertSnapshot(PROFILE, 'account', accounts);
    upsertSnapshot(PROFILE, 'category', categories);
    pushFails = 0;
    nextPushAt = Date.now() + REFRESH_MS;
  } catch (e) {
    pushFails++;
    ready = false; // force re-init on the next backoff window
    nextInitAt = Math.min(nextInitAt, Date.now() + backoff(pushFails));
    nextPushAt = Date.now() + backoff(pushFails);
    if (pushFails === 1 || pushFails % 10 === 0) console.error(`[actual-worker] entity push failed (${pushFails}x):`, serializeError(e));
  }
}

// ---- submission pump: the write-side IPC + two-generals gate ----
function buildTransactions(parsed, receiptId) {
  // Merge items per category; adjust the first transaction so the sum matches
  // the receipt total (moved verbatim from the former inline approve route).
  const itemsByCat = new Map();
  for (const it of parsed.items || []) {
    const agg = itemsByCat.get(it.categoryId) || { totalLine: 0, totalTax: 0, totalDiscount: 0, notes: [] };
    agg.totalLine += it.line_total_cents;
    agg.totalTax += it.tax_cents;
    agg.totalDiscount += it.discount_cents;
    const unitPriceCentsAfter = Math.round((it.line_total_cents + it.tax_cents - it.discount_cents) / it.qty);
    const qtySuffix = it.qty > 1 ? `x${it.qty}` : '';
    agg.notes.push(`${it.item_name} ${(unitPriceCentsAfter / 100).toFixed(2)}${qtySuffix}${it.discount_note ? ', ' + it.discount_note : ''}`);
    itemsByCat.set(it.categoryId, agg);
  }
  // Actual's schema accepts date-only (YYYY-MM-DD); the harness keeps the time
  // for display, so strip it at this boundary. Missing date -> today.
  const dateOnly = parsed.transactionDate
    ? parsed.transactionDate.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const children = [];
  for (const [catId, agg] of itemsByCat) {
    children.push({
      amount: -(agg.totalLine + agg.totalTax - agg.totalDiscount),
      account: parsed.accountId,
      date: dateOnly,
      category: catId,
      notes: agg.notes.join('; '),
    });
  }
  // Reconcile the first child so the child sum equals the receipt total.
  const sum = children.reduce((s, t) => s + t.amount, 0);
  const diff = -(parsed.total_cents) - sum;
  if (diff !== 0 && children.length > 0) children[0].amount += diff;
  if (children.length > 1) {
    // Split transaction: one parent carries the total; children carry categories.
    // The parent amount must equal the sum of child amounts (server enforces in-app).
    const parentId = randomUUID();
    for (const c of children) Object.assign(c, { parent_id: parentId, is_child: true, is_parent: false });
    return [{
      id: parentId,
      is_parent: true,
      imported_id: receiptId,
      date: dateOnly,
      amount: children.reduce((s, c) => s + c.amount, 0),
      account: parsed.accountId,
      payee: parsed.payeeId || undefined,
      subtransactions: children,
    }];
  }
  // Single category: one plain transaction, no split.
  const [tx] = children;
  if (!tx) return [];
  return [{ ...tx, imported_id: receiptId, payee: parsed.payeeId || undefined }];
}

async function processSubmission(row) {
  const receipt = db.prepare('SELECT parsed_data FROM receipts WHERE id = ?').get(row.receipt_id);
  const parsed = receipt?.parsed_data ? JSON.parse(receipt.parsed_data) : null;
  if (!parsed) {
    finishSubmission(row, 'error', null, 'receipt has no parsed_data');
    return;
  }
  touchSubmission(row.id);
  const dryRun = getSetting(USER, 'dry_run') === 'true';
  try {
    const result = await withTimeout(api.importTransactions(parsed.accountId, buildTransactions(parsed, row.receipt_id), { dryRun }), 60000, 'importTransactions');
    const errors = result?.errors || [];
    if (errors.length > 0) {
      finishSubmission(row, 'error', null, JSON.stringify(errors));
    } else {
      finishSubmission(row, dryRun ? 'dry_run_submitted' : 'submitted', result?.added?.[0] || 'unknown', null);
    }
  } catch (e) {
    // Two-generals: any throw may have happened after the server committed.
    // `unknown` is the honest state; a human gates retry/mark/cancel.
    finishSubmission(row, 'unknown', null, serializeError(e));
  }
}

function finishSubmission(row, status, parentId, error) {
  const changes = db
    .prepare('UPDATE submissions SET status=?, parent_id=?, error=?, updated_at=? WHERE id=? AND status=\'submitting\'')
    .run(status, parentId, error, new Date().toISOString(), row.id).changes;
  if (changes === 0) {
    console.warn(`[actual-worker] submission ${row.id} resolved elsewhere while in flight; terminal write skipped`);
    return;
  }
  if (status === 'submitted' || status === 'dry_run_submitted') {
    db.prepare("UPDATE receipts SET status='archived', retention_delete_at=? WHERE id=?")
      .run(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(), row.receipt_id);
  }
}

async function pumpSubmissions() {
  // Same call path for dry-run and real submissions; a dead server leaves
  // rows pending instead of burning them through the two-generals gate.
  if (!(await ensureConnection())) return;
  let row;
  while ((row = claimSubmission(USER))) {
    await processSubmission(row);
  }
}

// ---- settings watch: credential changes reconnect without a restart ----
let lastWatch = '';
function watchSettings() {
  const cur = JSON.stringify(db.prepare("SELECT key, value FROM settings WHERE (key LIKE 'actual%' OR key IN ('dry_run', 'sync_interval_minutes')) AND user_id IS ? ORDER BY key").all(USER));
  if (lastWatch && cur !== lastWatch) {
    console.log('[actual-worker] settings changed, reconnecting');
    ready = false;
    nextInitAt = 0;
    nextPushAt = 0;
    nextScheduledSyncAt = 0;
  }
  lastWatch = cur;
}

// ---- web→worker control plane: resync / reset commands ----
async function doResync() {
  if (!(await ensureConnection())) throw new Error('no connection to Actual server');
  await withTimeout(api.sync(), 60000, 'api.sync');
}

async function runCommand(cmd) {
  if (cmd.kind === 'resync') {
    await doResync();
  } else if (cmd.kind === 'reset') {
    // Overwrite the local replica with the authoritative server state:
    // shut down, discard the cache, re-init and re-download.
    try {
      await withTimeout(api.shutdown(), 30000, 'api.shutdown');
    } catch {
      /* a dead connection makes shutdown fail; expected, keep going */
    }
    ready = false;
    nextInitAt = 0;
    rmSync(budgetDataDir(), { recursive: true, force: true });
    await withTimeout(api.init(initConfig()), 30000, 'api.init');
    const syncId = getSetting(USER, 'actual_sync_user');
    if (syncId) await withTimeout(api.downloadBudget(syncId), 60000, 'downloadBudget');
    await withTimeout(api.getPayees(), 15000, 'probe getPayees');
    ready = true;
    initFails = 0;
    pushFails = 0;
    nextPushAt = 0;
  } else {
    throw new Error(`unknown command ${cmd.kind}`);
  }
  markSyncOk(USER);
}

// Scheduled syncs (setting `sync_interval_minutes`, 0/empty disables) run here,
// inside the worker: no command rows, only sync_status outcomes.
let nextScheduledSyncAt = 0;
async function pumpScheduledSync() {
  const mins = parseInt(getSetting(USER, 'sync_interval_minutes'), 10);
  if (!Number.isFinite(mins) || mins <= 0) {
    nextScheduledSyncAt = 0;
    return;
  }
  const now = Date.now();
  if (now < nextScheduledSyncAt) return;
  nextScheduledSyncAt = now + mins * 60000;
  console.log(`[actual-worker] scheduled sync (every ${mins} min)`);
  try {
    await doResync();
    markSyncOk(USER);
  } catch (e) {
    const msg = serializeError(e);
    console.error('[actual-worker] scheduled sync failed:', msg);
    markSyncError(USER, msg);
  }
}

async function pumpCommands() {
  const cmd = claimCommand(USER);
  if (!cmd) return;
  console.log(`[actual-worker] command ${cmd.kind} starting`);
  try {
    await runCommand(cmd);
    finishCommand(cmd.id, 'done', null);
  } catch (e) {
    const msg = serializeError(e);
    console.error(`[actual-worker] command ${cmd.kind} failed:`, msg);
    markSyncError(USER, msg);
    finishCommand(cmd.id, 'error', msg);
  }
}

// ---- main loop ----
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    watchSettings();
    heartbeat(UID);
    // Commands first: a slow server call in the pumps below must not delay
    // user-requested resync/reset for a full timeout window.
    await pumpCommands();
    await pumpScheduledSync();
    recoverStaleSubmissions(STALE_MS); // flips dead-owner `submitting` rows to `unknown` (human-gated)
    await pumpSubmissions();
    await pushEntities();
  } finally {
    ticking = false;
  }
}

console.log(`[actual-worker] started uid=${UID} profile=${PROFILE} dryRun=${getSetting(USER, 'dry_run') === 'true'}`);
recoverStaleSubmissions(STALE_MS);
heartbeat(UID);
setInterval(() => { tick().catch((e) => console.error('[actual-worker] tick error', serializeError(e))); }, TICK_MS);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
// Spawned by the web pool with an IPC channel: when the web process dies the
// channel closes and this worker exits instead of becoming an orphan.
process.on('disconnect', () => process.exit(0));