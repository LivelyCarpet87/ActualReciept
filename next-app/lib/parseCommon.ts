/**
 * Shared parse contract: zod schemas for the model's output, the system prompt
 * builder, tool definitions, and the validation harness (validateParsed) that
 * gates every job before its result is shown for approval.
 */
import OpenAI from 'openai';
import { z } from 'zod';
import { evaluate } from 'mathjs';
import { getSetting } from './settings.ts';
import db from './db.ts';
import { appendMemory, learningEnabled } from './memory.ts';
import type { BudgetContext } from './types.ts';
import type { ChatCompletionTool } from 'openai/resources/chat/completions';

/** Resolved per call so settings-page edits apply to the next job, no restart. */
export function currentModel(userId: string | null): string {
  return getSetting(userId, 'openai_model');
}

export function llm(userId: string | null): OpenAI {
  return new OpenAI({ baseURL: getSetting(userId, 'openai_base_url'), apiKey: getSetting(userId, 'openai_api_key') });
}

export const ItemSchema = z.object({
  item_name: z.string().max(24),
  qty: z.number().int().positive(),
  unit_price_cents: z.number().int().nonnegative(),
  line_total_cents: z.number().int().nonnegative(),
  categoryId: z.string(),
  tax_cents: z.number().int().nonnegative(),
  discount_cents: z.number().int().nonnegative(),
  discount_note: z.string().nullable()
});

export const ParsedSchema = z.object({
  transaction_description: z.string().max(32).describe('Store or vendor name only; never dates, amounts, or extra text'),
  transactionDate: z
    .string()
    .nullable()
    .describe('ISO 8601 date (YYYY-MM-DD); include time as YYYY-MM-DDTHH:MM:SS only when the receipt shows one'),
  accountId: z.string(),
  payeeId: z.string().nullable(),
  payeeUnknown: z.boolean(),
  payeeJustification: z.string(),
  total_cents: z.number().int().nonnegative().describe('Amount paid in cents, i.e., total amount charged to the customer after discounts and taxes'),
  items: z.array(ItemSchema).min(1)
});

// Sanctioned failure contract: when the image is unreadable or not a receipt,
// the model reports {"failure": "<reason>"} instead of fabricating plausible data.
export function parseFailure(obj: unknown): string | null {
  const f = obj && typeof obj === 'object' && 'failure' in obj ? (obj as Record<string, unknown>).failure : undefined;
  return typeof f === 'string' && f.trim() ? f.trim() : null;
}

export type Parsed = z.infer<typeof ParsedSchema>;
export type ParsedItem = Parsed['items'][number];

export function validateParsed(obj: unknown) {
  if (parseFailure(obj)) return false;
  try {
    ParsedSchema.parse(obj);
    return true;
  } catch {
    return false;
  }
}

