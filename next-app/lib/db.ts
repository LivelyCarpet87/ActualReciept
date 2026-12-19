/**
 * SQLite connection + schema. Jobs are claimed atomically with
 * UPDATE ... RETURNING guarded on assigned_worker IS NULL (claimNext), so
 * any number of worker processes can run safely; recoverOrphans re-queues
 * jobs whose worker died mid-run.
 */
import Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import { isAbsolute, join } from 'path';
import { mkdirSync } from 'fs';

const dir = join(process.cwd(), 'data');
const dbPath = join(dir, 'receipts.db');

let handle: Database.Database | undefined;

/**
 * Open lazily, on first query. Module import must not touch the database:
 * `next build` collects page data with a worker pool that imports every
 * route, and concurrent opens/pragmas on one file died SQLITE_BUSY in
 * docker builds. Workers open it at runtime as before.
 */
function initDb(): Database.Database {
  if (handle) return handle;
  mkdirSync(dir, { recursive: true });
  handle = new Database(dbPath, { timeout: parseInt(process.env.DB_BUSY_TIMEOUT || '5000', 10) });
  handle.pragma('journal_mode = WAL');
  handle.pragma('synchronous = NORMAL');

  handle.exec(`
CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  filename TEXT,
  path TEXT,
  user_id TEXT,
  uploaded_at TEXT,
  status TEXT,
  parsed_data TEXT,
  edited_data TEXT,
  merchant TEXT,
  date TEXT,
  retention_delete_at TEXT
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL,
  user_id TEXT,
  status TEXT NOT NULL, -- pending | running | completed | failed
  attempts INTEGER DEFAULT 0,
  error TEXT,
  payload TEXT,
  assigned_worker TEXT, -- NULL until claimed; set by the claiming worker, never stolen
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL,
  user_id TEXT,
  status TEXT NOT NULL, -- pending | submitting | submitted | dry_run_submitted | error | unknown | cancelled
  parent_id TEXT,
  error TEXT, -- machine failure text; human-gate decisions live in status alone
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entity_snapshots (
  profile TEXT NOT NULL, -- credential set identity; 'default' until auth lands
  entity_type TEXT NOT NULL, -- payee | account | category
  payload TEXT NOT NULL, -- JSON array of entities as returned by the actual worker
  updated_at TEXT NOT NULL,
  PRIMARY KEY (profile, entity_type)
);

CREATE TABLE IF NOT EXISTS workers (
  uid TEXT PRIMARY KEY,
  heartbeat_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS aliases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  alias TEXT NOT NULL,
  UNIQUE(entity_type, entity_id, alias)
);

-- One free-form "memory" text per user (model- and user-written notes the
-- model is told to consult when parsing). Capped in length by the app, not
-- the schema; empty/absent means the feature is off for that user.
CREATE TABLE IF NOT EXISTS memories (
  user_id TEXT PRIMARY KEY,
  content TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_streams (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL,
  stream_content TEXT NOT NULL,
  reasoning_content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  user_id TEXT,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  kind TEXT NOT NULL, -- resync | reset
  status TEXT NOT NULL, -- pending | running | done | error
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_status (
  user_id TEXT,
  last_sync_ok_at TEXT,
  last_error TEXT,
  last_error_at TEXT,
  PRIMARY KEY (user_id)
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL
);`);

// Schema evolution without external migrations: aliases gained per-user
// ownership, which changes the UNIQUE constraint, so rebuild once in place.
// Legacy rows keep user_id NULL and become invisible to every user; they are
// never read because all alias queries filter on the caller's user_id.
const aliasesHasUser = db.prepare(`SELECT 1 FROM pragma_table_info('aliases') WHERE name = 'user_id'`).get();
if (!aliasesHasUser) {
  db.transaction(() => {
    db.exec(`CREATE TABLE aliases_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      alias TEXT NOT NULL,
      UNIQUE(user_id, entity_type, entity_id, alias)
    );`);
    db.exec(`INSERT INTO aliases_new (id, user_id, entity_type, entity_id, alias)
             SELECT id, NULL, entity_type, entity_id, alias FROM aliases`);
    db.exec(`DROP TABLE aliases; ALTER TABLE aliases_new RENAME TO aliases;`);
  })();
}

// Same evolution for the per-user tables: pre-auth databases keep their rows
// with user_id NULL, which no user query matches, so they age out invisibly.
const settingsHasUser = db.prepare(`SELECT 1 FROM pragma_table_info('settings') WHERE name = 'user_id'`).get();
if (!settingsHasUser) {
  db.transaction(() => {
    db.exec(`CREATE TABLE settings_new (user_id TEXT, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user_id, key));
             INSERT INTO settings_new (user_id, key, value) SELECT NULL, key, value FROM settings;
             DROP TABLE settings; ALTER TABLE settings_new RENAME TO settings;`);
  })();
}
const syncHasUser = db.prepare(`SELECT 1 FROM pragma_table_info('sync_status') WHERE name = 'user_id'`).get();
if (!syncHasUser) {
  db.transaction(() => {
    db.exec(`CREATE TABLE sync_status_new (user_id TEXT, last_sync_ok_at TEXT, last_error TEXT, last_error_at TEXT, PRIMARY KEY (user_id));
             INSERT INTO sync_status_new (user_id, last_sync_ok_at, last_error, last_error_at)
               SELECT NULL, last_sync_ok_at, last_error, last_error_at FROM sync_status;
             DROP TABLE sync_status; ALTER TABLE sync_status_new RENAME TO sync_status;`);
  })();
}
const commandsHasUser = handle.prepare(`SELECT 1 FROM pragma_table_info('commands') WHERE name = 'user_id'`).get();
if (!commandsHasUser) {
  handle.exec(`ALTER TABLE commands ADD COLUMN user_id TEXT`);
}
  return handle;
}

