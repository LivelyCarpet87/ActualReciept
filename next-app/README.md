# next-app

Next.js 16 web app for the receipt → parse → approve → ActualBudget flow.
Flow, schema, env vars and the code map live in the [root README](../README.md).

## Run

Preferred: Docker from the repo root (`docker compose up -d --build`, http://localhost:8231 — see
the root README). Bare metal:

```bash
npm install
npm run dev        # next dev + parse worker as siblings (scripts/launch.mjs)
npm run dev:next   # web server only
npm run worker     # parse worker only
```

## Checks

```bash
npm run lint       # eslint
npx tsc --noEmit  # typecheck
```