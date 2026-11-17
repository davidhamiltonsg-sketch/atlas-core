import { describe, it, expect } from "vitest"
import { assetConfigFromAllocation, runMC, computeRiskBreakdown, sharpeRatio, sortinoRatio, type AssetConfig } from "@/lib/gbm-engine"
import { ATLAS_SPEC, SBR_SPEC } from "@/lib/portfolio-spec"
import { economicSleeveTicker } from "@/lib/instrument-identity"

// The default SBR asset mix used across several suites below (mirrors the "never produces
// NaN" fixture above, with A35 added back so weights sum to 1).
const SBR_DEFAULT_MIX: AssetConfig[] = [
  { ticker: "VWRA", weight: 0.6189, mu: [0.05, 0.085, 0.12] },
  { ticker: "EQAC", weight: 0.0967, mu: [0.05, 0.105, 0.15] },
  { ticker: "SMH", weight: 0.0483, mu: [0.04, 0.115, 0.18] },
  { ticker: "BTC", weight: 0.0483, mu: [-0.10, 0.12, 0.25] },
  { ticker: "DBMFE", weight: 0.1425, mu: [0, 0.06, 0.10] },
  { ticker: "IBKR", weight: 0.0095, mu: [-0.15, 0.07, 0.20] },
  { ticker: "A35", weight: 0.0358, mu: [0.02, 0.03, 0.04] },
]

const atlasResolve = (t: string) => economicSleeveTicker(t, "atlas-core")
const sbrResolve = (t: string) => economicSleeveTicker(t, "silicon-brick-road")

describe("assetConfigFromAllocation", () => {
  it("blends weights from actual current allocation, not target weights", () => {
    // A portfolio drifted heavily toward SMHLN versus its 8% target.
    const alloc = { VWRA: 60, SMHLN: 25, VFEA: 10, MMLP: 2, IBIT: 3 }
    const assets = assetConfigFromAllocation(ATLAS_SPEC.funds, alloc, atlasResolve)
    const smhln = assets.find(a => a.ticker === "SMHLN")!
    expect(smhln.weight).toBeCloseTo(0.25, 5)
    const vwra = assets.find(a => a.ticker === "VWRA")!
    expect(vwra.weight).toBeCloseTo(0.60, 5)
  })

  it("returned weights sum to 1 when allocation fully covers the fund list", () => {
    const alloc = { VWRA: 60, SMHLN: 25, VFEA: 10, MMLP: 2, IBIT: 3 }
    const assets = assetConfigFromAllocation(ATLAS_SPEC.funds, alloc, atlasResolve)
    const total = assets.reduce((s, a) => s + a.weight, 0)
    expect(total).toBeCloseTo(1, 5)
  })

  it("folds a divergent/alternate-line ticker onto its governed sleeve", () => {
    // GBTC is a real §5.6 divergent holding that must count toward IBIT's weight, not
    // vanish as unclassified (the same failure mode blendedGrowthRates already guards).
    const alloc = { VWRA: 90, GBTC: 10 }
    const assets = assetConfigFromAllocation(ATLAS_SPEC.funds, alloc, atlasResolve)
    const ibit = assets.find(a => a.ticker === "IBIT")!
    expect(ibit.weight).toBeCloseTo(0.10, 5)
  })

  it("excludes an unrecognised ticker from both numerator and denominator", () => {
    // 20% sits in something the fund list doesn't know — the matched 80% should still
    // renormalise to 1 across itself, not silently leave the simulation short of capital.
    const alloc = { VWRA: 72, SMHLN: 8, SOMETHING_UNKNOWN: 20 }
    const assets = assetConfigFromAllocation(ATLAS_SPEC.funds, alloc, atlasResolve)
    const total = assets.reduce((s, a) => s + a.weight, 0)
    expect(total).toBeCloseTo(1, 5)
    const vwra = assets.find(a => a.ticker === "VWRA")!
    expect(vwra.weight).toBeCloseTo(0.9, 5) // 72 / (72+8)
  })

  it("falls back to target weights for an empty account", () => {
    const assets = assetConfigFromAllocation(ATLAS_SPEC.funds, {}, atlasResolve)
    const vwra = assets.find(a => a.ticker === "VWRA")!
    expect(vwra.weight).toBeCloseTo(ATLAS_SPEC.funds.find(f => f.ticker === "VWRA")!.target / 100, 5)
  })

  it("SBR: blends by current allocation and includes the new IBKR satellite", () => {
    const alloc = { VWRA: 64, EQAC: 10, SMH: 5, BTC: 5, DBMFE: 15, IBKR: 1 }
    const assets = assetConfigFromAllocation(SBR_SPEC.funds, alloc, sbrResolve)
    const ibkr = assets.find(a => a.ticker === "IBKR")!
    expect(ibkr.weight).toBeCloseTo(0.01, 5)
    const total = assets.reduce((s, a) => s + a.weight, 0)
    expect(total).toBeCloseTo(1, 5)
  })

  it("SBR: a drifted account (no IBKR held yet) still simulates correctly with zero weight", () => {
    const alloc = { VWRA: 68, EQAC: 12, SMH: 6, BTC: 6, DBMFE: 8 }
    const assets = assetConfigFromAllocation(SBR_SPEC.funds, alloc, sbrResolve)
    const ibkr = assets.find(a => a.ticker === "IBKR")!
    expect(ibkr.weight).toBe(0)
    const total = assets.reduce((s, a) => s + a.weight, 0)
    expect(total).toBeCloseTo(1, 5)
  })
})

