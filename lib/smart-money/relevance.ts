export const ATLAS_TICKERS = ["VWRA", "SMH", "VFEM", "MMLP", "BTC", "IBIT", "V"] as const
export type AtlasTicker = typeof ATLAS_TICKERS[number]
export interface FundRelevance { atlasTicker: AtlasTicker; approximateWt: number; reason: string }

// Indicative relevance is used only to rank research stories. Governance uses the separately
// sourced look-through dataset and its freshness controls, never these editorial estimates.
export const COMPANY_RELEVANCE: Record<string, FundRelevance[]> = {
  // v11 book: VWRA core, SMH semis, VFEM emerging (TSMC-heavy), MMLP midstream, BTC/IBIT, V direct.
  NVDA: [{ atlasTicker: "SMH", approximateWt: 0.19, reason: "Major semiconductor holding" }, { atlasTicker: "VWRA", approximateWt: 0.05, reason: "Global-market holding" }],
  TSM: [{ atlasTicker: "SMH", approximateWt: 0.09, reason: "Major semiconductor holding" }, { atlasTicker: "VFEM", approximateWt: 0.095, reason: "Largest FTSE Emerging constituent" }],
  AVGO: [{ atlasTicker: "SMH", approximateWt: 0.06, reason: "Semiconductor holding" }, { atlasTicker: "VWRA", approximateWt: 0.015, reason: "Global-market holding" }],
  ASML: [{ atlasTicker: "SMH", approximateWt: 0.07, reason: "Semiconductor holding" }],
  AAPL: [{ atlasTicker: "VWRA", approximateWt: 0.043, reason: "Global-market holding" }],
  MSFT: [{ atlasTicker: "VWRA", approximateWt: 0.032, reason: "Global-market holding" }],
  META: [{ atlasTicker: "VWRA", approximateWt: 0.015, reason: "Global-market holding" }],
  AMZN: [{ atlasTicker: "VWRA", approximateWt: 0.025, reason: "Global-market holding" }],
  V: [{ atlasTicker: "V", approximateWt: 1.0, reason: "Direct single-stock position — the portfolio's only individual holding" }],
  MA: [{ atlasTicker: "V", approximateWt: 0.0, reason: "Visa's closest comparable — thesis-relevant, not held" }],
  BABA: [{ atlasTicker: "VFEM", approximateWt: 0.025, reason: "FTSE Emerging constituent" }],
  PDD: [{ atlasTicker: "VFEM", approximateWt: 0.01, reason: "FTSE Emerging constituent" }],
}

export function enrichWithOverlap(symbol: string) {
  const matches = COMPANY_RELEVANCE[symbol.toUpperCase()] ?? []
  return {
    atlasOverlap: matches.length > 0,
    overlapTicker: matches[0]?.atlasTicker,
    overlapReason: matches.map((m) => `${m.atlasTicker}: ${m.reason}`).join(" · ") || undefined,
  }
}