export function buildSystemPrompt(ctx: BudgetContext) {
  const payeesList = ctx.payees.map(p => `${p.id}|${p.name}`).join('; ');
  const accountsList = ctx.accounts.map(a => `${a.id}|${a.name}`).join('; ');
  const catsList = ctx.categories.map(c => `${c.id}|${c.name}`).join('; ');
  const payeeAliases = Array.from(ctx.aliases.payees.entries()).map(([id, al]) => `${id} aliases: ${al.join(', ')}`).join('\n');
  const accountAliases = Array.from(ctx.aliases.accounts.entries()).map(([id, al]) => `${id} aliases: ${al.join(', ')}`).join('\n');
  const catAliases = Array.from(ctx.aliases.categories.entries()).map(([id, al]) => `${id} aliases: ${al.join(', ')}`).join('\n');
  return `You are a receipt parser for ActualBudget.

Output ONLY a JSON object with:
transaction_description: string // max 32 characters, short human-readable description for the transaction to help user remember it, e.g. "Walmart groceries 2026-11-14"
transactionDate: string|null (YYYY-MM-DD)
accountId: string  // mandatory, never null, must be chosen from provided accounts list
payeeId: string|null  // must be chosen from provided payees list, never invent a new payee
payeeUnknown: boolean
payeeJustification: string
total_cents: integer // The total amount paid from the account to the payee in this transaction

items: array, each item with:
item_name: string  // max 24 characters
qty: number
unit_price_cents: integer
line_total_cents: integer
categoryId: string  // mandatory, must be chosen from provided categories list
tax_cents: integer
discount_cents: integer
discount_note: string|null

Known accounts:
${accountsList || 'none'}

Known payees:
${payeesList || 'none'}

Known categories:
${catsList || 'none'}

Aliases for matching:
Payee aliases:
${payeeAliases || 'none'}
Account aliases:
${accountAliases || 'none'}
Category aliases:
${catAliases || 'none'}

User memory (notes from past receipts; consult when categorizing, but never override the actual entity lists):
${ctx.memory || '(none)'}

Rules:
- Process information in reciepts line-by-line, not by visual clustering.
- accountId and payeeId must be selected from the provided lists using the most applicable/similar option, considering aliases. Do NOT invent new IDs. Do NOT return human-readable names for account/payee/category; only return IDs.
- If no suitable payee matches, set payeeId to null, payeeUnknown to true and provide payeeJustification.
- accountId, categoryId are mandatory, never null.
- Categorize items: choose categoryId for each item, weighting item_name over merchant context.
- Items must not be empty.
- Keep item_name under 24 characters. Use validate_item_names tool to check length.
- Item names should be descriptive and generic, focusing on what the item is rather than brand names. Infer a human-readable description from receipt text/contractions, e.g., prefer "milk 1L" over "BrandX Premium Milk". Prioritize description over branding.
- When selecting categoryId, weight the item_name strongly over contextual information such as store/merchant. Prefer category that best matches the item name, even if merchant context suggests otherwise.
- Apply discounts and taxes in the order they are indicated on the receipt. Do NOT assume a fixed order. If the receipt shows discount before tax, apply discount first then tax; if tax before discount, apply accordingly. Use prorate_int for any prorating.
- Discount handling: If a discount amount is shown but it is unclear which item(s) it applies to, or if a single discount applies to multiple different items, use prorate_int to split the discount across all items proportionally to their line totals. If the receipt explicitly associates a discount with specific item(s), apply it directly to those items without prorating.
- line_total_cents is the amount before discount and taxes. unit_price_cents should be rounded to the nearest cent and does not need to add up perfectly.
- Sum of items (line_total_cents + tax_cents - discount_cents) must equal total_cents.
- Amounts are in cents, integer.
- transactionDate must be ISO 8601 (YYYY-MM-DD). Include the time (YYYY-MM-DDTHH:MM:SS) only when the receipt shows a transaction time; otherwise use date-only.
- transaction_description is the store/vendor name only (e.g. "Whole Foods"); never embed dates, totals, or other text in it.
- For items with discount_cents > 0, provide discount_note as a concise description of the discount, e.g. "25% off", "Buy 1 Get 1 50% Off", "$10 off". Keep it short, no extra explanation.
- You MUST use prorate_int for all prorations. Never perform prorating using your own reasoning. Manual prorating is forbidden. Calculate may be used for arithmetic if helpful, but is optional.
- You have access to tools:
  * calculate(expression: string): performs safe arithmetic with +, -, *, /, parentheses, and rounding. Optional for numeric computations.
    Example input: {"expression": "12.34 * 100"}
    Example output: 1234
  * prorate_int(total: integer, weights: integer[]): splits an integer total across weights proportionally, distributing remainder to largest fractional parts so the returned integers sum exactly to total. Use it for allocating taxes or discounts across items. Pass total in cents and weights as integers.
    Example input: {"total": 100, "weights": [33, 33, 34]}
    Example output: [33, 33, 34]
    Example with remainder: {"total": 100, "weights": [1, 1, 1]} -> output [34, 33, 33] sum = 100
  * validate_item_names(names: string[]): validates each item name length <=24 chars. Returns list of names that are too long.
    Example input: {"names": ["Very Long Item Name That Exceeds Limit", "Short"]}
    Example output: ["Very Long Item Name That Exceeds Limit"]
  * validate_uids(accountId: string|null, payeeId: string|null, categoryIds: string[]): validates IDs against known lists. Returns errors for unknown IDs.
    Example input: {"accountId": "abc", "payeeId": null, "categoryIds": ["x","y"]}
    Example output: {"valid": false, "errors": ["accountId not found", "categoryId y not found"]}
  * remember(kind, ...): persist knowledge for FUTURE parses. kind='alias' with entity_type/entity_id/alias maps an Actual entity id to a short name; kind='memory' with note stores one concise line. Use SPARINGLY: only when the user corrected a choice, or a recurring pattern (merchant→category, payee→account) will clearly help future receipts. Never record one-off trivia; the memory is capped and shown to the model on every future parse.
- If the image is not a readable receipt (blank, illegible, cropped, or contains no transaction data), do NOT fabricate plausible data. Output exactly {"failure": "<concise reason>"} and nothing else. This is the sanctioned way to report failure.
- Output valid JSON only, no extra text.`;
}