describe("runMC — correlation matrix repair", () => {
  // Regression test for a real, pre-existing bug: ASSET_CORRELATION's hand-set VWRA/EQAC/SMH
  // pairwise values (0.88, 0.43, 0.82) are not jointly consistent — the assembled matrix has
  // a slightly negative eigenvalue, which drove the unrepaired Cholesky decomposition to an
  // astronomical blowup (see buildCorrelationMatrix's nearestValidCorrelation step) that
  // overflowed to NaN a few steps later in the simulation loop. This reproduced with SBR's
  // own default target-weight mix — i.e. the fan chart, drawdown table and milestone table
  // were silently NaN for any normal SBR portfolio before the fix, using either target or
  // actual current weights (the same asset set triggers it either way).
  it("never produces NaN for SBR's full default asset mix", () => {
    const assets: AssetConfig[] = [
      { ticker: "VWRA", weight: 0.64, mu: [0.05, 0.085, 0.12] },
      { ticker: "EQAC", weight: 0.10, mu: [0.05, 0.105, 0.15] },
      { ticker: "SMH", weight: 0.05, mu: [0.04, 0.115, 0.18] },
      { ticker: "BTC", weight: 0.05, mu: [-0.10, 0.12, 0.25] },
      { ticker: "DBMFE", weight: 0.15, mu: [0, 0.06, 0.10] },
      { ticker: "IBKR", weight: 0.01, mu: [-0.15, 0.07, 0.20] },
    ]
    const r = runMC(assets, 500, 1, 11_000, 15, 1_000, 0, 0, [500_000, 1_000_000, 1_500_000], [5, 10, 15])
    expect(r.fan.flat().some(Number.isNaN)).toBe(false)
    expect(r.ddP.some(Number.isNaN)).toBe(false)
    // Sanity: a 15-year median with real DCA should meaningfully exceed the starting value.
    expect(r.fan[15][3]).toBeGreaterThan(11_000)
  })

  it("never produces NaN for Atlas's full ratified asset mix", () => {
    const assets: AssetConfig[] = [
      { ticker: "VWRA", weight: 0.66, mu: [0.05, 0.09, 0.13] },
      { ticker: "SMHLN", weight: 0.08, mu: [0.04, 0.115, 0.18] },
      { ticker: "VFEA", weight: 0.14, mu: [0.03, 0.08, 0.14] },
      { ticker: "MMLP", weight: 0.04, mu: [0.02, 0.06, 0.10] },
      { ticker: "IBIT", weight: 0.08, mu: [-0.10, 0.12, 0.25] },
    ]
    const r = runMC(assets, 500, 1, 20_000, 19, 3_000, 20_000, 0.05, [1e6, 2e6, 3e6], [5, 10, 15, 19])
    expect(r.fan.flat().some(Number.isNaN)).toBe(false)
    expect(r.ddP.some(Number.isNaN)).toBe(false)
  })
})

