// ─────────────────────────────────────────────────────────────────────────────
// Database ticker ↔ Yahoo Finance symbol.
//
// Extracted from app/portfolio/actions.ts, which carries "use server" and so can only
// export async functions — the table was unreachable from a test, and the defect below
// lived in it for exactly that reason.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A holding's DB ticker → the symbol Yahoo quotes it under.
 *
 * ONE DB TICKER PER YAHOO SYMBOL, always. The reverse map below is how a batch quote gets
 * attributed back to a row, so two tickers sharing a symbol silently lose one of them —
 * and worse, price the survivor with the other instrument's quote.
 *
 * That is not hypothetical. `BTC: "IBIT"` used to sit in this table, correct under v11 where
 * BTC was the SLEEVE name and IBIT the vehicle it accumulated into. v1.2 inverts that: the
 * sleeve is IBIT and `BTC` is a real, separately quoted instrument — the Grayscale Bitcoin
 * Mini Trust on NYSE Arca. The stale entry priced 154 units of it at IBIT's 44.29 instead of
 * its own 34.55, overstating the row by SGD 1,907 (28%) and lifting the bitcoin sleeve from
 * 6.83% to 7.97% — enough to read as "at its 8% target" and route contributions away from it.
 *
 * Yahoo quotes the Grayscale trust under plain `BTC`, so it needs no entry at all.
 */
export const YF_TICKER_MAP: Record<string, string> = {
  VWRA: "VWRA.L",
  EQAC: "EQAC.L",
  SMH: "SMH.L",
  "SMH.US": "SMH",
  IBIT: "IBIT",
  DBMFE: "DBMFE.PA",
  A35: "A35.SI",
  VFEM: "VFEM.L",
  // Bare "VFEA" 404s on Yahoo ("symbol may be delisted") — confirmed live against
  // v8/finance/chart. VFEA.L returns 89.06 USD, matching IBKR's own quote for this LSE line
  // exactly. VFEG.L exists too but is a DIFFERENT, GBP-denominated dual-currency line of the
  // same fund family (65.77 GBP) — pricing this USD-quoted holding with it would misvalue it
  // by the GBP/USD cross rate. Without this entry, refreshLivePrices' Yahoo call silently
  // failed for VFEA on every run; only the twice-daily IBKR sync ever priced it.
  VFEA: "VFEA.L",
  MMLP: "MMLP.L",
  "MMLP.US": "MMLP",
  V: "V",
}

/** Yahoo symbol → DB ticker. Lossless only while YF_TICKER_MAP stays injective. */
export const YF_REVERSE_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(YF_TICKER_MAP).map(([dbTicker, yfSymbol]) => [yfSymbol, dbTicker]),
)

/** The symbol to quote a holding under. Unmapped tickers are already Yahoo's own. */
export function yahooSymbolFor(ticker: string): string {
  return YF_TICKER_MAP[ticker] ?? ticker
}
