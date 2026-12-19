/**
 * Shapes that cross process/JSON boundaries (web routes, parse worker, cache worker).
 * Keep in sync with the SQL schema in lib/db.ts and the @actual-app/api wire types.
 */

/** An Actual Budget entity (payee, account, category): the fields we consume. */
export type Entity = { id: string; name: string; offbudget?: boolean };

/** One alias row: a user-supplied name hint for an Actual entity. */
export type AliasRow = { entity_type: string; entity_id: string; alias: string };

/** User-supplied name hints for the vision model: entity id -> aliases. */
export type AliasMaps = { payees: Map<string, string[]>; accounts: Map<string, string[]>; categories: Map<string, string[]> };

/** Steering context for the vision model: live Actual entities plus local aliases. */
export type BudgetContext = {
  payees: Entity[];
  accounts: Entity[];
  categories: Entity[];
  aliases: AliasMaps;
  /** Free-form per-user memory text (learning feature); '' when disabled. */
  memory: string;
};


/** One row of the home list (GET /api/receipts). */
export type ReceiptListItem = {
  id: string;
  filename: string;
  uploaded_at: string;
  status: string;
  merchant?: string | null;
  date?: string | null;
  total_cents?: number | null;
};

/** Joined view for the manage page (GET /api/receipts/[id]). */
export type ReceiptDetail = {
  id: string;
  filename: string;
  status: string;
  parsed_data: string | null;
  merchant: string | null;
  date: string | null;
  path: string;
  reasoning_content: string | null;
  last_error: string | null;
  last_attempts: number | null;
  submissions: { id: string; status: string; parent_id: string | null; error: string | null }[];
};