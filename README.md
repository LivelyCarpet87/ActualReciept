# ActualReciept

Upload receipt photos; a background vision model turns each one into structured transactions; a human
approves them; approved transactions land in an [Actual Budget](https://actualbudget.org) budget —
as one split transaction when a receipt spans multiple categories.

```mermaid
flowchart LR
  U[Upload receipt image] --> J[Parse job queue<br/>SQLite]
  J --> W[Vision model worker]
  W --> H[Harness validation<br/>retry with error feedback]
  H --> R[Receipt page:<br/>review / edit]
  R --> A[Approve]
  A --> S[ActualBudget worker]
  S --> B[Actual Budget server]
```

**Multi-user:** every user owns their receipts, aliases, settings (including their own Actual Budget
credentials) and sync state. Rows are per user; one Actual Budget worker process per user, spawned
lazily by the web server and reaped when idle (the `@actual-app/api` library allows one init per
process).

**Model learning (opt-in, per user):** with the `learning` setting on (Settings page), the vision
model gets a `remember` tool and may persist knowledge for future parses — an alias mapping an
Actual entity id to a short name, or a one-line memory note. Notes are stored as a single capped
text per user (`memories` table, 8k chars), injected into every subsequent system prompt, and
editable/deletable on the Aliases page. The model is instructed to use it sparingly so it never
bloats the prompt.

**Stack:** Next.js 16 + Mantine, SQLite (`next-app/data/receipts.db`), any OpenAI-compatible
vision endpoint, `@actual-app/api`.

## Requirements

- **Node.js 24+** for local runs (the TypeScript workers are executed with native type stripping).
  The Docker image uses `node:24-slim`.
- **An Actual Budget server** you can reach over the network (self-hosted or a hosted instance).
  You will need its URL plus either a sync password or a session token — the same credentials you
  would use to sync a budget from another client. The app keeps a local replica and treats the remote
  server as the source of truth.
- **An OpenAI-compatible endpoint serving a vision-capable chat model** — the receipt image is sent
  to `/v1/chat/completions` as base64. Any server implementing the OpenAI chat-completions + models
  endpoints will do (e.g. Ollama, vLLM, LM Studio, or a hosted provider); the settings page lists
  models the provider reports. Set the base URL / model on the Settings page (or via env) before your
  first parse — there is no built-in endpoint.
- **Docker** + docker compose (recommended path; bare-metal Node 24+ also works).

## Install & run

### Docker (recommended)

The image runs `scripts/launch.mjs` (web server + parse workers as supervised siblings) as the
`node` user; all mutable state lives in the `./data` volume. The default host port is **8231**
(non-standard, so it does not clash with other local dev servers):

```bash
cd next-app
docker compose up -d --build
# open http://localhost:8231
```

Override the port per host without editing files: `WEB_PORT=9000 docker compose up -d --build`.
Per-user settings (Actual credentials, LLM provider) are entered on the Settings page after sign-in;
env vars are only fallbacks for headless runs.

### Local (bare metal)

Requires Node.js 24+ (the TypeScript workers run via native type stripping).

```bash
cd next-app
npm install
cp .env.example .env.local   # optional; sane defaults exist for everything
npm run dev                  # web server on :3000 + parse workers as sibling processes
```

Open http://localhost:3000. `npm run dev` / `npm run start` run `scripts/launch.mjs`, which starts
the Next.js server and `PARSE_WORKERS` parse workers as independent siblings (respawn on crash,
single-instance lock in `data/launch.lock`). Workers can also run standalone: `npm run worker`,
`npm run worker:actual`.

### First-run quickstart

1. **Register** the first account on `/login` — the first account ever created becomes **admin**
   (admin console at `/admin`, linked in the navbar for admins).
2. Sign in, open **Settings** and fill in: your Actual Budget server URL + sync password (or session
   token), and the LLM provider base URL / key / model. These are per-user settings; the budget
   worker picks up credential changes without a restart.
3. **Upload** a receipt image on the home page. *Upload* stores the image only; *Parse* stores and
   enqueues a parse job immediately.
4. Open the receipt page: the model's reasoning streams live while it works. The harness validates
   the structured output; failed jobs retry with the error fed back to the model.
5. Review the parsed transaction (edit fields if needed), then **Submit to Actual**. Dry-run vs real
   is a server-side setting (switch on the settings page), not a per-job flag — dry runs still travel
   the same submission path.
6. After submission the receipt is archived and scheduled for deletion after 7 days. The settings
   page shows sync state and offers **Resync** (reconcile local↔server) and **Reset** (discard the
   local replica, re-download from the server) behind a confirm modal.
7. Optionally map opaque Actual entity ids to short names on the **Aliases** page; the parse prompt
   prefers those names.

## Configuration

Environment variables are fallbacks: per-user rows on the settings page take precedence, then env,
then built-in defaults.

| Variable | Purpose | Default |
|---|---|---|
| `OPENAI_COMPATIBLE_BASE_URL` / `_API_KEY` / `_MODEL` | LLM fallback for headless/worker-only runs | none (configure on the settings page) |
| `ACTUAL_SERVER_URL`, `ACTUAL_SYNC_USER`, `ACTUAL_SESSION_TOKEN` / `ACTUAL_SYNC_PASSWORD` | Actual Budget fallback credentials | none (enter per user on settings page) |
| `ACTUAL_SYNC_INTERVAL_MINUTES` | fallback scheduled sync interval for the budget worker | `5` |
| `DRY_RUN` | server-wide dry-run fallback | `false` |
| `MAX_PARSE_ITERATIONS` | cap on the model→harness retry loop per job | `50` |
| `PARSE_WORKERS` | parse worker count for dev/start/docker | `1` |
| `ACTUAL_IDLE_EXIT_MINUTES` | idle reaper for per-user budget workers | `10` |
| `OIDC_DISCOVERY_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | enable generic OIDC sign-in (dormant unless set) | unset |
| `OIDC_ADMIN_GROUP` | a userinfo/id-token `groups` claim value that grants admin | unset |

Runtime system flags (admin-controlled on `/admin`, stored in `system_settings`): `password_login`,
`registration_password`, `oidc_login`, `registration_oidc`. Password registration/login each 403
while their flag is off; the login page hides disabled paths via the public `/api/auth/config`.
Unknown OIDC identities auto-register only while `registration_oidc` is on. The OIDC provider config
itself (discovery URL, client id, client secret, admin group) is also editable on `/admin`; an env var
of the same name wins and locks the field (shown read-only in the UI).

### OIDC redirect URL

Register this redirect URI with your identity provider (it must match exactly):

```
https://<your-host>/api/auth/oauth/callback
```

The callback URL is derived from the request's `Host` header (or `X-Forwarded-Proto` behind a reverse
proxy), so it follows whatever hostname the app is served on — no extra configuration. For local
development use `http://localhost:3000/api/auth/oauth/callback` (or the port you run on); in Docker
the default published port is 8231, so `http://localhost:8231/api/auth/oauth/callback`. Only the
authorization-code (confidential client) flow is implemented; the client secret is sent at token
exchange, and identity comes from the userinfo endpoint's `email` claim.

### OIDC discovery URL

Set `OIDC_DISCOVERY_URL` (or the "Discovery URL" field on `/admin`) to your provider's OIDC discovery
document — the URL that returns the provider's `/.well-known/openid-configuration` JSON, e.g.

```
https://idp.example.com/.well-known/openid-configuration
```

The app fetches that document once and derives the authorization, token, and userinfo endpoints from
it; nothing else about the provider needs configuring. When the env var is set it locks the field on
the `/admin` page (shown read-only); otherwise the field is editable there and stored in
`system_settings`.

## Docker

```bash
cd next-app
docker compose up -d --build     # or: docker build -t actualreceipt . && docker run ...
```

The image runs `scripts/launch.mjs start` (web + N parse workers). Data lives in the `./data`
volume (SQLite + uploads). If your Actual Budget server blocks the Docker bridge subnet, run the
web service with `network_mode: host` (and move the port mapping into the app's `PORT` env).

## Current features

- Per-user receipt pipeline with live SSE streaming of the model's reasoning and the parse verdict
- Harness validation with error-feedback retries; human approval gate with structured edits
- Split transactions when a receipt spans multiple categories (see behavior notes below)
- Per-user Actual Budget replica with resync/reset, sync-state badge, entity pickers fed by worker
  snapshots
- Password auth + optional generic OIDC SSO; admin console with user directory, admin-created
  accounts and access flags
- Alias mapping page; mobile-first UI (Tailwind conditional modifiers over Mantine)

## Transaction & sync behavior

**Split transactions** (built in `scripts/actual-worker.mjs:buildTransactions`, the import boundary):

- Parsed line items are aggregated per category (line totals, tax, discounts; per-category notes list
  item names with unit price and qty).
- A receipt spanning **more than one category** imports as **one split transaction**: a parent carries
  the total amount, date, account and payee; one child per category carries that category's amount
  (`parent_id` / `is_child`). The parent amount always equals the sum of the children.
- A receipt with **one category** imports as one plain transaction; no split.
- `imported_id` is set to the receipt id, which makes reconciliation idempotent per receipt on the
  Actual server.
- Dates are normalized to `YYYY-MM-DD` here: the Actual schema rejects timestamps, while the harness
  keeps the time for display. A missing date falls back to today.

**Sync** (local replica ↔ authoritative remote server):

- The budget worker keeps a local cache of the budget (`next-app/data/actual/<profile>`); the remote
  Actual server is the source of truth. When the remote is slow or down, pushes fail and the local
  replica diverges — ambiguous submissions land in `unknown` and wait for the human gate rather than
  retrying into a two-generals hole.
- Settings-page commands **Resync** (`api.sync()`, reconciles both directions) and **Reset** (discard
  local cache, re-download from the server) are queued per user in `commands` and executed by the
  budget worker one per tick.
- Outcomes land in the per-user `sync_status` row; the UI shows the last sync time and hides the error
  line once a later sync has succeeded.

## Code map

| Path | Role |
|---|---|
| `app/page.tsx` | Home: upload + receipt list, live-refreshed via SWR |
| `app/receipts/[id]/` | Manage page: SSE-streamed parse output, approve, delete |
| `app/admin/` | Admin console (server-gated on `is_admin`) |
| `app/aliases/page.tsx`, `app/settings/page.tsx` | Alias + budget settings editors |
| `components/SiteNav.tsx` | Shared header nav (active-link highlight, Admin link for admins) |
| `app/api/**/route.ts` | REST routes: auth (register/login/logout/me/config/oauth), upload, receipts, aliases, settings, actual entities/sync, admin |
| `lib/auth.ts`, `lib/session.ts` | scrypt hashing, session cookies, per-route 401s, SSR page gate |
| `lib/oidc.ts` | Generic OIDC discovery + authorization-code exchange (zod-validated) |
| `lib/actualPool.ts` | spawns one actual-worker per user on demand, idle reaper, kills children on shutdown |
| `lib/db.ts` | SQLite connection, schema, lazy open, atomic job claim + orphan recovery |
| `lib/parseCommon.ts`, `lib/parseStream.ts` | Zod schemas, system prompt, validation harness; model-stream loop |
| `lib/settings.ts` | Per-user settings + system flags; env fallback; workers watch changed keys |
| `lib/actualCache.ts`, `scripts/actual-worker.mjs` | Budget sibling: per-user connection, pumps `submissions`, pushes entity snapshots |
| `lib/context.ts`, `lib/types.ts` | Prompt context shape; wire types crossing process boundaries |
| `scripts/parse-worker.mjs` | Standalone background LLM executor process |
| `scripts/launch.mjs` | Starts next server + parse workers as siblings (respawn, lock, heartbeat) |
| `scripts/dbq.mjs` | Read-only SQL query helper |

## API surface

- `POST /api/upload`, `GET /api/receipts`, `GET /api/receipts/[id]`
- `POST /api/receipts/[id]/parse` (SSE; enqueues/attaches a job and streams its output)
- `POST /api/receipts/[id]/approve`, `POST /api/receipts/[id]/delete`, `GET /api/receipts/[id]/file`
- `POST /api/submissions/[id]/resolve` (human gate for unknown/error submissions)
- `GET/POST/DELETE /api/aliases`, `GET/PUT /api/settings`, `GET /api/settings/models`
- `GET/PUT /api/memory` (the user's model-memory text; only meaningful when `learning` is on)
- `GET /api/actual/entities`, `GET/POST /api/actual/sync`
- `POST /api/auth/register|login|logout`, `GET /api/auth/me`, `GET /api/auth/config`
- `GET /api/auth/oauth/start`, `GET /api/auth/oauth/callback` (404 while OIDC is off)
- `GET/POST /api/admin/users`, `GET/PUT /api/admin/settings` (admin only)

## Schema

Receipt lifecycle lives in `receipts.status`; the parse/retry loop in `jobs.status`; submission in
`submissions.status`. Each status means exactly one thing.

| Table | Owns | Statuses |
|---|---|---|
| `receipts` | upload → archive → delete | `uploaded` → `parsing` → `parsed`/`failed` → `archived` → `deleted` |
| `jobs` | parse, retry, steer, verdict | `pending` → `running` → `completed`/`failed` |
| `submissions` | ActualBudget submission | `pending` → `submitting` → `submitted`/`dry_run_submitted`/`error`/`unknown`/`cancelled` |
| `entity_snapshots` | entity lists pushed by the budget worker (one row per profile+type) | — |
| `workers` | liveness heartbeat per worker uid | — |
| `users`, `sessions` | accounts and login sessions | — |
| `settings` | per-user key/value settings (credentials, provider, dry_run) | — |
| `system_settings` | admin-controlled access flags | — |
| `commands` | web→budget-worker control channel (resync / reset), per user | `pending` → `running` → `done`/`error` |
| `sync_status` | per user: last successful sync, last error | — |

Full DDL is in `ROADMAP.md`.

## Roadmap

See `ROADMAP.md` for the full flow, schema, phased plan with measurable acceptance goals, and
progress tracking.