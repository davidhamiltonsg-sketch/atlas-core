import { describe, it, expect } from "vitest"
import { evaluateGovernance } from "@/lib/governance-status"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import type { LookThroughResult } from "@/lib/look-through"

const EMPTY_LT: LookThroughResult = {
  companies: [], sectors: [], geographies: [], assets: [],
  unclassifiedPct: 0, managedFuturesPct: 0, cryptoPct: 0,
  ageDays: 0, freshness: "fresh", stale: false, estimated: true,
  hardSignalsActionable: true, warnings: [], neverRefreshedTickers: [],
}

// Derived from the spec rather than hand-copied. The hand-copied version silently encoded
// v11.0's weights and started failing the moment v11.1 was ratified — a stale fixture
// reporting a breach that only existed in the fixture. Deriving it means "every sleeve
// exactly on target" stays true by construction through any future amendment.
function positions(overrides: Partial<Record<string, number>>) {
  const base: Record<string, number> = Object.fromEntries(ATLAS_SPEC.funds.map((f) => [f.ticker, f.target]))
  const merged: Record<string, number> = { ...base, ...(overrides as Record<string, number>) }
  return Object.entries(merged).map(([ticker, actualPct]) => ({ ticker, actualPct, targetPct: base[ticker] ?? 0 }))
}

describe("evaluateGovernance — hard-cap boundary", () => {
  it("treats a sleeve sitting exactly on its hard cap as a breach, not a pass", () => {
    // SMHLN's hard cap is 12 under v1.2 §5.2. VWRA absorbs the difference so the book still
    // sums to 100 — a fixture that does not is testing arithmetic, not governance.
    const result = evaluateGovernance({ positions: positions({ SMHLN: 12, VWRA: 62 }), bufferPct: 0, lookThrough: EMPTY_LT })
    const drift = result.checks.find(c => c.id === "drift")
    expect(drift?.status).toBe("breach")
  })

  it("still passes comfortably inside the cap", () => {
    // IBIT is held at 6, not at its 8 target: §5.3's bear_risk_off cap IS 8, so under a live
    // bear signal a bitcoin sleeve exactly on target sits exactly on its (inclusive) hard cap.
    // That is the ratified document's own arithmetic, not a fixture defect — but it means
    // "every sleeve on target" is only a clean book in the two non-bear phases, and this test
    // is about the OTHER sleeves' caps, so it must not depend on which phase today is in.
    const result = evaluateGovernance({ positions: positions({ IBIT: 6, VWRA: 68 }), bufferPct: 0, lookThrough: EMPTY_LT })
    const drift = result.checks.find(c => c.id === "drift")
    expect(drift?.status).toBe("ok")
  })
})

describe("evaluateGovernance — Bitcoin sleeve threshold", () => {
  // v1.2 §5.3: target 8, soft band 5–10 (ASYMMETRIC — not 8 ± something), cycle caps 12/10/8.
  // 10% is at or above the cap in EVERY phase (12 only applies in the post-halving bull window,
  // which closed April 2026), so this boundary holds whichever phase the reference prices in
  // lib/bitcoin-cycle.ts currently resolve to.
  it("breaches exactly at the live hard cap", () => {
    const result = evaluateGovernance({ positions: positions({ IBIT: 10, VWRA: 64 }), bufferPct: 0, lookThrough: EMPTY_LT })
    expect(result.checks.find(c => c.id === "bitcoin")?.status).toBe("breach")
  })

  it("watches below the soft floor but above the hard floor", () => {
    // 4% sits under the ratified soft low of 5 and above the hard floor of 3. The band is
    // ASYMMETRIC (5–10 around an 8 target), so a "target ± band" reading cannot produce this
    // boundary at all — it would put the low at 6.5 or 9.5 depending on which half it picked.
    const result = evaluateGovernance({ positions: positions({ IBIT: 4, VWRA: 70 }), bufferPct: 0, lookThrough: EMPTY_LT })
    expect(result.checks.find(c => c.id === "bitcoin")?.status).toBe("watch")
  })

  it("breaches below the ratified hard floor", () => {
    // v1.2 §5.2 gives the sleeve a real 3% floor. Under v11 there was none, and underweight
    // was a soft alert however far it fell.
    const result = evaluateGovernance({ positions: positions({ IBIT: 2, VWRA: 72 }), bufferPct: 0, lookThrough: EMPTY_LT })
    expect(result.checks.find(c => c.id === "bitcoin")?.status).toBe("breach")
  })

  it("is ok within the healthy band", () => {
    // 6% is inside the soft band in every phase: 5–10 unclamped, 5–8 once the bear cap clamps
    // the top (§5.3). The target itself (8) is NOT a safe fixture here — it equals the bear cap.
    const result = evaluateGovernance({ positions: positions({ IBIT: 6, VWRA: 68 }), bufferPct: 0, lookThrough: EMPTY_LT })
    expect(result.checks.find(c => c.id === "bitcoin")?.status).toBe("ok")
  })

  it("stays ok just inside the asymmetric soft low — the live December 2026 book", () => {
    // IBIT at 5.24% after a 44% fall in the trust's price. The ratified band is 5–10, so this
    // is inside it. Mission Control and the Position Ledger used to re-judge the same sleeve
    // with the Holding row's symmetric toleranceBand (2 → 6–10) and reported "1 drift" while
    // this check, the cockpit and the compliance page said in band. Pinned here so the band
    // every surface reads is the ratified one.
    const result = evaluateGovernance({ positions: positions({ IBIT: 5.24, VWRA: 68.76 }), bufferPct: 0, lookThrough: EMPTY_LT })
    expect(result.checks.find(c => c.id === "bitcoin")?.status).toBe("ok")
    expect(result.checks.find(c => c.id === "drift")?.status).toBe("ok")
  })
})

describe("evaluateGovernance — estate-tax two-tier trigger", () => {
  it("is ok below the warn threshold", () => {
    const result = evaluateGovernance({ positions: positions({}), bufferPct: 0, lookThrough: EMPTY_LT, usSitedValueUsd: 10_000 })
    expect(result.checks.find(c => c.id === "estate")?.status).toBe("ok")
  })

  it("has no estate check at all when there is no US-sited exposure", () => {
    const result = evaluateGovernance({ positions: positions({}), bufferPct: 0, lookThrough: EMPTY_LT, usSitedValueUsd: 0 })
    expect(result.checks.find(c => c.id === "estate")).toBeUndefined()
  })

  it("watches between the warn (45k = 75% of the 60k exemption) and mandatory-review (54k = 90%) thresholds", () => {
    const result = evaluateGovernance({ positions: positions({}), bufferPct: 0, lookThrough: EMPTY_LT, usSitedValueUsd: 48_000 })
    expect(result.checks.find(c => c.id === "estate")?.status).toBe("watch")
  })

  it("escalates to breach at the mandatory-review threshold (54k = 90% of the exemption)", () => {
    const result = evaluateGovernance({ positions: positions({}), bufferPct: 0, lookThrough: EMPTY_LT, usSitedValueUsd: 54_000 })
    expect(result.checks.find(c => c.id === "estate")?.status).toBe("breach")
  })
})
