/**
 * Regression tests for bugs that shipped to production and that the existing suite did not
 * catch. Deliberately written against the observable behaviour the constitution cares about
 * — which sleeve gets funded, which mandate is active — not against internals.
 *
 * Migrated to v1.2's book. The bugs are the same bugs; the sleeve names, targets and floors
 * are the ratified ones, and Visa is gone because v1.2 removed it.
 */
import { describe, it, expect } from "vitest"
import { computeNextBestMove, computeMarketAwareDca, type PositionInput } from "@/lib/next-best-move"
import { blendedGrowthRates } from "@/lib/forecast"
import { maxDrawdown, currentDrawdown } from "@/lib/portfolio-metrics"
import { drawdownTier } from "@/lib/drawdown-protocol"

const pos = (ticker: string, actualPct: number, targetPct: number, hardCapPct: number | null = null): PositionInput => ({
  ticker, name: ticker, color: "#000", value: actualPct * 1000,
  actualPct, targetPct, hardCapPct, toleranceBand: 1.5, latestPrice: 100,
})

/**
 * v1.2 steady state, with the second bitcoin trust (ticker BTC) in run-off and IBIT carrying
 * the sleeve. Caps are the ratified ones — IBIT's is 10 in the live "normal" cycle phase.
 *
 * SMHLN and VFEA are held at their targets. Under §5.6 they are INELIGIBLE for contributions
 * (their held vehicles diverge from the mandate), which is why every routing assertion below
 * lands on VWRA or IBIT — that is the constitution working, not the fixture being convenient.
 */
const book = (ibitPct: number, btcPct = 0) => [
  pos("VWRA", 100 - 8 - 14 - 4 - ibitPct - btcPct, 66, 75),
  pos("SMHLN", 8, 8, 12), pos("VFEA", 14, 14, 18), pos("MMLP", 4, 4, 8),
  pos("BTC", btcPct, 8, 10), pos("IBIT", ibitPct, 0, 10),
]

describe("Bitcoin sleeve is reachable by contribution-first routing", () => {
  it("routes to IBIT when the sleeve is underweight, through its accumulation row", () => {
    // The bug this pins: the bitcoin sleeve was structurally unfundable between its floor and
    // its target, because eligibility judged the ROW (IBIT's own target is 0 under the sleeve
    // transform) instead of the SLEEVE.
    const p = book(3.0)
    expect(computeMarketAwareDca(p, 4050).headline).toBe("Route this contribution to IBIT")
    expect(computeNextBestMove(p, 4050).ticker).toBe("IBIT")
  })

  it("routes floor breaches to the accumulation row and actually allocates the cash", () => {
    const p = book(1.2)
    const plan = computeMarketAwareDca(p, 4050)
    const funded = plan.allocations.filter((a) => a.amount > 0)
    expect(funded).toHaveLength(1)
    // Previously selected the empty BTC run-off row, which the whole-share planner then
    // skipped for want of a price — banking the entire month's contribution.
    expect(funded[0].ticker).toBe("IBIT")
    expect(funded[0].amount).toBe(4050)
    expect(funded[0].reason).toMatch(/IBIT sleeve is 1\.2%, below its 3% hard floor/)
  })

  it("measures the floor on the COMBINED sleeve, so the two trusts together clear it", () => {
    // 1.8 + 1.8 = 3.6, above the ratified 3% floor. Measured on either row alone it would
    // read as a breach and route every contribution at a sleeve that is already funded.
    const move = computeNextBestMove(book(1.8, 1.8), 4050)
    expect(move.what).not.toMatch(/hard floor/)
  })

  it("never routes new money to the BTC run-off row while IBIT exists", () => {
    for (const ibit of [0.5, 3, 5.6, 7]) {
      expect(computeMarketAwareDca(book(ibit), 4050).allocations.find((a) => a.amount > 0)?.ticker).not.toBe("BTC")
    }
  })

  it("still funds BTC directly when no IBIT line exists at all", () => {
    const p = [pos("VWRA", 62.8, 60.2, 70), pos("SMH", 13.1, 13.1, 18), pos("VFEM", 12.1, 12.1, 18),
               pos("MMLP", 4, 4, 8), pos("BTC", 1.2, 5.6, 8), pos("V", 6.8, 5, 6)]
    expect(computeMarketAwareDca(p, 4050).headline).toBe("Route this contribution to BTC")
  })

  it("does not turn a run-off trust into a buy target despite sharing the sleeve", () => {
    const p = [...book(8), pos("GBTC", 1.1, 0, null)]
    expect(computeMarketAwareDca(p, 4050).allocations.find((a) => a.amount > 0)?.ticker).not.toBe("GBTC")
  })
})

describe("forecast resolves accumulation lines to their sleeve's return assumption", () => {
  const alloc = (btcKey: string) => ({ VWRA: 66, SMHLN: 8, VFEA: 14, MMLP: 4, [btcKey]: 8 })

  it("gives the run-off trust the same blended rates as IBIT, and excludes nothing", () => {
    const viaBtc = blendedGrowthRates(alloc("BTC"), 0.035)
    const viaIbit = blendedGrowthRates(alloc("IBIT"), 0.035)
    expect(viaIbit.excludedTickers).toEqual([])
    expect(viaBtc.excludedTickers).toEqual([])
    expect(viaBtc.rates.conservative).toBeCloseTo(viaIbit.rates.conservative, 10)
    expect(viaBtc.rates.base).toBeCloseTo(viaIbit.rates.base, 10)
  })

  it("keeps Bitcoin's negative conservative case in the downside forecast", () => {
    // Dropping the sleeve renormalised the survivors and LIFTED the conservative line.
    expect(blendedGrowthRates(alloc("IBIT"), 0.035).rates.conservative).toBeLessThan(0.04)
  })

  it("still excludes genuinely unmapped instruments", () => {
    // VWO is deliberately NOT in this list any more. Under v11 it was a legacy holding with
    // no return assumption; under §5.6 it is the emerging-markets sleeve's held vehicle, so
    // excluding it would drop a real, funded 12% of the book out of the forecast.
    expect(blendedGrowthRates({ VWRA: 60, VWO: 10, QQQM: 5 }, 0.035).excludedTickers).toEqual(["QQQM"])
  })
})

describe("Article V tiers track CURRENT drawdown, not the historical worst", () => {
  const tl = (vals: number[]) => vals.map((v, i) => ({ date: `2020-01-${String(i + 1).padStart(2, "0")}`, value: v }))

  it("reports no active tier at a fresh high after a deep past drawdown", () => {
    const t = tl([100, 120, 78, 150])
    expect(maxDrawdown(t)).toBeCloseTo(0.35, 6)
    expect(currentDrawdown(t)).toBe(0)
    expect(drawdownTier(-(currentDrawdown(t)! * 100))).toBeNull()
  })

  it("still activates the right tier while genuinely below the high", () => {
    const t = tl([100, 150, 80])
    expect(currentDrawdown(t)).toBeCloseTo(0.4667, 4)
    expect(drawdownTier(-(currentDrawdown(t)! * 100))?.thresholdPct).toBe(-40)
  })

  it("leaves the historical worst available for the risk tile", () => {
    expect(maxDrawdown(tl([100, 120, 78, 150]))).toBeGreaterThan(currentDrawdown(tl([100, 120, 78, 150]))!)
  })
})
