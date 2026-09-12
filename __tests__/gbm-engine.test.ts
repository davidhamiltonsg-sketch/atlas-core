import { describe, it, expect } from "vitest"
import { assetConfigFromAllocation, runMC, type AssetConfig } from "@/lib/gbm-engine"
import { ATLAS_SPEC, SBR_SPEC } from "@/lib/portfolio-spec"
import { economicSleeveTicker } from "@/lib/instrument-identity"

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
    const alloc = { VWRA: 64, EQAC: 10, SMH: 5, BTC: 5, DBMFE: 10, A35: 5, IBKR: 1 }
    const assets = assetConfigFromAllocation(SBR_SPEC.funds, alloc, sbrResolve)
    const ibkr = assets.find(a => a.ticker === "IBKR")!
    expect(ibkr.weight).toBeCloseTo(0.01, 5)
    const total = assets.reduce((s, a) => s + a.weight, 0)
    expect(total).toBeCloseTo(1, 5)
  })

  it("SBR: a drifted account (no IBKR held yet) still simulates correctly with zero weight", () => {
    const alloc = { VWRA: 68, EQAC: 12, SMH: 6, BTC: 6, DBMFE: 5, A35: 3 }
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
      { ticker: "DBMFE", weight: 0.10, mu: [0, 0.06, 0.10] },
      { ticker: "A35", weight: 0.05, mu: [0.02, 0.03, 0.04] },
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
