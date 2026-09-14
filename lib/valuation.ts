// Cost basis is considered stale once it's this many days past its last IBKR confirmation —
// long enough that a user should re-run Closing Refresh/Reconcile before trusting it for a
// concentration- or tax-relevant decision, short enough to catch a sync that's quietly
// stopped working. Mirrors the look-through engine's own freshness pattern (lib/look-through.ts).
export const COST_BASIS_STALE_DAYS = 90

export interface ValuationSource {
  value: number
  units: number
  snapshotCostBasis?: number | null
  snapshotUnrealizedPnl?: number | null
  reconstructedCostBasis?: number | null
  reconstructedAveragePrice?: number | null
  reportingFxRate: number
  // Explicit provenance (Snapshot.costBasisSource/costBasisAsOf) instead of only inferring
  // trustworthiness from snapshotCostBasis being non-null — a carried-forward cost basis
  // stays non-null indefinitely even if the underlying IBKR sync has silently stopped
  // confirming it, which null-checking alone can't detect.
  costBasisAsOf?: Date | string | null
  // "ibkr" | "manual" | null — labels which authoritative figure this is, if any. Unset
  // (older snapshots written before this field existed) still reads as broker-confirmed to
  // preserve existing behavior for historical data.
  costBasisSource?: string | null
  // The SGD rate (see lib/fx-cache.ts's sgdRateFor) in effect when costBasis was captured —
  // NOT necessarily reportingFxRate (today's rate). Needed to split unrealizedPnl into real
  // price return vs FX drift since that capture; null (unset on pre-migration snapshots, or
  // wherever a single rate can't honestly represent a merged/reconstructed figure) means that
  // split can't be done, not that there's no FX effect.
  costBasisFxRate?: number | null
  now?: Date
}

export interface OpenPositionValuation {
  costBasis: number | null
  unrealizedPnl: number | null
  unrealizedReturnPct: number | null
  averagePriceInstrumentCurrency: number | null
  source: "ibkr" | "manual" | "reconstructed" | "unavailable"
  reconciles: boolean
  costBasisAsOf: Date | null
  costBasisStale: boolean
  // unrealizedPnl decomposed into what the position's own price actually did (priceReturnSgd)
  // vs. how much of the SGD figure is just USD/SGD (or EUR/SGD) moving since costBasis was
  // captured (fxEffectSgd). priceReturnSgd + fxEffectSgd === unrealizedPnl exactly, by
  // construction — fxEffectSgd is computed first and priceReturnSgd is the remainder. Both
  // null whenever costBasisFxRate is unknown, since there's then no honest way to attribute
  // the split (this is NOT the same as "no FX effect" — see costBasisFxRate above).
  priceReturnSgd: number | null
  fxEffectSgd: number | null
}

export function openPositionValuation(x: ValuationSource): OpenPositionValuation {
  const authoritative = x.snapshotCostBasis != null && x.snapshotCostBasis > 0
  const costBasis = authoritative ? x.snapshotCostBasis! : (x.reconstructedCostBasis != null && x.reconstructedCostBasis > 0 ? x.reconstructedCostBasis : null)
  const unrealizedPnl = x.snapshotUnrealizedPnl != null
    ? x.snapshotUnrealizedPnl
    : costBasis != null ? x.value - costBasis : null
  const tolerance = Math.max(1, Math.abs(x.value) * 0.0005)
  const reconciles = costBasis == null || unrealizedPnl == null || Math.abs(x.value - costBasis - unrealizedPnl) <= tolerance
  // costBasisFxRate — the rate actually in effect when costBasis was captured — reverses it
  // into native-currency terms more accurately than reportingFxRate (today's rate) can once
  // any time has passed; only fall back to reportingFxRate for pre-migration snapshots that
  // never recorded one.
  const costBasisFxRate = x.costBasisFxRate != null && x.costBasisFxRate > 0 ? x.costBasisFxRate : null
  const averagePriceInstrumentCurrency = costBasis != null && x.units > 0 && (costBasisFxRate ?? x.reportingFxRate) > 0
    ? costBasis / x.units / (costBasisFxRate ?? x.reportingFxRate)
    : x.reconstructedAveragePrice ?? null
  const costBasisAsOf = x.costBasisAsOf != null ? new Date(x.costBasisAsOf) : null
  const now = x.now ?? new Date()
  const costBasisStale = authoritative && costBasisAsOf != null
    && Math.floor((now.getTime() - costBasisAsOf.getTime()) / 86_400_000) > COST_BASIS_STALE_DAYS
  // Split unrealizedPnl into real price return vs. FX drift since costBasis was captured.
  // fxEffectSgd is what the ORIGINAL native-currency cost basis alone would gain/lose in SGD
  // terms purely from the rate moving from costBasisFxRate to today's reportingFxRate;
  // priceReturnSgd is the remainder, so the two always sum back to unrealizedPnl exactly —
  // no separate, independently-rounded computation to drift out of sync with it.
  let priceReturnSgd: number | null = null
  let fxEffectSgd: number | null = null
  if (costBasis != null && unrealizedPnl != null && costBasisFxRate != null) {
    const costBasisNative = costBasis / costBasisFxRate
    fxEffectSgd = costBasisNative * (x.reportingFxRate - costBasisFxRate)
    priceReturnSgd = unrealizedPnl - fxEffectSgd
  }
  return {
    costBasis, unrealizedPnl,
    unrealizedReturnPct: costBasis != null && unrealizedPnl != null ? unrealizedPnl / costBasis * 100 : null,
    averagePriceInstrumentCurrency,
    source: authoritative ? (x.costBasisSource === "manual" ? "manual" : "ibkr") : costBasis != null ? "reconstructed" : "unavailable",
    reconciles,
    costBasisAsOf,
    costBasisStale,
    priceReturnSgd,
    fxEffectSgd,
  }
}
