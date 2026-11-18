import { describe, it, expect } from "vitest"
import { blendedGrowthRates, planFlowsToSgd, projectPortfolio } from "@/lib/forecast"
import { assetConfigFromAllocation, runMC } from "@/lib/gbm-engine"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import { economicSleeveTicker } from "@/lib/instrument-identity"

/**
 * Projection currency mix (fixed 18 Nov 2026): the 2045 projection starts from an
 * SGD NAV, but the plan flows (US$3,000/mo DCA, US$20,000 January lump, RSU vests)
 * were fed in unconverted — as if they were SGD — understating every future
 * contribution by the USD/SGD rate. planFlowsToSgd is the single conversion point
 * at the call-site boundary; projectPortfolio / runMC take SGD throughout.
 */
describe("planFlowsToSgd", () => {
  it("converts the monthly DCA and the January lump at the live rate", () => {
    const flows = planFlowsToSgd(3000, 20_000, [], 1.2888)
    expect(flows.monthlySgd).toBeCloseTo(3866.4, 6)
    expect(flows.annualLumpSgd).toBeCloseTo(25_776, 6)
    expect(flows.extrasSgd).toEqual([])
  })

  it("converts each RSU vest extra, preserving its scheduled month", () => {
    const flows = planFlowsToSgd(3000, 20_000, [
      { monthsFromNow: 3, amount: 5000 },
      { monthsFromNow: 15, amount: 0 },
    ], 1.2888)
    expect(flows.extrasSgd).toEqual([
      { monthsFromNow: 3, amount: 6444 },
      { monthsFromNow: 15, amount: 0 },
    ])
  })

  it("refuses a non-positive or non-finite rate instead of passing USD off as SGD", () => {
    expect(() => planFlowsToSgd(3000, 20_000, [], 0)).toThrow(RangeError)
    expect(() => planFlowsToSgd(3000, 20_000, [], -1.2888)).toThrow(RangeError)
    expect(() => planFlowsToSgd(3000, 20_000, [], Number.NaN)).toThrow(RangeError)
  })
})

describe("projection with converted flows", () => {
  // Live figures from the 18 Nov 2026 cockpit screenshot: NAV S$148,068, actual
  // allocation VWRA 66.8 / VFEA 13.8 / SMH 7.5 / IBIT 6.8 / MMLP 4.2, 19 years to
  // 2045, DCA growing 5%/yr, lump flat, no RSU vests, rate 1.2888.
  const ALLOC = { VWRA: 66.8, VFEA: 13.8, SMH: 7.5, IBIT: 6.8, MMLP: 4.2 }
  const START = 148_068
  const YEARS = 19
  const GROWTH = 0.05
  const RATE = 1.2888

  it("the converted deterministic 2045 base case is materially higher than the mixed-currency one", () => {
    const { rates } = blendedGrowthRates(ALLOC, 0.04)
    const mixed = projectPortfolio(START, 3000, 20_000, rates.base, YEARS, GROWTH, [])
    const converted = projectPortfolio(
      START,
      3000 * RATE,
      20_000 * RATE,
      rates.base,
      YEARS,
      GROWTH,
      [],
    )
    expect(Math.round(mixed)).toBe(3_629_258)
    expect(Math.round(converted)).toBe(4_502_623)
    expect(converted - mixed).toBeGreaterThan(800_000)
  })

  it("the converted flows land in the projection exactly as planFlowsToSgd produces them", () => {
    const { rates } = blendedGrowthRates(ALLOC, 0.04)
    const flows = planFlowsToSgd(3000, 20_000, [], RATE)
    const viaHelper = projectPortfolio(
      START, flows.monthlySgd, flows.annualLumpSgd, rates.base, YEARS, GROWTH, flows.extrasSgd,
    )
    expect(Math.round(viaHelper)).toBe(4_502_623)
  })

  // Two 3000-path runs take ~4s alone and longer under full-suite load (the same
  // Monte Carlo timing pressure the gbm-engine suite already shows), so this test
  // carries its own timeout rather than the 5s default.
  it("the Monte Carlo P50 moves with the conversion too (seeded, reproducible)", () => {
    const assets = assetConfigFromAllocation(
      ATLAS_SPEC.funds, ALLOC, (t) => economicSleeveTicker(t, "atlas-core"),
    )
    const mixed = runMC(assets, 3000, 1, START, YEARS, 3000, 20_000, GROWTH, [], [], 0.04)
    const converted = runMC(assets, 3000, 1, START, YEARS, 3000 * RATE, 20_000 * RATE, GROWTH, [], [], 0.04)
    expect(Math.round(mixed.fan[YEARS][3])).toBe(3_225_774)
    expect(Math.round(converted.fan[YEARS][3])).toBe(4_010_643)
  }, 30_000)
})
