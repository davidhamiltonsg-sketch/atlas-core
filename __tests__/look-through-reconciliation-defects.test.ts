import { describe, it, expect } from "vitest"
import { computeLookThrough, largestContributor } from "@/lib/look-through"

/**
 * THE DEFECTS THIS FILE EXISTS FOR — found on the live book, 2026-09-04.
 *
 * The Technology and Semiconductor reconciliation tables were showing VFEA twice: once at
 * its real 0% (the mandate is currently unfunded — VWO stands in for it under §5.6) and once
 * at 12.17% under the SAME label, because the contributor row was built from the RESOLVED
 * ticker (`lookThroughTicker(p.ticker)`) rather than the ticker actually held. A table whose
 * only job is letting a reader verify a sum by eye was hiding which holding produced each
 * line — and looked like a duplicate-row bug rather than what it actually was, a disclosure
 * gap. Every zero-weight governed placeholder (VFEA, SMHLN, SMGB, VFEM) was also cluttering
 * every table it happened to intersect, for no informational gain: a 0%-contribution row
 * proves nothing about whether the shown rows sum to the header figure.
 */
const LIVE_BOOK = [
  { ticker: "VWRA", actualPct: 72.33 },
  { ticker: "VWO", actualPct: 12.17 },   // §5.6 stand-in for VFEA
  { ticker: "SMH", actualPct: 8.49 },
  { ticker: "VFEA", actualPct: 0 },      // the mandate itself, currently unfunded
  { ticker: "BTC", actualPct: 4.4 },
  { ticker: "IBIT", actualPct: 2.4 },
]

describe("reconciliation contributor rows name the held ticker, not the resolved one", () => {
  const lt = computeLookThrough(LIVE_BOOK)

  it("labels VWO's semiconductor contribution as VWO, resolving to VFEA — not as a second VFEA row", () => {
    const semis = lt.sectors.find((s) => s.key === "semiconductor")!
    const vwoRow = semis.contributors.find((c) => c.ticker === "VWO")
    expect(vwoRow).toBeDefined()
    expect(vwoRow!.resolvesAs).toBe("VFEA")
    expect(vwoRow!.underlyingWeightPct).toBe(11)
    // No row is literally labelled "VFEA" — the real VFEA holding contributes zero and is
    // dropped from the table (see the next describe block).
    expect(semis.contributors.some((c) => c.ticker === "VFEA")).toBe(false)
  })

  it("does the same for the Technology (digital) lens", () => {
    const tech = lt.sectors.find((s) => s.key === "digital")!
    const vwoRow = tech.contributors.find((c) => c.ticker === "VWO")
    expect(vwoRow!.resolvesAs).toBe("VFEA")
    expect(vwoRow!.underlyingWeightPct).toBe(24)
  })

  it("leaves a plain instrument's own row unresolved", () => {
    const semis = lt.sectors.find((s) => s.key === "semiconductor")!
    const smhRow = semis.contributors.find((c) => c.ticker === "SMH")!
    expect(smhRow.resolvesAs).toBeUndefined()
  })
})

describe("zero-weight rows are not listed as contributors", () => {
  const lt = computeLookThrough(LIVE_BOOK)

  it("drops the unfunded VFEA mandate from every table it would otherwise clutter", () => {
    for (const line of [...lt.sectors, ...lt.companies]) {
      expect(line.contributors.some((c) => c.ticker === "VFEA"), line.label).toBe(false)
    }
  })

  it("still reconciles: dropping zero-weight rows never changes the summed total", () => {
    const tech = lt.sectors.find((s) => s.key === "digital")!
    const sum = tech.contributors.reduce((s, c) => s + c.contributionPct, 0)
    expect(sum).toBeCloseTo(tech.pct, 6)
  })
})

describe("largestContributor resolves a §5.6 stand-in but recommends what's actually held", () => {
  // A book where the stand-in genuinely IS the largest semiconductor contributor: no SMH at
  // all, and VWO large enough that its 11% semiconductor slice (via VFEA's composition) beats
  // VWRA's 10% slice. Before the fix this returned null — ETF_SECTOR_WEIGHTS["VWO"] does not
  // exist, so the position's contribution was invisible to this function even though
  // computeLookThrough counts it in full.
  const STAND_IN_IS_LARGEST = [
    { ticker: "VWRA", actualPct: 20 },   // 20 * 10% = 2.0 semiconductor points
    { ticker: "VWO", actualPct: 30 },    // 30 * 11% = 3.3 semiconductor points — the larger one
    { ticker: "VFEA", actualPct: 0 },    // the mandate itself: must never be the answer
  ]

  it("finds VWO, not VFEA, as the largest semiconductor contributor", () => {
    expect(largestContributor("semiconductor", "sector", STAND_IN_IS_LARGEST)).toBe("VWO")
  })

  it("never recommends trimming an instrument the account doesn't hold", () => {
    // The real VFEA row contributes zero (0% actualPct), so it must never win — you cannot
    // sell a position of size zero, and naming it would be a broken instruction.
    expect(largestContributor("semiconductor", "sector", STAND_IN_IS_LARGEST)).not.toBe("VFEA")
  })

  it("still finds a plain instrument correctly when no stand-in is involved", () => {
    expect(largestContributor("semiconductor", "sector", LIVE_BOOK)).toBe("SMH")
  })
})

describe("the Asset classes table drops the same zero-weight noise", () => {
  // Confirmed live, 2026-09-04: closing SMH.US (units zeroed once the §5.6 migration to the
  // UCITS line completed — see PR #87) left it sitting in this table forever at "0.00%",
  // because the assets classification keys on the raw ticker directly and was never touched
  // by the sector/company/geo fix above.
  const BOOK_WITH_A_CLOSED_ROW = [
    { ticker: "VWRA", actualPct: 72.33 },
    { ticker: "VWO", actualPct: 12.17 },
    { ticker: "SMH", actualPct: 8.49 },
    { ticker: "SMH.US", actualPct: 0 },   // closed — the run-off line #87 zeroes on a sale
    { ticker: "VFEA", actualPct: 0 },
    { ticker: "BTC", actualPct: 4.4 },
    { ticker: "IBIT", actualPct: 2.4 },
  ]

  it("does not list a closed or unfunded row as an equity contributor", () => {
    const lt = computeLookThrough(BOOK_WITH_A_CLOSED_ROW)
    const equity = lt.assets.find((a) => a.key === "equity")!
    const tickers = equity.contributors.map((c) => c.ticker)
    expect(tickers).not.toContain("SMH.US")
    expect(tickers).not.toContain("VFEA")
    expect(tickers.sort()).toEqual(["SMH", "VWO", "VWRA"])
  })

  it("still reconciles to the same total without the zero rows", () => {
    const lt = computeLookThrough(BOOK_WITH_A_CLOSED_ROW)
    const equity = lt.assets.find((a) => a.key === "equity")!
    const sum = equity.contributors.reduce((s, c) => s + c.contributionPct, 0)
    expect(sum).toBeCloseTo(equity.pct, 6)
    expect(equity.pct).toBeCloseTo(72.33 + 12.17 + 8.49, 6)
  })
})
