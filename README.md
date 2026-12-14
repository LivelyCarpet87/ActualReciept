# ActualReciept

Receipt → ActualBudget.

Web app to upload receipt images, enqueue a background **job**, have a worker run an OpenAI-compatible
vision model, check the output with a **harness**, and submit approved transactions to ActualBudget
via the TypeScript `@actual-app/api` package.

**Flow:** upload → enqueue job → worker runs LLM → harness checks validity → (retry on failure) →
display output → user proposes edits → approve → ActualBudget worker submits (dry-run **or** real,
one shared path) → status updated, receipt pending deletion in 7 days.

**Stack:** Next.js 16 + Mantine, SQLite `next-app/data/receipts.db`, OpenAI-compatible endpoint,
`@actual-app/api`.

## Run

```bash
cd next-app
npm install
npm run dev
```

Open http://localhost:3000

`npm run dev` (and `npm run start`) starts the web server, N parse workers and one budget worker
as independent sibling processes via `scripts/launch.mjs` (respawn on crash, single-instance lock in
`data/launch.lock`, heartbeat monitor kills a wedged budget worker). `PARSE_WORKERS` sets the parse
worker count (default 1). Workers can also run standalone: `npm run worker`, `npm run worker:actual`.

## Docker

```bash
cd next-app
docker build -t actualreceipt .
docker run -p 3000:3000 -v "$PWD/data:/app/data" actualreceipt
```

The image CMD runs `scripts/launch.mjs start` (`next start` + worker). `next-app/supervisord.conf`
is provided for environments whose package manager is reachable (this host's docker build network
is not).

## Env vars

- `OPENAI_COMPATIBLE_BASE_URL`
- `OPENAI_COMPATIBLE_API_KEY`
- `OPENAI_COMPATIBLE_MODEL`
- `ACTUAL_SERVER_URL`
- `ACTUAL_SYNC_USER`
- `ACTUAL_SESSION_TOKEN` or `ACTUAL_SYNC_PASSWORD`
- `DRY_RUN=true|false`
- `MAX_PARSE_ITERATIONS`
- `PARSE_WORKERS` (parse worker count for `npm run dev` / `start`)

Env vars are fallbacks: the settings page (`/settings`) stores the same values in the SQLite
`settings` table, which takes precedence once a row exists. Provider keys/model and budget
credentials edited there apply to new parse jobs; the budget worker picks up credential changes
without a restart, so no redeploy is needed.

## Current features

- Upload receipt images (sha256 dedupe)
- Upload auto-enqueues a background parse **job**; model output is checked by a harness
- Worker runs the vision model, a harness records a parse verdict, failed jobs retry with error feedback
- Human approval gate with structured edits (persisted to `edited_data`)
- Submit to ActualBudget via TS API; **dry-run and real share one code path** (dry-run is a server
  setting with a switch on the settings page, not a per-job flag)
- Manage page lists submissions with per-status badges and human-gate buttons (retry / mark submitted /
  cancel) for `unknown`/`error` outcomes; a stale-entities banner appears when the budget worker stops
  pushing snapshots
- Budget worker sync controls on the settings page: last sync time, Resync (reconcile local↔server) and
  Reset (discard local cache, re-download from the authoritative server) behind a confirm modal
- Per-receipt parse/approval status on the home page; live streaming via SSE from the single
  parse endpoint (parse and reparse are the same endpoint, distinguished by request body)
- SQLite storage, uploads under `next-app/data/uploads`
- Settings page for budget credentials, LLM provider base URL/key, and model (fetched from the
  provider as a dropdown); aliases page maps entity ids to short names the model should prefer

## Transaction & sync behavior

**Split transactions** (built in `scripts/actual-worker.mjs:buildTransactions`, the import boundary):

- Parsed line items are aggregated per category (line totals, tax, discounts; per-category notes list
  item names with unit price and qty).
- A receipt spanning **more than one category** imports as **one split transaction**: a parent carries
  the total amount, date, account and payee; one child per category carries that category's amount
  (`parent_id` / `is_child`). The parent amount always equals the sum of the children — the first
  child is adjusted so the child sum equals the receipt total.
- A receipt with **one category** imports as one plain transaction; no split.
- `imported_id` is set to the receipt id, which makes reconciliation idempotent per receipt on the
  Actual server.
- Dates are normalized to `YYYY-MM-DD` here: the Actual schema rejects timestamps, while the harness
  keeps the time for display. A missing date falls back to today.

**Sync** (local replica ↔ authoritative remote server):

