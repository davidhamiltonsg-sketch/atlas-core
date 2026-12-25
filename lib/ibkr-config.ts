import type { ConstitutionId } from "@/lib/constitutions"

export interface IbkrCredentials {
  token?: string
  positionsQuery?: string
  /** Dedicated Executions+CashTransactions query; undefined ⇒ fall back to positions. */
  activityQuery?: string
}

// Single source of truth for which IBKR Flex credentials a constitution uses.
//
// STRICT SEPARATION — the two portfolios are DIFFERENT IBKR accounts owned by
// different people (SBR: Dami's U-account via IBKR_SBR_FLEX_*; Atlas: David's
// account via the unprefixed IBKR_FLEX_*). There is deliberately NO fallback
// from one account's variables to the other's: an SBR sync with missing SBR
// credentials must fail loudly, never silently read Atlas's account (and vice
// versa) — cross-account contamination corrupts both ledgers.
//
// activityQuery is likewise strict: it must be a dedicated Activity Flex query
// (Trades + Cash Transactions + Dividends). Falling back to the positions query
// used to "succeed" while importing zero trades, zero contributions and zero
// dividends — the ledgers froze while holdings kept moving.
//
// SBR is deliberately kept UNCONFIGURED here regardless of whether
// IBKR_SBR_FLEX_* env vars are set — per the owner's explicit direction, SBR
// updates through manual snapshot entry only (the screenshot-import and
// manual-entry paths in app/portfolio/actions.ts), never automated IBKR sync.
// Every caller of this function — the cron/backstop bulk sync, the interactive
// "Closing Refresh"/Reconcile routes, and the Flex email-delivery webhook —
// already treats a missing token/query as "not configured for this portfolio"
// and fails loudly rather than silently, so returning nothing here is enough
// to keep SBR entirely on the manual path without touching any of them
// individually. If SBR's own IBKR integration is set up properly in the
// future, this is the one place to change.
export const screenshotMode = process.env.ATLAS_ENABLE_FLEX !== "true"

export function ibkrCredentialsFor(constitutionId: ConstitutionId): IbkrCredentials {
  if (screenshotMode || constitutionId === "silicon-brick-road") return {}
  return {
    token:          process.env.IBKR_FLEX_TOKEN,
    positionsQuery: process.env.IBKR_FLEX_QUERY_ID,
    activityQuery:  process.env.IBKR_FLEX_QUERY_ID_ACTIVITY,
  }
}
