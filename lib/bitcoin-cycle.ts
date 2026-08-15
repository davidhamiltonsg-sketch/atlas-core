import { economicSleeveTicker } from "@/lib/instrument-identity"

// Article II — Bitcoin sleeve halving-cycle overlay (introduced v10.7; retained under Atlas
// v11.0 / SBR v10.6). Governs the COMBINED sleeve (IBIT + any remaining GBTC) hard cap only —
// each portfolio's own target/soft band (Atlas 5.6% / SBR 5%) never changes with the cycle. Phase is set by months since the most recent halving
// (19 Apr 2024) and by drawdown from the post-halving cycle high; where the two disagree,
// the more conservative (lower) cap applies.

export type BitcoinCyclePhase = "post-halving-bull" | "normal" | "bear"

const LAST_HALVING = new Date("2024-04-19")
const MS_PER_MONTH = 30.44 * 24 * 60 * 60 * 1000

// Manually-maintained reference prices — same category of tradeoff as FX_REFERENCE_USDSGD
// elsewhere in this codebase. The app has no live BTC price-history ingestion, so the bear
// tier (a real drawdown check, not just elapsed time) is computed from these two figures
// instead of a per-request price feed. Sourced from live IBKR BTC/USD daily price history
// pulled in-session; refresh both together whenever BTC confirms a new post-halving cycle
// high or the gap to today's price grows stale.
export const BTC_POST_HALVING_CYCLE_HIGH_USD = 126_529
export const BTC_SPOT_REFERENCE_USD = 64_164
export const BTC_CYCLE_REFERENCE_AS_OF = "2026-07-24"

export const BITCOIN_CYCLE_HARD_CAP: Record<BitcoinCyclePhase, number> = {
  "post-halving-bull": 10,
  normal: 8,
  bear: 6,
}

function monthsSinceHalving(currentDate: Date): number {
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
  if (btcDrawdownFromCycleHighPct() <= -50) return "bear"
  const months = monthsSinceHalving(currentDate)
  if (months >= 12 && months < 24) return "post-halving-bull"
  return "normal"
}

export function getBitcoinSleeveHardCap(currentDate: Date = new Date()): number {
  return BITCOIN_CYCLE_HARD_CAP[getBitcoinCyclePhase(currentDate)]
}

// True for BTC itself and every alternate vehicle governed as the same sleeve (IBIT, GBTC) —
// the overlay's hard cap applies to the combined sleeve, never to a single ticker's row alone.
export function isBitcoinSleeveTicker(ticker: string): boolean {
  return economicSleeveTicker(ticker) === "BTC"
}