- The budget worker keeps a local cache of the budget (`next-app/data/actual/<profile>`); the remote
  Actual server is the source of truth. The API library pushes local changes on its own schedule; when
  the remote is slow or down, pushes fail and the local replica diverges — ambiguous submissions then
  land in `unknown` and wait for the human gate rather than retrying into a two-generals hole.
- The settings page exposes two user-gated commands (queued in the `commands` table, executed by the
  budget worker one per tick): **Resync** calls `api.sync()` to reconcile local↔remote in both
  directions; **Reset** shuts the API down, deletes the local cache and re-downloads the budget from
  the server, so local becomes an exact copy of remote (local-only changes are lost).
- Outcomes land in the singleton `sync_status` row (last successful sync, last error). The settings UI
  shows the last sync time and hides the error line once a later sync has succeeded.

## Code map

| Path | Role |
|---|---|
| `app/page.tsx` | Home: upload + receipt list, live-refreshed via SWR |
| `app/receipts/[id]/` | Manage page: SSE-streamed parse output, approve, delete |
| `app/aliases/page.tsx`, `app/settings/page.tsx` | Alias + budget settings editors |
| `components/SiteNav.tsx` | Shared header nav (active-link highlight) |
| `app/api/**/route.ts` | REST routes: upload, receipts list/detail/parse/approve/delete/file, aliases, actual entities |
| `lib/db.ts` | SQLite connection, schema, atomic job claim + orphan recovery |
| `lib/parseCommon.ts` | Zod schemas, system prompt, tools, validation harness |
| `lib/receiptStreamHelper.ts` | Streams the vision model loop (reasoning, content, tool calls) |
| `lib/actual.ts` | `@actual-app/api` wrapper; dry-run/real share one path |
| `lib/settings.ts` | App settings store: SQLite key/value rows, env fallback; workers watch changed keys |
| `lib/actualCache.ts`, `scripts/actual-worker.mjs` | Budget sibling: connects per settings profile, pumps `submissions`, pushes entity snapshots |
| `lib/context.ts`, `lib/types.ts` | Prompt context shape; wire types crossing process boundaries |
| `scripts/parse-worker.mjs` | Standalone background LLM executor process |
| `scripts/launch.mjs` | Starts next server + parse workers + budget worker as siblings (respawn, lock, heartbeat) |
| `scripts/dbq.mjs` | Read-only SQL query helper |

## API surface

- `POST /api/upload`
- `GET /api/receipts`
- `GET /api/receipts/[id]`
- `POST /api/receipts/[id]/parse` (SSE; enqueues/attaches a job and streams its output)
- `POST /api/receipts/[id]/approve`
- `POST /api/submissions/[id]/resolve` (human gate for unknown/error submissions: retry, mark submitted, cancel)
- `POST /api/receipts/[id]/delete`
- `GET/POST/DELETE /api/aliases`
- `GET/PUT /api/settings`
- `GET /api/settings/models`
- `GET /api/actual/entities` (ActualBudget payees/accounts/categories for pickers)
- `GET/POST /api/actual/sync` (sync status + resync/reset commands for the budget worker)

## Schema

Receipt lifecycle lives in `receipts.status`; the parse/retry loop lives in `jobs.status`; submission
lives in `submissions.status`. Each status means exactly one thing.

| Table | Owns | Statuses |
|---|---|---|
| `receipts` | upload → archive → delete | `uploaded` → `parsing` → `parsed`/`failed` → `archived` → `deleted` |
| `jobs` | parse, retry, steer, verdict | `pending` → `running` → `completed`/`failed` |
| `submissions` | ActualBudget submission | `pending` → `submitting` → `submitted`/`dry_run_submitted`/`error`/`unknown`/`cancelled` |
| `entity_snapshots` | entity lists pushed by the budget worker (one row per profile+type) | — |
| `workers` | liveness heartbeat per worker uid | — |
| `settings` | key/value app settings (credentials, provider, dry_run) | — |
| `commands` | web→budget-worker control channel (resync / reset) | `pending` → `running` → `done`/`error` |
| `sync_status` | singleton: last successful sync, last error | — |
- Submission is written by the approve endpoint and imported by the ActualBudget worker under the server-wide
`DRY_RUN` mode; dry-run vs. real is a setting, not a per-job flag. Full DDL is in `ROADMAP.md`.

## Roadmap

See `ROADMAP.md` for the full flow, the schema, phased plan with measurable acceptance goals, and
progress tracking. Authentication (register/enroll, sign-in, per-user budget config) is intentionally
deferred and is out of scope for the current phases.
