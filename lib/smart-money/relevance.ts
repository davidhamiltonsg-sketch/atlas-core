// v1.2 sleeves, plus the §5.6 stand-ins that carry real value today.
export const ATLAS_TICKERS = ["VWRA", "SMHLN", "VFEA", "MMLP", "IBIT", "SMH", "SMH.US", "VWO", "BTC"] as const
export type AtlasTicker = typeof ATLAS_TICKERS[number]
export interface FundRelevance { atlasTicker: AtlasTicker; approximateWt: number; reason: string }

// Indicative relevance is used only to rank research stories. Governance uses the separately
// sourced look-through dataset and its freshness controls, never these editorial estimates.
export const COMPANY_RELEVANCE: Record<string, FundRelevance[]> = {
  // v1.2 book: VWRA core, SMH LN semis, VFEA emerging (TSMC-heavy), MMLP midstream, IBIT.
  // Sleeve keys, not instrument keys — a story about NVDA is relevant to the semiconductor
  // sleeve however that sleeve is currently vehicled.
  NVDA: [{ atlasTicker: "SMHLN", approximateWt: 0.19, reason: "Major semiconductor holding" }, { atlasTicker: "VWRA", approximateWt: 0.05, reason: "Global-market holding" }],
  TSM: [{ atlasTicker: "SMHLN", approximateWt: 0.09, reason: "Major semiconductor holding" }, { atlasTicker: "VFEA", approximateWt: 0.095, reason: "Largest FTSE Emerging constituent" }],
  AVGO: [{ atlasTicker: "SMHLN", approximateWt: 0.06, reason: "Semiconductor holding" }, { atlasTicker: "VWRA", approximateWt: 0.015, reason: "Global-market holding" }],
  ASML: [{ atlasTicker: "SMHLN", approximateWt: 0.07, reason: "Semiconductor holding" }],
  AAPL: [{ atlasTicker: "VWRA", approximateWt: 0.043, reason: "Global-market holding" }],
  MSFT: [{ atlasTicker: "VWRA", approximateWt: 0.032, reason: "Global-market holding" }],
  META: [{ atlasTicker: "VWRA", approximateWt: 0.015, reason: "Global-market holding" }],
  AMZN: [{ atlasTicker: "VWRA", approximateWt: 0.025, reason: "Global-market holding" }],
  BABA: [{ atlasTicker: "VFEA", approximateWt: 0.025, reason: "FTSE Emerging constituent" }],
  PDD: [{ atlasTicker: "VFEA", approximateWt: 0.01, reason: "FTSE Emerging constituent" }],
}

export function enrichWithOverlap(symbol: string) {
  const matches = COMPANY_RELEVANCE[symbol.toUpperCase()] ?? []
  return {
    atlasOverlap: matches.length > 0,
    overlapTicker: matches[0]?.atlasTicker,
    overlapReason: matches.map((m) => `${m.atlasTicker}: ${m.reason}`).join(" · ") || undefined,
  }
}