/** Lazy facade: every `db.*` access opens the file on first use. */
const db: Database.Database = new Proxy({} as Database.Database, {
  get: (_target, prop) => Reflect.get(initDb(), prop),
});

/** Uploads are stored as paths relative to the data dir, so rows stay
 * portable between host and container; absolute values pass through. */
export function resolveUpload(p: string | null | undefined): string {
  if (!p) return '';
  return isAbsolute(p) ? p : join(dir, p);
}

/**
 * Atomically claim one pending job for this worker.
 *
 * The `assigned_worker IS NULL` guard makes claims non-stealable: SQLite
 * serializes writers under WAL, so exactly one racer's UPDATE matches the row;
 * losers match 0 rows. RETURNING hands the claimed row back to the winner in
 * the same statement — no SELECT-then-UPDATE window, no external lock.
 */
export function claimNext(uid: string) {
  return db
    .prepare(
      `UPDATE jobs SET status='running', assigned_worker=?, updated_at=?
       WHERE id = (SELECT id FROM jobs WHERE status='pending' ORDER BY created_at LIMIT 1)
         AND assigned_worker IS NULL
       RETURNING id, receipt_id, payload, user_id`
    )
    .get(uid, new Date().toISOString());
}

/**
 * Re-queue jobs whose owner died: stale heartbeat → pending, unassigned.
 */
export function recoverOrphans(staleMs = 60000) {
  const cutoff = new Date(Date.now() - staleMs).toISOString();
  return db
    .prepare(
      `UPDATE jobs SET status='pending', assigned_worker=NULL, updated_at=?
       WHERE status='running' AND updated_at < ?`
    )
    .run(new Date().toISOString(), cutoff).changes;
}

/**
 * Atomically claim one pending submission for this worker. Same guard as
 * claimNext: exactly one racer's UPDATE matches; losers match 0 rows.
 */
export function claimSubmission(userId: string | null) {
  return db
    .prepare(
      `UPDATE submissions SET status='submitting', updated_at=?
       WHERE id = (SELECT id FROM submissions WHERE status='pending' AND user_id IS ? ORDER BY created_at LIMIT 1)
         AND status='pending'
       RETURNING id, receipt_id`
    )
    .get(new Date().toISOString(), userId);
}