export const tools: ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'calculate',
      description: 'Perform simple arithmetic: addition, subtraction, multiplication, division, rounding.',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: 'Arithmetic expression using numbers and +-*/().' }
        },
        required: ['expression']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'prorate_int',
      description: 'Prorate an integer total across a list of weights so the results sum exactly to the original total.',
      parameters: {
        type: 'object',
        properties: {
          total: { type: 'integer' },
          weights: { type: 'array', items: { type: 'integer' } }
        },
        required: ['total','weights']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'validate_item_names',
      description: 'Validates item names length <=24 chars.',
      parameters: {
        type: 'object',
        properties: {
          names: { type: 'array', items: { type: 'string' } }
        },
        required: ['names']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'validate_uids',
      description: 'Validates accountId, payeeId, categoryIds against known lists.',
      parameters: {
        type: 'object',
        properties: {
          accountId: { type: ['string','null'] },
          payeeId: { type: ['string','null'] },
          categoryIds: { type: 'array', items: { type: 'string' } }
        },
        required: ['accountId','payeeId','categoryIds']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'remember',
      description:
        'Persist knowledge for FUTURE parses: an alias mapping an entity id to a short name, ' +
        'or a one-line memory note. Use sparingly — only when it would genuinely improve future ' +
        'receipt processing (e.g. the user corrected a category/payee choice, or a recurring ' +
        'merchant pattern emerged). Do not record one-off trivia.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['alias', 'memory'], description: "'alias' to map an entity id to a short name; 'memory' for a free-form note." },
          entity_type: { type: 'string', enum: ['payee', 'account', 'category'], description: "Required for kind=alias." },
          entity_id: { type: 'string', description: 'Required for kind=alias.' },
          alias: { type: 'string', description: 'Required for kind=alias.' },
          note: { type: 'string', description: 'Required for kind=memory: one concise line.' }
        },
        required: ['kind']
      }
    }
  }
];

export const safeCalculate = (expr: string) => {
  try {
    const result = evaluate(expr);
    if (typeof result !== 'number' || !isFinite(result)) {
      return { error: 'Result is not a finite number' };
    }
    return result;
  } catch (e) {
    return { error: 'Calculation error: ' + ((e as Error)?.message || 'unknown') };
  }
};

export const prorateInt = (total: number, weights: number[]) => {
  if (!weights.length) return [];
  const sumWeights = weights.reduce((a,b)=>a+b,0);
  if (sumWeights === 0) return weights.map(()=>0);
  const raw = weights.map(w => total * w / sumWeights);
  const floored = raw.map(v => Math.floor(v));
  const remainder = total - floored.reduce((a,b)=>a+b,0);
  const fractions = raw.map((v,i)=>({i, frac: v - Math.floor(v)}));
  fractions.sort((a,b)=>b.frac - a.frac);
  for (let i=0; i<remainder; i++) {
    floored[fractions[i % fractions.length].i] += 1;
  }
  return floored;
};

export function executeTool(fnName: string, args: Record<string, unknown>, ctx: Pick<BudgetContext, 'payees' | 'accounts' | 'categories'> & { userId?: string | null }) {
  if (fnName === 'calculate') {
    return safeCalculate(String(args.expression ?? ''));
  }
  if (fnName === 'prorate_int') {
    const total = Number(args.total) || 0;
    const weights = Array.isArray(args.weights) ? args.weights.map(Number) : [];
    return prorateInt(total, weights);
  }
  if (fnName === 'validate_item_names') {
    const names = Array.isArray(args.names) ? args.names : [];
    return names.filter(n => typeof n === 'string' && n.length > 24);
  }
  if (fnName === 'validate_uids') {
    const accountId = typeof args.accountId === 'string' ? args.accountId : null;
    const payeeId = typeof args.payeeId === 'string' ? args.payeeId : null;
    const categoryIds = Array.isArray(args.categoryIds) ? args.categoryIds : [];
    const errors = [];
    const accountIds = new Set(ctx.accounts.map(a => a.id));
    const payeeIds = new Set(ctx.payees.map(p => p.id));
    const categoryIdsSet = new Set(ctx.categories.map(c => c.id));
    if (accountId && !accountIds.has(accountId)) errors.push(`accountId ${accountId} not found`);
    if (payeeId && !payeeIds.has(payeeId)) errors.push(`payeeId ${payeeId} not found`);
    for (const cid of categoryIds) {
      if (!categoryIdsSet.has(cid)) errors.push(`categoryId ${cid} not found`);
    }
    return { valid: errors.length === 0, errors };
  }
  if (fnName === 'remember') {
    // Learning tool: persist an alias or a memory note for future parses.
    // Gated by the per-user `learning` flag; no-ops when disabled.
    const userId = ctx.userId ?? null;
    if (!userId || !learningEnabled(userId)) return { ok: false, reason: 'learning disabled' };
    const kind = String(args.kind ?? '');
    if (kind === 'alias') {
      const entityType = String(args.entity_type ?? '');
      const entityId = String(args.entity_id ?? '');
      const alias = String(args.alias ?? '');
      if (!entityType || !entityId || !alias) return { ok: false, reason: 'missing fields' };
      db.prepare('INSERT OR IGNORE INTO aliases (user_id, entity_type, entity_id, alias) VALUES (?, ?, ?, ?)')
        .run(userId, entityType, entityId, alias);
      return { ok: true };
    }
    if (kind === 'memory') {
      const note = String(args.note ?? '');
      if (!note.trim()) return { ok: false, reason: 'empty note' };
      appendMemory(userId, note);
      return { ok: true };
    }
    return { ok: false, reason: 'unknown kind' };
  }
  return null;
}
