/**
 * Atlas Core — shared forecast math.
 *
 * Single source for both the dashboard's "Base Case — 2045" tile (app/page.tsx) and the
 * full Forecast page (app/forecast/page.tsx), so the two surfaces can never quote a
 * different growth-rate assumption for the same portfolio — the same class of bug fixed
 * for the tech-concentration pause (both engines must agree on the same underlying gate).
 *
 * The point of this page/tile is not prediction (Art. V: the engine never trades on a
 * forecast). Conservative/Base/Aggressive are declared planning scenarios that bracket a
 * reasonable range of long-run outcomes — informing patience, not decisions.
 */

import { ATLAS_SPEC, type ReturnAssumption } from "@/lib/portfolio-spec"
import { economicSleeveTicker } from "@/lib/instrument-identity"
import { convert, money } from "@/lib/money"

export type { ReturnAssumption }
export type AssetReturnAssumption = ReturnAssumption

export const FORECAST_BENCHMARKS_AS_OF = ATLAS_SPEC.forecastBenchmarksAsOf

export function effectiveMonthlyRate(annualRate: number): number {
  if (annualRate <= -1) throw new RangeError("annualRate must be greater than -100%")
  return Math.pow(1 + annualRate, 1 / 12) - 1
}

export function yearsToHorizon(horizonYear: number, currentYear = new Date().getFullYear()): number {
  return Math.max(0, horizonYear - currentYear)
}

// Derived from ATLAS_SPEC.funds — the spec is the single source of truth for return assumptions.
export const ASSET_EXPECTED_RETURNS: Record<string, AssetReturnAssumption> = Object.fromEntries(
  ATLAS_SPEC.funds.filter(f => f.expectedReturn).map(f => [f.ticker, f.expectedReturn!])
)

// Buffer/cash-like tickers use the user's own risk-free-rate assumption (Settings),
// not a fixed guess — it already represents "current MAS T-bill proxy" per that field's
// own description, which is exactly what SGOV approximates.
const BUFFER_TICKERS = new Set(["SGOV", "AGG", "CASH"])

const FALLBACK_RATES: AssetReturnAssumption = { conservative: 0.05, base: 0.10, aggressive: 0.15 }

/**
 * Blends per-asset expected-return assumptions by the portfolio's ACTUAL current
 * allocation (not the target weights) — so a portfolio that has drifted toward more
 * BTC/QQQM, say, sees that reflected in its growth-rate assumption, and rebalancing
 * changes the forecast the same way it changes everything else in the app.
 *
 * @param allocPct ticker -> % of NAV (0-100); need not sum to exactly 100.
 * @param riskFreeRate the user's Settings risk-free-rate assumption, applied to buffer tickers.
 */
export interface BlendResult {
  rates: AssetReturnAssumption
  excludedTickers: string[]
}

export function blendedGrowthRates(allocPct: Record<string, number>, riskFreeRate: number): BlendResult {
  let weight = 0
  let conservative = 0
  let base = 0
  let aggressive = 0
  const excludedTickers: string[] = []

  for (const [ticker, pct] of Object.entries(allocPct)) {
    if (!(pct > 0)) continue
    const w = pct / 100
    if (BUFFER_TICKERS.has(ticker)) {
      conservative += w * riskFreeRate
      base += w * riskFreeRate
      aggressive += w * riskFreeRate
    } else {
      // Resolve through the economic sleeve so accumulation/alternate lines inherit their
      // sleeve's assumption. Without this IBIT (the Bitcoin accumulation vehicle) matches no
      // key, the whole sleeve is dropped, and the surviving weight is renormalised — which
      // silently DELETES Bitcoin's -10% conservative case and lifts the downside forecast.
      const a = ASSET_EXPECTED_RETURNS[ticker] ?? ASSET_EXPECTED_RETURNS[economicSleeveTicker(ticker, "atlas-core")]
      if (!a) {
        excludedTickers.push(ticker)
        continue
      }
      conservative += w * a.conservative
      base += w * a.base
      aggressive += w * a.aggressive
    }
    weight += w
  }

  if (weight <= 0) return { rates: FALLBACK_RATES, excludedTickers }
  return {
    rates: { conservative: conservative / weight, base: base / weight, aggressive: aggressive / weight },
    excludedTickers,
  }
}

/** One-off planned inflow at a specific month offset from now, in the PROJECTION
 *  currency (SGD — see the contract on projectPortfolio). Used for RSU vests
 *  under the sell-on-vest → contribute SOP; never a holding, only a cash inflow.
 *  The vest pipeline itself is USD after tax (lib/external-awards.ts); call sites
 *  convert it with planFlowsToSgd before it reaches this type. */
