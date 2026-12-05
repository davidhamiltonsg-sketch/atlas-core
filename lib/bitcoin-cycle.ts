import { BITCOIN_VEHICLES, type SleeveScope } from "@/lib/instrument-identity"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"

// Bitcoin sleeve halving-cycle overlay (introduced v10.7; Atlas v1.2 §5.3, SBR's since-superseded
// v10.6 document). Governs the COMBINED sleeve's hard cap only — each book's target and soft band
// never change with the cycle. Phase is set by months since the most recent halving (19 Apr 2024)
// and by drawdown from the post-halving cycle high; where the two disagree, the more conservative
// (lower) cap applies.
//
// THE TWO BOOKS NOW CARRY DIFFERENT CAPS. Atlas v1.2 §5.3 raises them to 12 / 10 / 8; SBR keeps
// 10 / 8 / 6, unchanged since v10.6 and carried forward through SBR's v1.0 reset. A single shared
// table would have silently applied Atlas's looser ceiling to SBR — a governance failure that
// reads as no failure at all, because every check still passes. The phase logic is genuinely
// shared; only the caps are not.

export type BitcoinCyclePhase = "post-halving-bull" | "normal" | "bear"

export const LAST_HALVING = new Date("2024-04-19")
const MS_PER_MONTH = 30.44 * 24 * 60 * 60 * 1000

// Manually-maintained reference prices — same category of tradeoff as FX_REFERENCE_USDSGD
// elsewhere in this codebase. The app has no live BTC price-history ingestion, so the bear
// tier (a real drawdown check, not just elapsed time) is computed from these two figures
// instead of a per-request price feed. Refresh both together whenever BTC confirms a new
// post-halving cycle high or the gap to today's price grows stale.
//
// 2026-12-05 refresh: the spot reference had sat at the 24 July figure ($64,164, a 49.3%
// drawdown) through a further ~33% fall in BTC — one point shy of the bear trigger while the
// live book's IBIT line was down 44% from its September high. A manually-maintained reference
// that is never refreshed is a disguised static cap, which is exactly what the overlay exists
// to prevent. Cycle high is the October 2025 peak (IBKR BTC/USD daily history); spot is the
// BTCUSD quote on the refresh date (FMP).
export const BTC_POST_HALVING_CYCLE_HIGH_USD = 126_529
export const BTC_SPOT_REFERENCE_USD = 42_643
export const BTC_CYCLE_REFERENCE_AS_OF = "2026-12-05"

/** SBR's caps, set under v10.6 and unchanged through the v1.0 reset. Deliberately NOT derived from Atlas's. */
export const SBR_BITCOIN_CYCLE_HARD_CAP: Record<BitcoinCyclePhase, number> = {
  "post-halving-bull": 10,
  normal: 8,
  bear: 6,
}

/** Atlas v1.2 §5.3's caps, read from the ratified document. */
export const ATLAS_BITCOIN_CYCLE_HARD_CAP: Record<BitcoinCyclePhase, number> = {
  "post-halving-bull": ATLAS_SPEC.bitcoinCycleCaps.post_halving_bull,
  normal: ATLAS_SPEC.bitcoinCycleCaps.normal,
  bear: ATLAS_SPEC.bitcoinCycleCaps.bear_risk_off,
}

export function bitcoinCycleCaps(scope: SleeveScope): Record<BitcoinCyclePhase, number> {
  return scope === "atlas-core" ? ATLAS_BITCOIN_CYCLE_HARD_CAP : SBR_BITCOIN_CYCLE_HARD_CAP
}

export function monthsSinceHalving(currentDate: Date): number {
  return (currentDate.getTime() - LAST_HALVING.getTime()) / MS_PER_MONTH
}

/** Drawdown of the reference spot price from the reference cycle high, as a negative
 *  percentage (e.g. -49.3). Both figures are the manually-maintained constants above. */
export function btcDrawdownFromCycleHighPct(): number {
  return (BTC_SPOT_REFERENCE_USD - BTC_POST_HALVING_CYCLE_HIGH_USD) / BTC_POST_HALVING_CYCLE_HIGH_USD * 100
}

export function getBitcoinCyclePhase(currentDate: Date = new Date()): BitcoinCyclePhase {
  // Bear/risk-off overrides the time-based phase on a real >=50% drawdown — the more
  // conservative (lower) cap always wins on disagreement (Article II).
  //
  // The drawdown is a reading taken ON BTC_CYCLE_REFERENCE_AS_OF, so it can only speak for
  // that date and later. Applying it to an earlier `currentDate` would back-date today's bear
  // signal onto a month when BTC was still near its high — which is how the first refresh
  // that actually crossed -50% would have rewritten every historical phase lookup (and every
  // test pinned to one) to "bear". Dates before the reading fall through to the time-based
  // ladder, which is all the information the app has about them.
  if (currentDate.getTime() >= new Date(BTC_CYCLE_REFERENCE_AS_OF).getTime() && btcDrawdownFromCycleHighPct() <= -50) return "bear"
  const months = monthsSinceHalving(currentDate)
  if (months >= 12 && months < 24) return "post-halving-bull"
  return "normal"
}

export function getBitcoinSleeveHardCap(scope: SleeveScope, currentDate: Date = new Date()): number {
  return bitcoinCycleCaps(scope)[getBitcoinCyclePhase(currentDate)]
}

// True for every vehicle that represents bitcoin exposure — the overlay's hard cap applies to
// the combined sleeve, never to a single ticker's row alone.
//
// Membership, not a sleeve-name comparison. The two constitutions now disagree about what to
// CALL the sleeve (Atlas v1.2 keys it on IBIT, SBR on BTC) while agreeing exactly on which
// instruments are bitcoin, so asking the question through a name made this function silently
// wrong for whichever book was not the default.
export function isBitcoinSleeveTicker(ticker: string): boolean {
  return BITCOIN_VEHICLES.has(ticker.trim().toUpperCase())
}
