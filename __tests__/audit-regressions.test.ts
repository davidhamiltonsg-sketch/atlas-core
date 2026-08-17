/**
 * Regression tests for the v11 swarm-audit findings.
 *
 * Each block pins a bug that shipped to production and that the existing suite did not
 * catch. They are deliberately written against the observable behaviour the constitution
 * cares about (which sleeve gets funded, which mandate is active), not against internals.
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

/** v11 steady state: BTC in run-off at zero, IBIT carrying the sleeve. */
const book = (ibitPct: number, btcPct = 0, vPct = 5) => [
  pos("VWRA", 100 - 13.1 - 12.1 - 4 - ibitPct - btcPct - vPct, 60.2, 70),
  pos("SMH", 13.1, 13.1, 18), pos("VFEM", 12.1, 12.1, 18), pos("MMLP", 4, 4, 8),
  pos("BTC", btcPct, 5.6, 8), pos("IBIT", ibitPct, 0, 8), pos("V", vPct, 5, 6),
]

describe("Bitcoin sleeve is reachable by contribution-first routing", () => {
  it("routes to IBIT when the sleeve is underweight, not to a barely-underweight V", () => {
    const p = book(3.0, 0, 4.9)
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
    expect(funded[0].reason).toMatch(/BTC sleeve is 1\.2%, below its 2% hard floor/)
  })

  it("measures the floor on the COMBINED sleeve, so BTC+IBIT above 2% is not a breach", () => {
    const move = computeNextBestMove(book(1.5, 1.5), 4050)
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

  it("does not turn genuine legacy (GBTC) into a buy target despite sharing the BTC sleeve", () => {
    const p = [...book(5.6, 0, 5), pos("GBTC", 1.1, 0, null)]
    expect(computeMarketAwareDca(p, 4050).allocations.find((a) => a.amount > 0)?.ticker).not.toBe("GBTC")
  })
})

describe("forecast resolves accumulation lines to their sleeve's return assumption", () => {
  const alloc = (btcKey: string) => ({ VWRA: 60.2, SMH: 13.1, VFEM: 12.1, MMLP: 4, [btcKey]: 5.6, V: 5 })

  it("gives IBIT the same blended rates as BTC and excludes nothing", () => {
    const viaBtc = blendedGrowthRates(alloc("BTC"), 0.035)
    const viaIbit = blendedGrowthRates(alloc("IBIT"), 0.035)
    expect(viaIbit.excludedTickers).toEqual([])
    expect(viaIbit.rates.conservative).toBeCloseTo(viaBtc.rates.conservative, 10)
    expect(viaIbit.rates.base).toBeCloseTo(viaBtc.rates.base, 10)
  })

  it("keeps Bitcoin's negative conservative case in the downside forecast", () => {
    // Dropping the sleeve renormalised the survivors and LIFTED the conservative line.
    expect(blendedGrowthRates(alloc("IBIT"), 0.035).rates.conservative).toBeLessThan(0.04)
  })

  it("still excludes genuinely unmapped instruments", () => {
    expect(blendedGrowthRates({ VWRA: 60, VWO: 10, QQQM: 5 }, 0.035).excludedTickers).toEqual(["VWO", "QQQM"])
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
