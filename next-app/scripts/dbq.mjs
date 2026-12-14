// Read-only JSON query helper: cd next-app && node scripts/dbq.mjs "SELECT ..."
import Database from 'better-sqlite3';
import { join } from 'path';

const q = process.argv[2];
if (!q) {
  console.error('usage: node scripts/dbq.mjs "SQL"');
  process.exit(2);
}
const db = new Database(join(process.cwd(), 'data', 'receipts.db'), { timeout: 5000 });
db.pragma('journal_mode = WAL');
const stmt = db.prepare(q);
const rows = /^\s*(SELECT|WITH|PRAGMA)/i.test(q) ? stmt.all() : [stmt.run()];
console.log(JSON.stringify(rows, null, 2));