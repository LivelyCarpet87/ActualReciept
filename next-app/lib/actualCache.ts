/**
 * Read side of the Actual entity lists. The sibling worker
 * (scripts/actual-worker.mjs) pushes payee/account/category lists into
 * `entity_snapshots`; this module mirrors the latest snapshot on demand so
 * routes never touch the budget server directly. Until the first push lands
 * (or if no worker runs) the lists are empty and the app degrades to
 * read-only instead of crashing.
 */
// Worker scripts run these modules under plain node (type stripping), which
// needs explicit .ts extensions on relative imports.
import db, { readSnapshot } from './db.ts';
import type { Entity } from './types.ts';

export type BudgetData = {
  payees: Entity[];
  accounts: Entity[];
  categories: Entity[];
  aliases: { payees: Map<string, string[]>; accounts: Map<string, string[]>; categories: Map<string, string[]> };
  updatedAt: number;
};

function loadAliases(userId: string | null): BudgetData['aliases'] {
  const rows = db.prepare('SELECT entity_type, entity_id, alias FROM aliases WHERE user_id IS ?').all(userId) as { entity_type: string; entity_id: string; alias: string }[];
  const map = (type: string) => {
    const m = new Map<string, string[]>();
    for (const r of rows) {
      if (r.entity_type !== type) continue;
      if (!m.has(r.entity_id)) m.set(r.entity_id, []);
      m.get(r.entity_id)!.push(r.alias);
    }
    return m;
  };
  return { payees: map('payee'), accounts: map('account'), categories: map('category') };
}

/** Snapshot read is a local SQLite query, so no async refresh window exists. */
export async function getBudgetContextCached(userId: string | null): Promise<BudgetData> {
  const rows = readSnapshot(userId ?? 'default');
  const list = (type: string): Entity[] => {
    const row = rows.find((r) => r.entity_type === type);
    return row ? (JSON.parse(row.payload) as Entity[]) : [];
  };
  const updatedAt = rows.reduce((m, r) => Math.max(m, Date.parse(r.updated_at) || 0), 0);
  return { payees: list('payee'), accounts: list('account'), categories: list('category'), aliases: loadAliases(userId), updatedAt };
}