describe("runMC — annual lump: January timing, flat amount (David's rulings, 17 Nov 2026)", () => {
  // Pins both rulings against runMC's own seeded paths, so a future refactor that
  // reverts either one fails loudly instead of silently moving the 2045 figure:
  //   1. Timing = January: the lump lands at the START of the year, before that year's
  //      monthly compounding, so it earns a full year of growth — matching
  //      projectPortfolio and the "January lump" name in ATLAS_SPEC. (Before the fix
  //      it landed after December compounding: a 1-year lump came back worth exactly
  //      its face value, $20,000, with zero growth.)
  //   2. Growth = flat: the lump stays $20,000 every year; only the monthly DCA grows
  //      5%/yr ("20k each year lump sum then 5% each year increase in DCA"). (Before
  //      the fix runMC grew the lump 5%/yr too, overstating the 2045 figure by ~$386k.)
  // Method: paired runs with identical seeded draws (runMC reseeds deterministically
  // on every call), so the median uplift of bonus-vs-no-bonus isolates the lump
  // stream alone. A35 is the lowest-volatility sleeve (σ 0.08), so the sample median
  // sits within ~0.2% of the closed-form median drift mu − σ²/2 = 7.44% — bands below
  // are ±~2%, wide enough for platform float noise, far too tight to admit the old
  // behaviour (year-end 1y uplift is exactly $20,000; grown 19y uplift is ~$1.16M).
  const A35: AssetConfig[] = [{ ticker: "A35", weight: 1, mu: [0.0776, 0.0776, 0.0776] }]
  const medianUplift = (years: number, bonus: number) => {
    const withBonus = runMC(A35, 5000, 1, 0, years, 0, bonus, 0.05, [], [])
    const without = runMC(A35, 5000, 1, 0, years, 0, 0, 0.05, [], [])
    return withBonus.fan[years][3] - without.fan[years][3]
  }

  it("a 1-year lump earns a full year of growth (January, not year-end)", () => {
    const uplift = medianUplift(1, 20_000)
    // Closed form: $20,000 × exp(7.44%) ≈ $21,545. Year-end would be exactly $20,000.
    expect(uplift).toBeGreaterThan(21_000)
    expect(uplift).toBeLessThan(22_000)
  })

  it("a 19-year lump stream is flat, not grown 5%/yr", () => {
    const uplift = medianUplift(19, 20_000)
    // Closed form for the flat January stream: ≈ $867,710. The old grown stream
    // measured ≈ $1,163,415 on this same fixture.
    expect(uplift).toBeGreaterThan(854_000)
    expect(uplift).toBeLessThan(884_000)
    // Two 19-year × 5,000-path simulations: slow under full-suite load (the same
    // class of timeout the Monte Carlo suite already carries), so allow 15s.
  }, 15_000)

  it("the monthly DCA still grows 5%/yr (the growth ruling applies to DCA, not the lump)", () => {
    const grown = runMC(A35, 5000, 1, 0, 5, 1000, 0, 0.05, [], [])
    const flat = runMC(A35, 5000, 1, 0, 5, 1000, 0, 0, [], [])
    expect(grown.fan[5][3]).toBeGreaterThan(flat.fan[5][3] + 5_000)
  })
})

describe("computeRiskBreakdown", () => {
  it("a single-asset book has no diversification benefit and carries 100% of its own risk", () => {
    const r = computeRiskBreakdown([{ ticker: "VWRA", weight: 1, mu: [0.05, 0.085, 0.12] }])
    expect(r.diversificationRatio).toBeCloseTo(1, 5)
    expect(r.effectiveBets).toBeCloseTo(1, 5)
    expect(r.contributions[0].pctOfVariance).toBeCloseTo(100, 5)
  })

  it("SBR's default mix: contributions sum to ~100%, and diversification is real but modest", () => {
    const r = computeRiskBreakdown(SBR_DEFAULT_MIX)
    const total = r.contributions.reduce((s, c) => s + c.pctOfVariance, 0)
    expect(total).toBeCloseTo(100, 3)
    // Matches the manual cross-check done against the app's own assumptions: ~1.3x, not 1.0
    // (some real diversification) and not much higher (VWRA's 62% weight still dominates).
    expect(r.diversificationRatio).toBeGreaterThan(1.2)
    expect(r.diversificationRatio).toBeLessThan(1.5)
  })

  it("a small, volatile, equity-correlated sleeve can carry more risk than its own weight", () => {
    // SMH is ~4.8% of the book by weight but — being both highly volatile and highly
    // correlated with the rest of the growth stack — should carry a noticeably larger share
    // of total variance. This asymmetry is the entire point of the metric; a regression here
    // would mean risk contribution silently collapsed back to tracking weight.
    const r = computeRiskBreakdown(SBR_DEFAULT_MIX)
    const smh = r.contributions.find(c => c.ticker === "SMH")!
    expect(smh.pctOfVariance).toBeGreaterThan(smh.weight * 1.5)
    // DBMFE is the book's diversifier (near-zero correlation to everything else) — it should
    // carry much LESS risk than its weight, the mirror-image case.
    const dbmfe = r.contributions.find(c => c.ticker === "DBMFE")!
    expect(dbmfe.pctOfVariance).toBeLessThan(dbmfe.weight * 0.2)
  })
})

