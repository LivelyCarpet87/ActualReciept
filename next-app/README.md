# next-app

Next.js 16 web app for the receipt → parse → approve → ActualBudget flow.
Flow, schema, env vars and the code map live in the [root README](../README.md).

## Run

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