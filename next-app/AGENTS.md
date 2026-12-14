<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project notes (ActualReciept)

- Flow, feature map and schema overview: root `README.md`; phase plan and DDL: `ROADMAP.md`.
- Processes: `scripts/launch.mjs` starts the Next server and `scripts/parse-worker.mjs` as siblings
  (respawn on crash). The ActualBudget connection lives in a forked child `scripts/actual-worker.mjs`,
  reached over IPC from `lib/actualCache.ts`, so a broken budget sync cannot take the web server down.
- Jobs: SQLite via `lib/db.ts` (WAL). Claims are atomic:
  `UPDATE jobs SET assigned_worker=? ... WHERE assigned_worker IS NULL RETURNING *`; a dead worker's
  `running` rows are recovered from the `updated_at` heartbeat. One status meaning per table:
  `receipts` (upload lifecycle), `jobs` (parse/retry loop), `submissions` (budget import).
  Dry-run vs real submission is a server-wide setting, never a per-job flag.
- Model output is gated by the Zod harness in `lib/parseCommon.ts`; failed jobs retry with the harness
  error fed back to the model (`payload.lastError`) up to `MAX_PARSE_ITERATIONS`.
- UI: Mantine plus Tailwind utilities with preflight disabled (Mantine keeps its own reset).
  Mobile-first: stacked cards below `sm`, tables at `sm+` wrapped in `overflow-x-auto`.
  SWR: 30s idle `refreshInterval`, revalidate on focus, `mutate()` after mutations.
- Checks: `npm run lint` and `npx tsc --noEmit`. No unit-test runner; end-to-end checks drive a
  browser against a dev server.
