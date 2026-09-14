import { describe, it, expect } from "vitest"
import { YF_TICKER_MAP, YF_REVERSE_MAP, yahooSymbolFor } from "@/lib/yahoo-symbols"
import { CORE_TICKERS, SBR_TICKERS } from "@/lib/approved-alternatives"

describe("the Yahoo symbol map is injective", () => {
  it("never points two holdings at the same quote", () => {
    // THE DEFECT THIS FILE EXISTS FOR. `BTC: "IBIT"` was correct under v11, where BTC named
    // the SLEEVE and IBIT was the vehicle it accumulated into. v1.2 inverts that — the sleeve
    // is IBIT and BTC is the separately quoted Grayscale Bitcoin Mini Trust — so the entry
    // priced one real holding with a different fund's quote.
    //
    // Two failures at once, and the second is the quiet one: YF_REVERSE_MAP is built by
    // inverting this table, so a shared symbol also means the LATER entry wins and the earlier
    // ticker never gets attributed a batch quote at all.
    const symbols = Object.values(YF_TICKER_MAP)
    const duplicated = symbols.filter((s, i) => symbols.indexOf(s) !== i)
    expect(duplicated).toEqual([])
  })

  it("round-trips every mapped ticker through the reverse map", () => {
    for (const ticker of Object.keys(YF_TICKER_MAP)) {
      expect(YF_REVERSE_MAP[YF_TICKER_MAP[ticker]], ticker).toBe(ticker)
    }
  })

  it("keeps the reverse map the same size as the forward map", () => {
    // A collision shows up here as a smaller reverse map — the arithmetic proof of the above.
    expect(Object.keys(YF_REVERSE_MAP).length).toBe(Object.keys(YF_TICKER_MAP).length)
  })
})

describe("the bitcoin lines are quoted separately", () => {
  it("does not price the Grayscale trust with IBIT's quote", () => {
    // 154 units at IBIT's 44.29 instead of the trust's 34.55 overstated the row by SGD 1,907
    // (28%) and lifted the bitcoin sleeve from 6.83% to 7.97% — enough to read as "at its 8%
    // target" and route contributions away from the sleeve that was actually underweight.
    expect(yahooSymbolFor("BTC")).not.toBe("IBIT")
    expect(YF_TICKER_MAP["BTC"]).toBeUndefined()
  })

  it("quotes the trust under its own ticker", () => {
    // Yahoo lists the Grayscale Bitcoin Mini Trust as plain BTC, so it needs no entry —
    // the fall-through is the correct answer, not an oversight.
    expect(yahooSymbolFor("BTC")).toBe("BTC")
  })

  it("still quotes IBIT as itself", () => {
    expect(yahooSymbolFor("IBIT")).toBe("IBIT")
  })

  it("gives the two lines different symbols", () => {
    expect(yahooSymbolFor("BTC")).not.toBe(yahooSymbolFor("IBIT"))
  })
})

describe("the venue-qualified lines stay distinct", () => {
  it("separates the Irish UCITS semiconductor fund from the NASDAQ one", () => {
    // The same split that made SMH ambiguous in instrumentIdentity: SMH is the LSE UCITS line
    // and SMH.US is NASDAQ VanEck. Quoting either with the other's price would misvalue a
    // position by a factor of five (102 vs 548 USD).
    expect(yahooSymbolFor("SMH")).toBe("SMH.L")
    expect(yahooSymbolFor("SMH.US")).toBe("SMH")
    expect(yahooSymbolFor("SMH")).not.toBe(yahooSymbolFor("SMH.US"))
  })

  it("separates the Irish MMLP from Martin Midstream Partners", () => {
    expect(yahooSymbolFor("MMLP")).toBe("MMLP.L")
    expect(yahooSymbolFor("MMLP.US")).toBe("MMLP")
  })

  it("quotes VFEA on the LSE, not the bare symbol Yahoo 404s on", () => {
    // Confirmed live against Yahoo's own v8/finance/chart: bare "VFEA" returns "No data found,
    // symbol may be delisted" — the exact fall-through this map exists to avoid. VFEA.L returns
    // 89.06 USD, matching IBKR's own quote for the held line exactly. VFEG.L is a real symbol
    // too, but it's the GBP-denominated dual-currency line of the same fund family (65.77 GBP)
    // — a different quote, not a typo for this one.
    expect(yahooSymbolFor("VFEA")).toBe("VFEA.L")
    expect(yahooSymbolFor("VFEA")).not.toBe("VFEA")
    expect(yahooSymbolFor("VFEA")).not.toBe("VFEG.L")
  })
})

describe("every provisioned holding can be quoted", () => {
  it("resolves a symbol for each ticker the app provisions", () => {
    // Fall-through is legitimate — most US-listed lines are already Yahoo's own symbol — so
    // this asserts only that nothing resolves to empty or undefined.
    for (const ticker of CORE_TICKERS) {
      const symbol = yahooSymbolFor(ticker)
      expect(symbol, ticker).toBeTruthy()
      expect(typeof symbol, ticker).toBe("string")
    }
  })

  it("maps no ticker neither book could hold", () => {
    // A stale entry is exactly what BTC became: harmless-looking, and wrong the moment the
    // constitution renamed a sleeve out from under it.
    //
    // Checked against BOTH books, because refreshLivePrices runs for whichever constitution is
    // active and this table serves both — EQAC and DBMFE are Silicon Brick Road funds that
    // Atlas never provisions. MMLP.US is the one deliberate extra: a venue-qualified entry that
    // exists so a NASDAQ Martin Midstream line can never be quoted with the Irish UCITS fund's
    // price, which is worth keeping even though no row is provisioned under it.
    const holdable = new Set<string>([...CORE_TICKERS, ...SBR_TICKERS, "MMLP.US"])
    for (const ticker of Object.keys(YF_TICKER_MAP)) {
      expect([...holdable], `${ticker} is mapped but neither book can hold it`).toContain(ticker)
    }
  })
})
