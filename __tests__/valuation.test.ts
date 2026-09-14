import { describe, it, expect } from "vitest"
import { openPositionValuation, COST_BASIS_STALE_DAYS } from "@/lib/valuation"

describe("openPositionValuation — cost-basis staleness", () => {
  const now = new Date("2026-07-18T00:00:00Z")

  it("is not stale when confirmed recently", () => {
    const asOf = new Date(now.getTime() - 5 * 86_400_000)
    const v = openPositionValuation({ value: 1000, units: 10, snapshotCostBasis: 800, snapshotUnrealizedPnl: 200, reportingFxRate: 1, costBasisAsOf: asOf, now })
    expect(v.costBasisStale).toBe(false)
  })

  it(`is stale past ${COST_BASIS_STALE_DAYS} days since last IBKR confirmation`, () => {
    const asOf = new Date(now.getTime() - (COST_BASIS_STALE_DAYS + 5) * 86_400_000)
    const v = openPositionValuation({ value: 1000, units: 10, snapshotCostBasis: 800, snapshotUnrealizedPnl: 200, reportingFxRate: 1, costBasisAsOf: asOf, now })
    expect(v.costBasisStale).toBe(true)
  })

  it("is never stale for a reconstructed (non-IBKR) cost basis — staleness only applies to authoritative sources", () => {
    const asOf = new Date(now.getTime() - (COST_BASIS_STALE_DAYS + 5) * 86_400_000)
    const v = openPositionValuation({ value: 1000, units: 10, reconstructedCostBasis: 800, reportingFxRate: 1, costBasisAsOf: asOf, now })
    expect(v.source).toBe("reconstructed")
    expect(v.costBasisStale).toBe(false)
  })

  it("is not stale when no as-of date has ever been recorded", () => {
    const v = openPositionValuation({ value: 1000, units: 10, snapshotCostBasis: 800, snapshotUnrealizedPnl: 200, reportingFxRate: 1, now })
    expect(v.costBasisStale).toBe(false)
  })
})

describe("openPositionValuation — price return vs FX effect", () => {
  it("attributes the entire gain to price when the FX rate hasn't moved since cost basis was set", () => {
    // costBasisFxRate === reportingFxRate: the normal case right after a fresh IBKR sync,
    // where value/costBasis/unrealizedPnl were all just converted with the same live rate.
    const v = openPositionValuation({ value: 1300, units: 10, snapshotCostBasis: 1000, snapshotUnrealizedPnl: 300, reportingFxRate: 1.27, costBasisFxRate: 1.27 })
    expect(v.fxEffectSgd).toBeCloseTo(0, 6)
    expect(v.priceReturnSgd).toBeCloseTo(300, 6)
  })

  it("splits out FX drift when the rate has moved since cost basis was captured", () => {
    // US$1,000 cost basis fixed at 1.20, now translated at a live rate of 1.30 with the price
    // unchanged (value stayed 1000*1.20 in native terms, i.e. still costs the same in USD) —
    // the whole SGD swing should read as FX, not price return.
    const costBasisFxRate = 1.20
    const reportingFxRate = 1.30
    const costBasisSgd = 1000 * costBasisFxRate // 1200
    const valueSgd = 1000 * reportingFxRate // 1300 — same native value, new rate
    const unrealizedPnl = valueSgd - costBasisSgd // 100
    const v = openPositionValuation({ value: valueSgd, units: 10, snapshotCostBasis: costBasisSgd, snapshotUnrealizedPnl: unrealizedPnl, reportingFxRate, costBasisFxRate })
    expect(v.fxEffectSgd).toBeCloseTo(100, 6)
    expect(v.priceReturnSgd).toBeCloseTo(0, 6)
  })

  it("always sums priceReturnSgd + fxEffectSgd back to unrealizedPnl exactly", () => {
    const v = openPositionValuation({ value: 11500, units: 50, snapshotCostBasis: 9000, snapshotUnrealizedPnl: 2500, reportingFxRate: 1.31, costBasisFxRate: 1.22 })
    expect(v.priceReturnSgd! + v.fxEffectSgd!).toBeCloseTo(v.unrealizedPnl!, 6)
  })

  it("can't split the return when costBasisFxRate is unknown (pre-migration snapshot)", () => {
    const v = openPositionValuation({ value: 1300, units: 10, snapshotCostBasis: 1000, snapshotUnrealizedPnl: 300, reportingFxRate: 1.27 })
    expect(v.fxEffectSgd).toBeNull()
    expect(v.priceReturnSgd).toBeNull()
  })

  it("reverses cost basis into native-currency terms using the rate at capture time, not today's rate", () => {
    // Same SGD cost basis, but costBasisFxRate (1.20, when it was captured) differs from
    // reportingFxRate (1.30, today) — averagePriceInstrumentCurrency should divide by the
    // FORMER, or it silently drifts every time the live rate moves even though nothing about
    // the recorded cost basis changed.
    const v = openPositionValuation({ value: 1300, units: 10, snapshotCostBasis: 1200, snapshotUnrealizedPnl: 100, reportingFxRate: 1.30, costBasisFxRate: 1.20 })
    expect(v.averagePriceInstrumentCurrency).toBeCloseTo(1200 / 10 / 1.20, 6) // = 100
  })
})