export interface ExtraContribution {
  monthsFromNow: number
  amount: number
}

/**
 * Currency contract — projectPortfolio takes SGD throughout: currentValue is the
 * SGD reporting NAV, and monthlyContribution / annualLumpSum / extraContributions
 * are SGD amounts. The owner's plan settings are USD (Art. III: US$3,000/month +
 * US$20,000 January; reporting is SGD), so a bare USD plan amount must NEVER be
 * passed here — that silently understated every future contribution by the USD/SGD
 * rate (~29% at 1.2888) and the 2045 figure with it. Convert at the call-site
 * boundary with planFlowsToSgd, which is the single place the conversion happens.
 */
export interface PlanFlowsSgd {
  /** Monthly DCA, converted to SGD at the live USD/SGD rate. */
  monthlySgd: number
  /** Annual January lump sum, converted to SGD at the live USD/SGD rate. */
  annualLumpSgd: number
  /** One-off inflows (RSU vests), each converted to SGD at the same rate. */
  extrasSgd: ExtraContribution[]
}

/**
 * Convert the USD-denominated plan flows to SGD at the live USD/SGD rate, using
 * the app's ONE reporting boundary (lib/money.ts convert) — the same conversion
 * the Contribution Ledger already applies to the same plan amounts. Call sites
 * pass the result straight into projectPortfolio / runMC, so no caller can
 * silently pass USD again. Throws on a non-positive or non-finite rate rather
 * than returning USD amounts disguised as SGD.
 */
export function planFlowsToSgd(
  monthlyUsd: number,
  annualLumpUsd: number,
  extrasUsd: ExtraContribution[],
  usdSgdRate: number,
): PlanFlowsSgd {
  if (!Number.isFinite(usdSgdRate) || usdSgdRate <= 0) {
    throw new RangeError("planFlowsToSgd requires a positive, finite USD/SGD rate")
  }
  const toSgd = (usd: number) => convert(money(usd, "USD"), "SGD", usdSgdRate).amount
  return {
    monthlySgd: toSgd(monthlyUsd),
    annualLumpSgd: toSgd(annualLumpUsd),
    extrasSgd: extrasUsd.map((e) => ({ monthsFromNow: e.monthsFromNow, amount: toSgd(e.amount) })),
  }
}

/**
 * Deterministic monthly-compounding projection: current value + monthly contributions
 * (growing at contributionGrowthRate p.a.) + an annual lump sum, compounded at annualRate.
 * Optional extraContributions land in their scheduled month; months beyond the horizon
 * are ignored (the money hasn't arrived inside the projected window).
 *
 * Currency: SGD throughout (see the contract above) — currentValue is the SGD NAV
 * and every flow is SGD. Pass planFlowsToSgd's output, never the raw USD plan.
 */
export function projectPortfolio(
  currentValue: number,
  monthlyContribution: number,
  annualLumpSum: number,
  annualRate: number,
  years: number,
  contributionGrowthRate: number,
  extraContributions: ExtraContribution[] = []
): number {
  let value = currentValue
  const monthlyRate = effectiveMonthlyRate(annualRate)
  // Bucket one-offs by absolute month index so the loop stays O(months).
  const extraByMonth = new Map<number, number>()
  for (const e of extraContributions) {
    if (!Number.isFinite(e.amount) || e.amount === 0) continue
    const idx = Math.max(0, Math.floor(e.monthsFromNow))
    extraByMonth.set(idx, (extraByMonth.get(idx) ?? 0) + e.amount)
  }
  for (let year = 0; year < years; year++) {
    // The January lump sum lands before that year's monthly compounding starts, so it earns
    // a full year of growth like a real January 1st contribution would — added after the loop
    // (as this previously was) left every year's lump sum, including the very last one, with
    // zero months of growth credited inside the projection horizon.
    value += annualLumpSum
    const contribution = monthlyContribution * Math.pow(1 + contributionGrowthRate, year)
    for (let month = 0; month < 12; month++) {
      value = value * (1 + monthlyRate) + contribution + (extraByMonth.get(year * 12 + month) ?? 0)
    }
  }
  return value
}

export function toReal(nominal: number, years: number, cpi = 0.025): number {
  return nominal / Math.pow(1 + cpi, years)
}

// Log-normal P10/P90 cone around the base projection.
// Approximation: scale base value by exp(±1.28 × σ × √n).
// This is conservative since contributions reduce variance vs. lump-sum.
export function coneProjection(base: number, yr: number, z: number, vol: number): number {
  if (yr === 0) return base
  return base * Math.exp(z * vol * Math.sqrt(yr))
}
