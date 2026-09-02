import { describe, it, expect } from "vitest"
import { computeLookThrough, lookThroughTicker, ETF_SECTOR_WEIGHTS } from "@/lib/look-through"
import { CORE_TICKERS } from "@/lib/approved-alternatives"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import { sleeveMandateTicker } from "@/lib/atlas-sleeves"

/** The live book, 2026-09-02, after the §5.6 semiconductor migration to the UCITS line. */
const LIVE = [
  { ticker: "VWRA", v: 454 * 193.3999939 },
  { ticker: "VWO", v: 245 * 60.7099991 },
  { ticker: "SMH", v: 102 * 102.51999665 },
  { ticker: "BTC", v: 154 * 34.11999895 },
  { ticker: "IBIT", v: 67 * 43.7099991 },
]
const TOTAL = LIVE.reduce((s, r) => s + r.v, 0)
const livePositions = LIVE.map((r) => ({ ticker: r.ticker, actualPct: (r.v / TOTAL) * 100 }))

/** Instruments that carry no equity composition — classified by rule, not by a weight table. */
const NON_EQUITY = new Set(["BTC", "IBIT", "GBTC", "DBMFE", "DBMF", "DBMG", "A35", "SGOV"])

describe("every provisioned instrument reaches a composition", () => {
  it("leaves no ticker the app can hold without look-through coverage", () => {
    // THE DEFECT THIS FILE EXISTS FOR. The weight tables are keyed on MANDATED instruments, so
    // §5.6 stand-ins — a different fund held in place of the mandate — matched nothing and fell
    // into unclassifiedPct. VWO was 12.26% of NAV contributing nothing to any company or sector
    // cap. Asserted over CORE_TICKERS rather than over today's holdings, because the next
    // stand-in admitted to the book must not have to be noticed by hand.
    const uncovered = [...CORE_TICKERS]
      .filter((t) => !NON_EQUITY.has(t))
      .filter((t) => !ETF_SECTOR_WEIGHTS[lookThroughTicker(t)])
    expect(uncovered).toEqual([])
  })

  it("resolves each governed sleeve's own mandate", () => {
    for (const f of ATLAS_SPEC.funds) {
      const mandate = sleeveMandateTicker(f.ticker)
      if (NON_EQUITY.has(mandate)) continue
      expect(ETF_SECTOR_WEIGHTS[lookThroughTicker(mandate)], f.ticker).toBeTruthy()
    }
  })
})

describe("lookThroughTicker", () => {
  it("routes a stand-in to the sleeve it stands in for", () => {
    expect(lookThroughTicker("VWO")).toBe("VFEA")
    expect(lookThroughTicker("SMH.US")).toBe("SMHLN")
    expect(lookThroughTicker("GBTC")).toBe("IBIT")
  })

  it("keeps a fund the tables already describe exactly as it is", () => {
    for (const t of ["VWRA", "SMH", "VFEA", "MMLP", "IBIT"]) {
      expect(lookThroughTicker(t), t).toBe(t)
    }
  })

  it("still strips the LSE quote suffix", () => {
    // The special case this generalises. SMH.L is a Yahoo quote symbol, not an instrument.
    expect(lookThroughTicker("SMH.L")).toBe("SMH")
  })

  it("leaves a genuine stray alone so it still lands in unclassified", () => {
    // Resolving unknown tickers to something plausible would be worse than the bug: a real
    // out-of-plan holding would silently acquire a governed fund's composition.
    expect(lookThroughTicker("AAPL")).toBe("AAPL")
    expect(lookThroughTicker("QQQM")).toBe("QQQM")
    expect(ETF_SECTOR_WEIGHTS["AAPL"]).toBeFalsy()
  })

  it("is case- and whitespace-insensitive, because broker symbols are not clean", () => {
    expect(lookThroughTicker("  vwo ")).toBe("VFEA")
  })
})

describe("the live book is fully classified", () => {
  const lt = computeLookThrough(livePositions)

  it("classifies every funded position", () => {
    expect(lt.unclassifiedPct).toBeCloseTo(0, 6)
  })

  it("counts the emerging-markets sleeve toward the single-company caps", () => {
    // TSMC read 1.68% while VWO was invisible; the EM sleeve alone carries it to 2.84%. Both
    // are far inside the 7/9 band — the point is that the number was wrong, not that it
    // breached. A cap measured on seven-eighths of a portfolio is not a cap.
    const tsmc = lt.companies.find((c) => c.key === "TSMC")
    expect(tsmc).toBeDefined()
    expect(tsmc!.pct).toBeGreaterThan(2.5)
  })

  it("reports no breach on the real book", () => {
    expect(lt.sectors.filter((s) => s.status === "breach").map((s) => s.label)).toEqual([])
    expect(lt.companies.filter((c) => c.status === "breach").map((c) => c.label)).toEqual([])
  })

  it("keeps bitcoin out of the equity buckets", () => {
    // BTC and IBIT are handled by rule before the weight lookup; resolving stand-ins must not
    // have swept them into a sector.
    expect(lt.cryptoPct).toBeCloseTo(6.75, 1)
    expect(lt.sectors.find((s) => s.key === "semiconductor")!.pct).toBeLessThan(30)
  })
})