describe("sharpeRatio / sortinoRatio", () => {
  it("return null rather than Infinity/NaN when there is no spread to divide by", () => {
    expect(sharpeRatio({ mean: 0.08, stdev: 0 }, 0.04)).toBeNull()
    expect(sortinoRatio({ mean: 0.08, downsideStdev: 0 }, 0.04)).toBeNull()
  })

  it("sortino exceeds sharpe when downside deviation is smaller than total deviation", () => {
    // The normal case for a positively-skewed growth portfolio: most of the spread is
    // upside, so penalising only the downside half produces a more favourable ratio.
    const stats = { mean: 0.08, stdev: 0.10, downsideStdev: 0.04 }
    expect(sortinoRatio(stats, 0.04)!).toBeGreaterThan(sharpeRatio(stats, 0.04)!)
  })
})

describe("runMC — risk-adjusted outputs (cagrStats, drawdownRisk)", () => {
  it("time-weighted CAGR is NOT inflated by DCA contributions stacked on a modest starting sum", () => {
    // Regression guard for a real bug caught while building this: an early version computed
    // CAGR as (finalValue/startValue)^(1/years)-1, which conflates investment return with the
    // ~$180K contributed over 15 years on top of a $100K start — every path came out looking
    // like a ~13% "CAGR" regardless of how the underlying assets performed, and downside
    // deviation collapsed to ~0 (contributions smooth over bad years), making Sortino
    // meaningless. The fix tracks a time-weighted return blind to contributions; the base-case
    // mean should land near the deterministic Itô-corrected estimate (~7.3-7.4%), not ~13%.
    const r = runMC(SBR_DEFAULT_MIX, 3000, 1, 100_000, 15, 1000, 0, 0, [], [], 0.04)
    expect(r.cagrStats.mean).toBeGreaterThan(0.04)
    expect(r.cagrStats.mean).toBeLessThan(0.11)
    expect(r.cagrStats.stdev).toBeGreaterThan(0)
    expect(r.cagrStats.downsideStdev).toBeGreaterThan(0)
  })

  it("raising minAcceptableReturn toward the risk-free rate increases downside deviation", () => {
    // Same seeded paths either way (runMC reseeds deterministically on every call), so any
    // difference is attributable ONLY to the MAR shift, not simulation noise.
    const assets: AssetConfig[] = [{ ticker: "VWRA", weight: 1, mu: [0.05, 0.085, 0.12] }]
    const zeroMar = runMC(assets, 2000, 1, 100_000, 15, 500, 0, 0, [], [], 0)
    const rfMar = runMC(assets, 2000, 1, 100_000, 15, 500, 0, 0, [], [], 0.04)
    expect(rfMar.cagrStats.downsideStdev).toBeGreaterThan(zeroMar.cagrStats.downsideStdev)
    // The MAR shift changes downside deviation only — mean/stdev of the same underlying paths
    // must be untouched.
    expect(rfMar.cagrStats.mean).toBeCloseTo(zeroMar.cagrStats.mean, 10)
    expect(rfMar.cagrStats.stdev).toBeCloseTo(zeroMar.cagrStats.stdev, 10)
  })

  it("drawdown VaR95/CVaR95 are finite, non-negative, and CVaR is never below VaR", () => {
    const r = runMC(SBR_DEFAULT_MIX, 2000, 0, 100_000, 15, 1000, 0, 0, [], [], 0.04)
    expect(r.drawdownRisk.var95).toBeGreaterThanOrEqual(0)
    expect(r.drawdownRisk.cvar95).toBeGreaterThanOrEqual(r.drawdownRisk.var95)
    expect(Number.isFinite(r.drawdownRisk.var95)).toBe(true)
    expect(Number.isFinite(r.drawdownRisk.cvar95)).toBe(true)
  })
})
