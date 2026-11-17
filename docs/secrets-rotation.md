# Secrets rotation — Atlas Core

One-off verification + ongoing cadence for the credentials this app runs on.
No secret values are recorded here, ever — only which secrets exist, where
they live, and how to check they are still valid.

## Secrets in use (presence only — see /api/health for a live check)

Authenticated `/api/health` reports presence (never values) for:

| Secret | Purpose | Where it lives |
|---|---|---|
| `SESSION_SECRET` | Signs the `atlas_session` JWT (HS256, 7-day expiry) | Vercel env |
| `DATABASE_URL` / `DATABASE_AUTH_TOKEN` | Turso (libSQL) database | Vercel env |
| `FINNHUB_API_KEY` | Live prices + FX forex rates (server-side only) | Vercel env |
| `RESEND_API_KEY` | All email (digests, monthly, weekly freshness, crash) | Vercel env |
| `RESEND_WEBHOOK_SECRET` | Verifies the IBKR Flex email webhook | Vercel env |
| `CRON_SECRET` | Bearer auth for /api/cron/* | Vercel env |
| `ANTHROPIC_API_KEY` | AI features, where used | Vercel env |
| `IBKR_FLEX_TOKEN`, `IBKR_FLEX_QUERY_ID`, `IBKR_FLEX_QUERY_ID_ACTIVITY`, `IBKR_FLEX_ACCOUNT_ID`, `IBKR_FLEX_EMAIL_RECIPIENT` | Atlas Core IBKR Flex sync | Vercel env |
| `IBKR_SBR_FLEX_TOKEN`, `IBKR_SBR_FLEX_QUERY_ID`, `IBKR_SBR_FLEX_QUERY_ID_ACTIVITY`, `IBKR_SBR_FLEX_ACCOUNT_ID` | SBR IBKR sync (separate set, no fallback between books) | Vercel env |

## One-off verification (issue #122) — partially completed 14–16 Nov 2026

The Vercel API returns 403 for the `dabo-s-projects1` team scope, so the
env-var list could not be inspected from the connector, and nothing was
rotated as part of this work. Verified read-only in the Vercel dashboard on
14 Nov 2026 (project atlas-core → Settings → Environment Variables): all
variables above were present in Production, nothing was changed, rotated or
copied. One flag: Vercel shows an advisory on `DATABASE_URL` ("consider
rotating and saving as Secret") — no action taken. On 16 Nov 2026 the
dashboard check also found `NEXT_PUBLIC_APP_URL` set to the malformed value
`https://https://atlas-core-beta.vercel.app/` (double `https://`); it was
corrected to `https://atlas-core-beta.vercel.app` and production redeployed
(deployment 6YuGHqGW6, Ready). `EMAIL_FROM` exists in Production but is a
write-only Secret — its value cannot be read back from the dashboard, so
whether Atlas mail is sent from Resend's test domain or a verified domain
remains unconfirmed (see lib/email.ts).

What still closes #122: the owner re-checks items 1–5 below in the dashboard
and records the date in the issue. Nothing in this PR rotates a secret.

To verify, in the Vercel dashboard
(https://vercel.com/dabo-s-projects1, project atlas-core → Settings →
Environment Variables), check each row above exists for Production and:

1. `SESSION_SECRET` — present. If it were missing, production logins would
   already fail closed (lib/session.ts throws; middleware redirects to
   /login). Logins work today, so it is present — but confirm it is the
   intended value, not a leftover.
2. `IBKR_FLEX_TOKEN` / `IBKR_SBR_FLEX_TOKEN` + query IDs — run one manual
   sync (or check the last sync log) and confirm it succeeds; a rotated
   Flex token in IBKR that was never copied to Vercel shows up as a sync
   failure, not a login failure.
3. `RESEND_API_KEY` — send one test digest (daily cron) and confirm delivery.
4. `FINNHUB_API_KEY` — confirm the dashboard shows live (not STALE) prices;
   a revoked key degrades silently to stale fallbacks by design.
5. `CRON_SECRET` — confirm the daily/monthly cron jobs return 200 in the
   Vercel cron logs.

Record the date of this check in the issue (#122) when done, then close it.

## Rotation cadence

- **Every 12 months, or immediately after any suspected exposure:**
  rotate `SESSION_SECRET`, `CRON_SECRET`, and `RESEND_WEBHOOK_SECRET`.
  Rotating `SESSION_SECRET` signs every existing session out — all users
  log in again. That is the intended effect; warn both users first.
- **IBKR Flex tokens:** rotate when IBKR requires it, or when a sync
  starts failing with an auth error. Copy the new token to Vercel the same
  day; the two books' tokens are independent.
- **API keys (Finnhub, Resend, Anthropic):** rotate on the provider's
  schedule or on exposure. Finnhub/Resend rotation is invisible to users
  if the new key is set in Vercel before the old one is revoked.
- **Never** commit a secret to the repo, never paste one into an issue or
  PR, and never rotate a secret by editing code — env vars only, in Vercel.

## What this work changed

Nothing was rotated, created, or deleted. This document is the cadence
record; the verification above is the outstanding one-off task (#122).