/**
 * Two-generals gate: submissions stuck in `submitting` past the stale cutoff
 * (their worker died or hung mid-flight) become `unknown`. Never re-queued
 * automatically — a human decides retry/mark-submitted/cancel via the resolve
 * route, so a lost ack can neither duplicate nor vanish silently.
 */
export function recoverStaleSubmissions(staleMs = 60000) {
  const cutoff = new Date(Date.now() - staleMs).toISOString();
  return db
    .prepare(
      `UPDATE submissions SET status='unknown', updated_at=?
       WHERE status='submitting' AND updated_at < ?`
    )
    .run(new Date().toISOString(), cutoff).changes;
}

/** Touch a live submission so stale recovery doesn't flip it mid-flight. */
export function touchSubmission(id: string) {
  db.prepare('UPDATE submissions SET updated_at=? WHERE id=? AND status=\'submitting\'')
    .run(new Date().toISOString(), id);
}

/** Record this worker's liveness for the stale-recovery cutoff. */
export function heartbeat(uid: string) {
  db.prepare(
    'INSERT INTO workers (uid, heartbeat_at) VALUES (?,?) ON CONFLICT(uid) DO UPDATE SET heartbeat_at=excluded.heartbeat_at'
  ).run(uid, new Date().toISOString());
}

/** Last-known-good entity list for one profile+type, written by the actual worker. */
export function upsertSnapshot(profile: string, entityType: string, payload: unknown) {
  db.prepare(
    'INSERT INTO entity_snapshots (profile, entity_type, payload, updated_at) VALUES (?,?,?,?) ON CONFLICT(profile, entity_type) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at'
  ).run(profile, entityType, JSON.stringify(payload), new Date().toISOString());
}

/** Web→budget-worker control channel: the worker polls and executes these. */
export function enqueueCommand(kind: 'resync' | 'reset', userId: string | null) {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare('INSERT INTO commands (id, user_id, kind, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, userId, kind, 'pending', now, now);
  return id;
}

/** CAS claim of the oldest pending command; losers match 0 rows. */
export function claimCommand(userId: string | null) {
  return db
    .prepare(
      `UPDATE commands SET status='running', updated_at=?
       WHERE id = (SELECT id FROM commands WHERE status='pending' AND user_id IS ? ORDER BY created_at LIMIT 1)
       RETURNING id, kind`
    )
    .get(new Date().toISOString(), userId);
}

export function finishCommand(id: string, status: 'done' | 'error', error: string | null) {
  db.prepare('UPDATE commands SET status=?, error=?, updated_at=? WHERE id=?')
    .run(status, error, new Date().toISOString(), id);
}

export function recentCommands(userId: string | null, limit = 5) {
  return db
    .prepare('SELECT id, kind, status, error, updated_at FROM commands WHERE user_id IS ? ORDER BY updated_at DESC LIMIT ?')
    .all(userId, limit) as { id: string; kind: string; status: string; error: string | null; updated_at: string }[];
}

export function readSyncStatus(userId: string | null) {
  const row = db.prepare('SELECT last_sync_ok_at, last_error, last_error_at FROM sync_status WHERE user_id IS ?').get(userId) as
    | { last_sync_ok_at: string | null; last_error: string | null; last_error_at: string | null }
    | undefined;
  return row ?? { last_sync_ok_at: null, last_error: null, last_error_at: null };
}

export function markSyncOk(userId: string | null) {
  db.prepare(
    `INSERT INTO sync_status (user_id, last_sync_ok_at) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET last_sync_ok_at = excluded.last_sync_ok_at`
  ).run(userId, new Date().toISOString());
}

export function markSyncError(userId: string | null, message: string) {
  db.prepare(
    `INSERT INTO sync_status (user_id, last_error, last_error_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET last_error = excluded.last_error, last_error_at = excluded.last_error_at`
  ).run(userId, message, new Date().toISOString());
}

type SnapshotRow = { entity_type: string; payload: string; updated_at: string };

export function readSnapshot(profile: string): SnapshotRow[] {
  return db.prepare('SELECT entity_type, payload, updated_at FROM entity_snapshots WHERE profile=?').all(profile) as SnapshotRow[];
}

export default db;