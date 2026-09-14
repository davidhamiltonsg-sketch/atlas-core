# Atlas Core

A personal portfolio-governance app (Next.js + Prisma/libSQL) that runs two constitution-governed portfolios, selected by who logs in:

- **Atlas Core v1.2** (David) — USD retirement portfolio to 2045: VWRA 66 / SMHLN 8 / VFEA 14 / MMLP 4 / IBIT 8.
- **Silicon Brick Road v1.1** (Dami) — SGD flexible medium-term growth: VWRA 60.8 / EQAC 9.5 / SMH 4.75 / BTC 4.75 / DBMFE 14.25 / IBKR 0.95 / A35 5 (held, no further contributions).

Rule numbers live in one place (`lib/portfolio-spec.ts`); contract checks fail the build the moment the engine, seed, or served constitution drift from it.

## Setup

```bash
npm install
npx prisma generate
npm run dev
```

## Key environment variables

- `DATABASE_URL` (+ `DATABASE_AUTH_TOKEN` for Turso/libSQL)
- `SESSION_SECRET` — session cookie signing
- `CRON_SECRET` — bearer token the cron endpoints require
- `RESEND_API_KEY` (+ `EMAIL_FROM`) — email digests
- IBKR Flex: `IBKR_FLEX_TOKEN`, `IBKR_FLEX_QUERY_ID`, `IBKR_FLEX_QUERY_ID_ACTIVITY` (Atlas) and `IBKR_SBR_FLEX_TOKEN`, `IBKR_SBR_FLEX_QUERY_ID`, `IBKR_SBR_FLEX_QUERY_ID_ACTIVITY` (SBR)
- IBKR Flex email-delivery webhook (`/api/webhooks/ibkr-flex-email`, alternative to the polling path above): `RESEND_WEBHOOK_SECRET` (from the Resend webhook's signing secret) + `IBKR_FLEX_EMAIL_RECIPIENT` (the dedicated inbound address) + `IBKR_FLEX_ACCOUNT_ID` / `IBKR_SBR_FLEX_ACCOUNT_ID` (routes an inbound statement to the right portfolio by IBKR account number)
- Optional: `FINNHUB_API_KEY`, `ANTHROPIC_API_KEY`

## Cron schedule (vercel.json / railway.toml)

- `/api/cron/sync-holdings` — `0 10 * * *` and `0 15 * * *` (IBKR sync, twice daily). Moved off
  the original single `0 22 * * *` slot (10pm UTC = 6pm New York) because that sits squarely
  inside the window IBKR's Flex report engine is documented as busiest — every run failed
  there for weeks before anyone noticed. Confirmed via Vercel's own runtime logs that the route
  was ALSO genuinely timing out at its old 60s `maxDuration` on a real, in-progress sync — not
  a plan-tier cron-frequency limit as first suspected — since fetching multiple books/report
  types sequentially can legitimately take longer than that; raised to 180 in
  `app/api/cron/sync-holdings/route.ts`. `.github/workflows/ibkr-sync-backstop.yml` also hits
  this same endpoint every 4 hours (plus a manual "Run workflow" button) as an independent
  backstop, since Vercel's own cron history is invisible from here and a misconfigured
  `CRON_SECRET` fails with only a server-side log line, no owner-facing signal.
- `/api/cron/daily` — `45 10 * * *` (governance digest)
- `/api/cron/monthly` — `0 0 14 * *` (dealing-window reminder)
- `/api/cron/annual` — `0 0 1 1 *` (annual audit reminder)

## Checks & tests

`npm run check` runs the spec/money/ingest/valuation/boundary contract checks plus `tsc --noEmit`; `npm test` runs the vitest suites. Run both before committing. See `MIGRATION.md` for deploy/migration notes.
