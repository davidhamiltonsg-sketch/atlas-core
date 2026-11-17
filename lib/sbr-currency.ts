// ─────────────────────────────────────────────────────────────────────────────
// SBR price currency — the one place that answers "what currency is this price".
//
// 16 Nov 2026 incident: DBMFE is quoted in EUR (€132.76) and SBR cash is SGD.
// The snapshot stored €132.76 as if it were S$132.76, so DBMFE read 11.2% vs its
// 14.25% target (value S$1,469) and the month's plan said "buy 106 units at ~$133".
// Converted at EUR/SGD 1.4194 the real price is ~S$188.44, DBMFE is ~15.1% —
// overweight, hold — and S$500 buys 2 whole units (2.65 fractional), not 106.
//
// Rules enforced here (pure functions, unit-tested in __tests__/sbr-currency.test.ts):
//   1. A fund's price currency comes from its SBR_SPEC entry (lib/portfolio-spec),
//      never from a UI default, an AI guess, or the reporting currency.
//   2. A native-currency price becomes SGD only through the live FX rate from
//      lib/fx-cache (Yahoo → Finnhub → er-api → hardcoded fallback, always marked
//      stale when it is the fallback). No rate → no conversion → no number.
//   3. A plan may only be built from prices whose provenance is known and
//      consistent: a snapshot older than PLAN_STALE_SNAPSHOT_DAYS, a stale live
//      feed, or a live price that disagrees with the snapshot price by more than
//      PRICE_DISAGREEMENT_LIMIT all block share counts (shares: null + reason)
//      instead of producing a number from mixed sources.
// ─────────────────────────────────────────────────────────────────────────────

import { SBR_SPEC, sbrFund } from "@/lib/portfolio-spec"
import { convertToSgd, sgdRateFor, type FxRateInfo } from "@/lib/fx-cache"

export type PriceCurrency = "USD" | "EUR" | "SGD"

/** The currency a governed SBR fund's market price is quoted in, from SBR_SPEC. */
export function sbrFundCurrency(ticker: string): PriceCurrency | null {
  const c = sbrFund(ticker)?.currency
  return c ?? null
}

/** Every governed SBR ticker and its price currency — the spec is the authority. */
export function sbrFundCurrencies(): Record<string, PriceCurrency> {
  const out: Record<string, PriceCurrency> = {}
  for (const f of SBR_SPEC.funds) if (f.currency) out[f.ticker] = f.currency
  return out
}

export interface FxRates {
  usdSgdRate: number
  eurSgdRate: number | null
  /** Provenance of the EUR/SGD rate actually used, or null when no EUR rate was needed. */
  eurSgdInfo?: FxRateInfo | null
}

export interface SgdPrice {
  /** Price in SGD. */
  priceSgd: number
  /** The native (unconverted) price, as quoted. */
  nativePrice: number
  currency: PriceCurrency
  /** The FX rate applied (1 for SGD), or null when the price could not be converted. */
  fxRate: number | null
  /** True when the price passed through unconverted because no rate was available. */
  unconverted: boolean
}

/**
 * Convert one native-currency price to SGD. EUR converts only when a live EUR/SGD
 * rate is supplied — a EUR price with no rate is returned unconverted and flagged,
 * never silently treated as SGD (that silent pass-through is the 16 Nov bug).
 */
export function toSgdPrice(
  nativePrice: number,
  currency: PriceCurrency,
  rates: { usdSgdRate: number; eurSgdRate?: number | null },
): SgdPrice {
  const fxRate = sgdRateFor(currency, rates.usdSgdRate, rates.eurSgdRate ?? undefined)
  if (fxRate === null) {
    return { priceSgd: nativePrice, nativePrice, currency, fxRate: null, unconverted: true }
  }
  return {
    priceSgd: convertToSgd(nativePrice, currency, rates.usdSgdRate, rates.eurSgdRate ?? undefined),
    nativePrice,
    currency,
    fxRate,
    unconverted: false,
  }
}

/** Whole units affordable from cash at a SGD price (Atlas/SBR buy whole units only). */
export function wholeUnits(cashSgd: number, priceSgd: number): number {
  if (!(cashSgd > 0) || !(priceSgd > 0)) return 0
  return Math.floor(cashSgd / priceSgd)
}

