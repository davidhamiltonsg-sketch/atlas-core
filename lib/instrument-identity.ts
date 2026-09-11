import { mandatedSleeveFor } from "@/lib/ratified/divergence"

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
 * Which constitution's sleeve names to resolve into.
 *
 * This became necessary at v1.2 and is not optional. Atlas v1.2 renames its sleeves — the
 * semiconductor sleeve is SMHLN, the bitcoin sleeve is IBIT — while Silicon Brick Road still
 * governs sleeves it calls SMH and BTC under its own constitution. One global mapping
 * cannot serve both: resolving SBR's held BTC into an "IBIT" sleeve would make SBR's own
 * bitcoin fund invisible to its own limit checks, which is precisely the class of silent
 * failure scripts/check-sbr-boundary.ts exists to prevent.
 *
 * There is deliberately NO default. Every call site names the book it is judging, so a new
 * surface cannot inherit Atlas's names by accident.
 */
export type SleeveScope = "atlas-core" | "silicon-brick-road"

/**
 * Alternate exchange lines of a governed instrument — SAME ISIN, different listing.
 * EQQQ (IE00BFZXGZ54) IS the governed EQAC fund. SMGB (IE00BMC38736) IS the governed
 * semiconductor fund — the GBP line of the same VanEck ETF that trades on LSE in USD. DBMG
 * (LU2951555585) is the LSE line of the Paris-listed DBMF. Identity beats ticker: these rows
 * are governed exposure, never "legacy", and aggregate into their sleeve for targets, bands
 * and combined ceilings.
 *
 * SEMI is NOT here, and must never be added. Confirmed against the broker's instrument
 * master: LSE "SEMI" is the iShares MSCI Global Semiconductors UCITS ETF ($5.46bn), a
 * DIFFERENT fund from VanEck Semiconductor UCITS. An ISIN lookup on IE00BMC38736 returns
 * SMH / SMGB / SMHV / SMHUN and never SEMI. Aliasing it would have folded an unrelated
 * iShares position into the governed semiconductor sleeve and counted it toward the combined
 * tech ceiling.
 *
 * The GBP line resolves to a DIFFERENT sleeve name per book, which is the whole reason the
 * scope parameter exists.
 */
const LINE_ALIASES: Record<SleeveScope, Record<string, string>> = {
  "atlas-core": {
    EQQQ: "EQAC",
    SMGB: "SMHLN",
    DBMG: "DBMF",
  },
  "silicon-brick-road": {
    EQQQ: "EQAC",
    SMGB: "SMH",
    DBMG: "DBMF",
  },
}

/** Atlas's alias table. Kept as a named export because several Atlas-only surfaces iterate it. */
export const GOVERNED_LINE_ALIASES: Record<string, string> = LINE_ALIASES["atlas-core"]

/**
 * SBR's own sleeve grouping, unchanged since v10.6 and carried forward through the v1.0 reset.
 *
 * SBR's bitcoin sleeve is keyed on BTC and IBIT folds INTO it — the exact inverse of Atlas
 * v1.2. Written out rather than derived, because the two books genuinely disagree and a
 * derivation would hide that.
 */
const SBR_SLEEVE_OF: Record<string, string> = {
  IBIT: "BTC",
  GBTC: "BTC",
  BTC: "BTC",
}

/**
 * The governed sleeve a ticker belongs to, in a named book. Governance grouping ONLY —
 * storage, cost basis and history always retain the original instrument.
 *
 * For Atlas this defers to §5.6's vehicle map rather than keeping a second copy of it. That
 * map is where the one relationship easy to get backwards is stated: under v11 the sleeve was
 * called BTC and IBIT folded into it; under §5.4 the sleeve is IBIT and the Grayscale lines
 * fold in — and the second trust's own ticker happens to BE `BTC`, so under v11 it bound by
 * pure coincidence of naming. Getting the direction wrong does not fail loudly; it silently
 * drops a real, funded position out of a governed sleeve.
 */
export function economicSleeveTicker(ticker: string, scope: SleeveScope): string {
  const symbol = ticker.trim().toUpperCase()
  if (scope === "silicon-brick-road") {
    return SBR_SLEEVE_OF[symbol] ?? LINE_ALIASES["silicon-brick-road"][symbol] ?? symbol
  }
  const mandated = mandatedSleeveFor(symbol)
  if (mandated) return mandated
  return LINE_ALIASES["atlas-core"][symbol] ?? symbol
}

/**
 * Every ticker that represents bitcoin exposure, in either book.
 *
 * Scope-free on purpose: the two constitutions disagree about what to CALL the sleeve, not
 * about which instruments are bitcoin. Asking "is this a bitcoin vehicle?" through a sleeve
 * name comparison was what made this scope-sensitive in the first place.
 */
export const BITCOIN_VEHICLES: ReadonlySet<string> = new Set(["BTC", "IBIT", "GBTC"])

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

  // Identity by ISIN/CUSIP. Recognising WHAT a holding is never depends on whether it is
  // currently governed — misreading a retired line as an unknown US-sited row would be a live
  // error, not a dormant one. Several of these are no longer in the v1.2 target set and are
  // resolved anyway, because §5.6 keeps them visible at original cost basis.
  //
  // VFEA (IE00BK5BR733) and VFEM (IE00B3VVMM84) are DIFFERENT Vanguard FTSE EM funds. v11
  // mandated VFEM; v1.2 mandates VFEA. They are never conflated for storage or cost basis —
  // only §5.6's sleeve map treats them as one economic exposure.
  if (isin === "IE000716YHJ7") ticker = "FWRA"
  if (isin === "LU2951555585") ticker = "DBMF"
  if (isin === "LU2951555403") ticker = "DBMFE"
  if (isin === "IE00BK5BR733") ticker = "VFEA"
  if (isin === "IE00B3VVMM84") ticker = "VFEM"
  if (isin === "IE00BKPTXQ89") ticker = "MMLP"
  if (cusip === "46438F101") ticker = "IBIT"

  return { ticker, displayTicker: symbol, instrumentKey: key, isin, cusip, exchange, ibkrConid: conid }
}
