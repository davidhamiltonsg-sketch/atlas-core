import { describe, it, expect } from "vitest"
import {
  resolveScreenshotCostBasis,
  foldDuplicateExtractedRows,
  isCostBasisPlausible,
  COST_BASIS_CONSISTENCY_LIMIT,
} from "@/lib/screenshot-import"
import { resolvePerformanceFigure } from "@/lib/sbr-engine"

/**
 * SBR cost basis from the screenshot upload (not a separate manual entry).
 *
 * The broker statement the owner uploads to update holdings also carries a cost-basis
 * column per position. The extractor reads it, the import converts it to SGD exactly
 * like `value`, and the snapshot stores it with source "manual" — so unrealised P&L
 * and the PERFORMANCE card can finally show the true return instead of the
 * snapshot-to-snapshot change. A row with no readable cost basis must leave any
 * existing cost basis untouched (carried forward by upsertSnapshotToday), never null it.
 *
 * Fixture rates and amounts are generic — no live SBR figures appear anywhere here.
 */
const USD_SGD = 1.35
const EUR_SGD = 1.45
const AS_OF = new Date("2026-11-18T12:00:00Z")

describe("resolveScreenshotCostBasis — conversion mirrors value", () => {
  it("converts a USD cost basis to SGD and derives unrealised P&L from the SGD value", () => {
    const fields = resolveScreenshotCostBasis(1000, "USD", 1200, USD_SGD, EUR_SGD, AS_OF)
    expect(fields).toEqual({
      costBasis: 1350,
      unrealizedPnl: -150,
      costBasisSource: "manual",
      costBasisAsOf: AS_OF,
      costBasisFxRate: 1.35,
    })
  })

  it("converts a EUR cost basis with the EUR rate", () => {
    const fields = resolveScreenshotCostBasis(1000, "EUR", 1500, USD_SGD, EUR_SGD, AS_OF)
    expect(fields?.costBasis).toBe(1450)
    expect(fields?.unrealizedPnl).toBe(50)
    expect(fields?.costBasisFxRate).toBe(1.45)
  })

  it("passes an SGD cost basis through at 1:1 with fx rate 1", () => {
    const fields = resolveScreenshotCostBasis(1000, "SGD", 900, USD_SGD, EUR_SGD, AS_OF)
    expect(fields?.costBasis).toBe(1000)
    expect(fields?.unrealizedPnl).toBe(-100)
    expect(fields?.costBasisFxRate).toBe(1)
  })

  it("passes through unconverted when the currency can't convert — exactly like value", () => {
    // convertToSgd returns the figure unchanged for an unhandled currency rather than
    // guessing; the cost-basis path must not invent a conversion value doesn't get.
    const fields = resolveScreenshotCostBasis(1000, "GBp", 900, USD_SGD, EUR_SGD, AS_OF)
    expect(fields?.costBasis).toBe(1000)
    expect(fields?.costBasisFxRate).toBeNull()
  })

  it.each([
    ["absent", undefined],
    ["zero", 0],
    ["negative", -500],
    ["NaN", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
  ])("returns null for a %s cost basis — 'unknown', never zero", (_label, costBasis) => {
    expect(resolveScreenshotCostBasis(costBasis, "USD", 1000, USD_SGD, EUR_SGD, AS_OF)).toBeNull()
  })
})

describe("screenshot cost basis — carry-forward on refresh", () => {
  it("an upload row with no readable cost basis spreads NO cost-basis keys into the snapshot write", () => {
    // This is the contract upsertSnapshotToday's carry-forward depends on: omitted keys
    // carry the prior snapshot's cost basis forward, while an explicitly-passed null
    // would defeat it. The import must therefore never write costBasis: null.
    const spread = { ...(resolveScreenshotCostBasis(undefined, "USD", 1000, USD_SGD, EUR_SGD) ?? {}) }
    expect("costBasis" in spread).toBe(false)
    expect("unrealizedPnl" in spread).toBe(false)
    expect("costBasisSource" in spread).toBe(false)
    expect("costBasisAsOf" in spread).toBe(false)
    expect("costBasisFxRate" in spread).toBe(false)
  })

  it("a row WITH a readable cost basis spreads the full field set", () => {
    const spread = { ...(resolveScreenshotCostBasis(1000, "USD", 1200, USD_SGD, EUR_SGD, AS_OF) ?? {}) }
    expect(spread.costBasis).toBe(1350)
    expect(spread.unrealizedPnl).toBe(-150)
    expect(spread.costBasisSource).toBe("manual")
    expect(spread.costBasisAsOf).toBe(AS_OF)
    expect(spread.costBasisFxRate).toBe(1.35)
  })
})

describe("foldDuplicateExtractedRows — cost basis folds like value", () => {
  it("sums cost basis with units and value when the currencies match", () => {
    const folded = foldDuplicateExtractedRows([
      { ticker: "VWRA", units: 100, price: 100, value: 10000, currency: "USD", costBasis: 9000 },
      { ticker: "VWRA", units: 50, price: 100, value: 5000, currency: "USD", costBasis: 4500 },
    ])
    expect(folded).toHaveLength(1)
    expect(folded[0]).toMatchObject({ ticker: "VWRA", units: 150, value: 15000, costBasis: 13500 })
  })

  it("keeps the known cost basis when only one duplicate row carries it", () => {
    const folded = foldDuplicateExtractedRows([
      { ticker: "VWRA", units: 100, price: 100, value: 10000, currency: "USD", costBasis: 9000 },
      { ticker: "VWRA", units: 50, price: 100, value: 5000, currency: "USD" },
    ])
    expect(folded[0].costBasis).toBe(9000)
  })

  it("leaves cost basis absent — not zero — when neither duplicate row has one", () => {
    const folded = foldDuplicateExtractedRows([
      { ticker: "VWRA", units: 100, price: 100, value: 10000, currency: "USD" },
      { ticker: "VWRA", units: 50, price: 100, value: 5000, currency: "USD" },
    ])
    expect(folded[0].costBasis).toBeUndefined()
  })

  it("keeps the larger-value row — with its cost basis — when the currencies differ", () => {
    const folded = foldDuplicateExtractedRows([
      { ticker: "VWRA", units: 100, price: 10, value: 1000, currency: "USD", costBasis: 900 },
      { ticker: "VWRA", units: 100, price: 20, value: 2000, currency: "EUR", costBasis: 1800 },
    ])
    expect(folded).toHaveLength(1)
    expect(folded[0]).toMatchObject({ value: 2000, currency: "EUR", costBasis: 1800 })
  })
})

describe("isCostBasisPlausible — validate against the statement's own figures", () => {
  it("accepts a cost basis at, above and below its own value within the limit", () => {
    expect(isCostBasisPlausible(1000, 1000)).toBe(true)
    // A genuine deep loser: down 80% from cost is 5× value — inside the bound.
    expect(isCostBasisPlausible(5000, 1000)).toBe(true)
    // A genuine multi-bagger: value 5× cost — inside the bound.
    expect(isCostBasisPlausible(200, 1000)).toBe(true)
  })

  it(`accepts exactly ${COST_BASIS_CONSISTENCY_LIMIT}× either way — the boundary is a real position, not a misread`, () => {
    expect(isCostBasisPlausible(10000, 1000)).toBe(true)
    expect(isCostBasisPlausible(100, 1000)).toBe(true)
  })

  it("rejects a cost basis wildly out of line with its own value — a misread column or digit error", () => {
    // 100× value: a digit slipped in, or the P&L column was read as cost basis.
    expect(isCostBasisPlausible(100000, 1000)).toBe(false)
    // 1/100th of value: a daily-change figure read in place of cost basis.
    expect(isCostBasisPlausible(10, 1000)).toBe(false)
  })

  it("rejects non-positive inputs — a zero/negative cost basis is not a real figure", () => {
    expect(isCostBasisPlausible(0, 1000)).toBe(false)
    expect(isCostBasisPlausible(-500, 1000)).toBe(false)
    expect(isCostBasisPlausible(1000, 0)).toBe(false)
  })

  it("honours an explicit limit when the caller passes one", () => {
    expect(isCostBasisPlausible(4000, 1000, 3)).toBe(false)
    expect(isCostBasisPlausible(2000, 1000, 3)).toBe(true)
  })
})

describe("resolvePerformanceFigure — true return vs fallback", () => {
  it("shows the true return (total unrealised P&L) when cost basis is known", () => {
    expect(resolvePerformanceFigure(-150, 400)).toBe(-150)
  })

  it("a true return of exactly zero is a real answer, not a missing one", () => {
    expect(resolvePerformanceFigure(0, 500)).toBe(0)
  })

  it("falls back to the snapshot-to-snapshot change while cost basis is missing", () => {
    expect(resolvePerformanceFigure(null, 400)).toBe(400)
    expect(resolvePerformanceFigure(null, -120)).toBe(-120)
  })

  it("is null only when neither figure exists, so the card never invents a number", () => {
    expect(resolvePerformanceFigure(null, null)).toBeNull()
  })
})