/** Fractional units (for display only — the planner buys whole units). */
export function fractionalUnits(cashSgd: number, priceSgd: number): number {
  if (!(cashSgd > 0) || !(priceSgd > 0)) return 0
  return cashSgd / priceSgd
}

/** |a − b| / b as a fraction, or null when the reference is not positive. */
export function priceDisagreementPct(snapshotSgd: number, liveSgd: number): number | null {
  if (!(snapshotSgd > 0) || !(liveSgd > 0)) return null
  return Math.abs(liveSgd - snapshotSgd) / snapshotSgd
}

/** A snapshot this old may not drive a share count — update before acting. */
export const PLAN_STALE_SNAPSHOT_DAYS = 7

/** A holding's latest snapshot date, for the plan guard's age check. */
export interface SnapshotDateRow {
  ticker: string
  date: Date | string | null | undefined
}

/**
 * Age (whole days) of the BUY ticker's own snapshot — the only age the mixing guard
 * may judge. The previous call site took the FRESHEST holding's date, so a stale
 * buy-ticker price passed the guard whenever any other holding had been updated
 * recently. Unknown/missing date → 999 (blocks, never passes).
 */
export function planSnapshotAgeDays(rows: SnapshotDateRow[], buyTicker: string, nowMs: number = Date.now()): number {
  const row = rows.find((r) => r.ticker === buyTicker)
  const t = row?.date ? new Date(row.date).getTime() : NaN
  if (!Number.isFinite(t)) return 999
  return Math.floor((nowMs - t) / 86_400_000)
}

export interface LiveQuote {
  price: number
  currency: PriceCurrency
  fxRate: number | null
}

export interface ResolvedLatestPrice {
  latestPrice: number
  latestPriceCurrency: PriceCurrency | null
  latestPriceSource: "live" | "snapshot"
  latestPriceFxRate: number | null
}

/**
 * Resolve a position's latest price WITH its provenance. A live quote arrives
 * SGD-converted with its own currency; a snapshot price is in the fund's native
 * currency (EUR for DBMFE) and must be labelled as such — labelling it "SGD"
 * (as the dashboard previously did when no live quote existed) re-introduces the
 * 16 Nov misread at the label level. Unknown tickers yield a null currency, never
 * a guessed one.
 */
export function resolveLatestPrice(
  live: LiveQuote | undefined | null,
  snapshotPrice: number,
  ticker: string,
): ResolvedLatestPrice {
  if (live) {
    return { latestPrice: live.price, latestPriceCurrency: live.currency, latestPriceSource: "live", latestPriceFxRate: live.fxRate }
  }
  return { latestPrice: snapshotPrice, latestPriceCurrency: sbrFundCurrency(ticker), latestPriceSource: "snapshot", latestPriceFxRate: null }
}
/** Live-vs-snapshot disagreement above this blocks a share count. */
export const PRICE_DISAGREEMENT_LIMIT = 0.2

export interface PlanPriceTrust {
  ok: boolean
  /** Human-readable reason when not ok — surfaced on the plan, never swallowed. */
  reason: string | null
  /** Non-blocking warning (e.g. live feed stale): the plan is snapshot-only. */
  staleNote: string | null
}

/**
 * The mixing guard: a whole-share plan is trustworthy only when its prices come
 * from one consistent, fresh source. A stale snapshot, or a live price that
 * disagrees with the snapshot price, blocks the share count. A stale live feed
 * on its own does not block — the plan is then snapshot-only, labelled as such,
 * which is not mixing.
 */
export function planPriceIsTrustworthy(args: {
  snapshotAgeDays: number
  marketStale: boolean
  disagreementPct: number | null
}): PlanPriceTrust {
  if (args.snapshotAgeDays >= PLAN_STALE_SNAPSHOT_DAYS) {
    return {
      ok: false,
      reason: `Snapshot is ${args.snapshotAgeDays} days old — update values before acting on a share count.`,
      staleNote: null,
    }
  }
  if (args.disagreementPct !== null && args.disagreementPct > PRICE_DISAGREEMENT_LIMIT) {
    return {
      ok: false,
      reason: `Live price disagrees with the snapshot price by ${(args.disagreementPct * 100).toFixed(0)}% — check the snapshot's currency before acting.`,
      staleNote: null,
    }
  }
  return {
    ok: true,
    reason: null,
    staleNote: args.marketStale ? "Live prices are stale — this plan uses snapshot prices only." : null,
  }
}
