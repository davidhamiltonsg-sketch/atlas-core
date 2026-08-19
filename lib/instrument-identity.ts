import { V11_1_SLEEVE_ALIASES, amendmentAdditionsInForce } from "@/lib/pending-amendment"

export interface InstrumentIdentityInput {
  symbol: string
  isin?: string
  cusip?: string
  exchange?: string
  conid?: string
}

export interface InstrumentIdentity {
  ticker: string
  displayTicker: string
  instrumentKey: string
  isin: string | null
  cusip: string | null
  exchange: string | null
  ibkrConid: string | null
}

/**
 * Alternate exchange lines of a governed instrument — SAME ISIN, different listing.
 * EQQQ (IE00BFZXGZ54) IS the governed EQAC fund; SEMI (IE00BMC38736) IS the governed
 * SMH fund. Identity beats ticker: these rows are governed exposure, never "legacy",
 * and aggregate into their sleeve for targets, bands and combined ceilings.
 */
export const GOVERNED_LINE_ALIASES: Record<string, string> = {
  EQQQ: "EQAC",
  SEMI: "SMH",
  // FWRA folds into the VWRA core sleeve ONLY once v11.1 is ratified. Unlike EQQQ/SEMI
  // it is a different ISIN tracking the same index rather than the same fund on another
  // venue, so the aggregation is a governance RULE (v11.1 Art. III), not an identity
  // fact — and Article VI decides when a rule starts applying.
  ...(amendmentAdditionsInForce() ? V11_1_SLEEVE_ALIASES : {}),
}

/** Governance grouping only. Storage, cost basis and history always retain the original instrument. */
export function economicSleeveTicker(ticker: string): string {
  const symbol = ticker.trim().toUpperCase()
  if (symbol === "IBIT" || symbol === "GBTC") return "BTC"
  if (GOVERNED_LINE_ALIASES[symbol]) return GOVERNED_LINE_ALIASES[symbol]
  if (symbol === "SMH.US" || symbol === "SMH_US" || symbol === "SMH-US") return "SMH_LEGACY_US"
  return symbol
}

export function instrumentIdentity(input: InstrumentIdentityInput): InstrumentIdentity {
  const symbol = input.symbol.trim().toUpperCase()
  const isin = input.isin?.trim().toUpperCase() || null
  const cusip = input.cusip?.trim().toUpperCase() || null
  const exchange = input.exchange?.trim().toUpperCase() || null
  const conid = input.conid?.trim() || null
  const key = isin ? `ISIN:${isin}` : cusip ? `CUSIP:${cusip}` : conid ? `IBKR:${conid}` : `TICKER:${exchange ?? "UNKNOWN"}:${symbol}`

  // SMH is ambiguous: the US ETF and Irish UCITS ETF use the same visible ticker on
  // different venues. Venue-qualify storage while keeping the familiar display label.
  // Fail-safe direction: only a positively-confirmed UCITS identity (ISIN or LSE
  // listing) counts as the governed line. Every other case — including exchange
  // strings IBKR sends that we haven't enumerated (e.g. "ISLAND") — defaults to the
  // legacy US line rather than silently being swept into governed scope.
  let ticker = symbol
  if (symbol === "SMH") {
    ticker = isin === "IE00BMC38736" || exchange?.includes("LSE") ? "SMH" : "SMH.US"
  }
  // MMLP is ambiguous the same way SMH is: the governed Irish UCITS line (LSE) shares its
  // visible ticker with Martin Midstream Partners L.P. (NASDAQ) — a completely unrelated
  // US-listed instrument. Same fail-safe direction: only a positively-confirmed UCITS
  // identity counts as governed; everything else stays a venue-qualified US line.
  if (symbol === "MMLP") {
    ticker = isin === "IE00BKPTXQ89" || exchange?.includes("LSE") ? "MMLP" : "MMLP.US"
  }

  // v11.1 candidates. Identity is recognised immediately even though neither instrument
  // is governed yet: knowing WHAT a holding is never waits for Article VI, and misreading
  // one of these as an unknown US-sited row would be a live error, not a pending one.
  // FWRA (Invesco FTSE All-World, Ireland) is a DIFFERENT instrument from VWRA
  // (IE00BK5BQT80) tracking the SAME index — never conflated for storage or cost basis.
  // DBMF (LU2951555585, LSE, USD) is a different share class from DBMFE (LU2951555403,
  // Euronext Paris, EUR) — same manager and strategy, so they are NOT aliased: DBMFE is
  // an SBR-governed line and an Atlas legacy row, DBMF is the proposed Atlas trend sleeve.
  if (isin === "IE000716YHJ7") ticker = "FWRA"
  if (isin === "LU2951555585") ticker = "DBMF"
  if (isin === "LU2951555403") ticker = "DBMFE"
  if (isin === "IE00B3VVMM84") ticker = "VFEM"
  if (isin === "IE00BKPTXQ89") ticker = "MMLP"
  if (cusip === "46438F101") ticker = "IBIT"

  return { ticker, displayTicker: symbol, instrumentKey: key, isin, cusip, exchange, ibkrConid: conid }
}
