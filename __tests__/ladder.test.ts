import { describe, it, expect } from "vitest"
import { computeLadder, type PositionInput } from "@/lib/ladder"

function pos(overrides: Partial<PositionInput> & { ticker: string; actualPct: number }): PositionInput {
  return {
    name: overrides.ticker, color: "#000", value: overrides.actualPct * 1000,
    targetPct: overrides.actualPct, hardCapPct: null, toleranceBand: 2.5, latestPrice: 100,
    ...overrides,
  }
}

describe("computeLadder — the live v1.2 book is not a migration", () => {
  // B2. GOVERNED_OR_VEHICLE holds SLEEVE keys, and on the real book NOT ONE funded row is
  // named after its sleeve: the semiconductor sleeve is held as SMH.US, emerging markets as
  // VWO, and part of bitcoin as the Grayscale mini trust keyed BTC. All three failed the set
  // test, so step 2 "Legacy-position migration" fired on the cockpit, /next, mission control
  // and the monthly cron — telling the owner to liquidate the portfolio they are meant to hold.
  //
  // computeNextBestMove and portfolio-engine-v2 were taught to consult mandatedSleeveFor during
  // the v1.2 migration; ladder.ts was missed and check-current-runtime only asserted the fix in
  // portfolio-engine-v2. The live book is the fixture precisely because a sleeve-named one
  // agrees with the bug.
  const LIVE: PositionInput[] = [
    pos({ ticker: "VWRA", actualPct: 72.3 }),
    pos({ ticker: "VWO", actualPct: 12.3 }),
    pos({ ticker: "SMH.US", actualPct: 8.6 }),
    pos({ ticker: "BTC", actualPct: 4.4 }),
    pos({ ticker: "IBIT", actualPct: 2.4 }),
  ]

  it("does not fire legacy migration on the account as IBKR reports it", () => {
    const step = computeLadder(LIVE, 157_411).steps.find(s => s.label === "Legacy-position migration")
    expect(step?.status).not.toBe("fired")
  })

  it("exempts each §5.6 stand-in on its own, not merely in combination", () => {
    for (const standIn of ["VWO", "SMH.US", "BTC"]) {
      const positions = [pos({ ticker: "VWRA", actualPct: 90 }), pos({ ticker: standIn, actualPct: 10 })]
      const step = computeLadder(positions, 100_000).steps.find(s => s.label === "Legacy-position migration")
      expect(step?.status, standIn).not.toBe("fired")
    }
  })

  it("still fires when a genuinely ungoverned instrument holds value alongside them", () => {
    // The exemption must be for mapped vehicles specifically — not a blanket softening that
    // would hide a real leftover position.
    const step = computeLadder([...LIVE, pos({ ticker: "QQQM", actualPct: 5 })], 157_411)
      .steps.find(s => s.label === "Legacy-position migration")
    expect(step?.status).toBe("fired")
  })

  it("keeps Martin Midstream Partners a migration item", () => {
    // MMLP.US shares a symbol with the Irish UCITS fund and is an unrelated operating company.
    // Exempting it would fold a different security into a governed sleeve's protection.
    const step = computeLadder([pos({ ticker: "VWRA", actualPct: 90 }), pos({ ticker: "MMLP.US", actualPct: 10 })], 100_000)
      .steps.find(s => s.label === "Legacy-position migration")
    expect(step?.status).toBe("fired")
  })
})

describe("computeLadder — governed alias exclusion from legacy migration", () => {
  // Under v1.2 the §5.6 stand-ins (NASDAQ SMH, VWO, the second bitcoin trust) are ALSO not
  // legacy — they are divergent members of governed sleeves. That is covered in
  // check-spec.ts and divergence-5-6.test.ts; this file keeps its narrower original subject:
  // an alternate exchange line of the SAME instrument must never read as a migration item.
  it("does not classify SMGB (SMH's GBP line) as a legacy migration item", () => {
    const positions: PositionInput[] = [
      pos({ ticker: "VWRA", actualPct: 66 }),
      pos({ ticker: "SMGB", actualPct: 8 }), // GBP line of the mandated UCITS fund, same ISIN
      pos({ ticker: "VFEA", actualPct: 14 }),
      pos({ ticker: "MMLP", actualPct: 4 }),
      pos({ ticker: "IBIT", actualPct: 8 }),
    ]
    const result = computeLadder(positions, 100_000)
    expect(result.steps.find(s => s.label === "Legacy-position migration")?.status).not.toBe("fired")
  })

  it("still flags a genuinely non-governed holding as legacy", () => {
    const positions: PositionInput[] = [
      pos({ ticker: "VWRA", actualPct: 70 }),
      pos({ ticker: "IMID", actualPct: 10 }), // never governed by either constitution
      pos({ ticker: "SMHLN", actualPct: 5 }),
      pos({ ticker: "IBIT", actualPct: 5 }),
      pos({ ticker: "MMLP", actualPct: 10 }),
    ]
    const result = computeLadder(positions, 100_000)
    expect(result.steps.find(s => s.label === "Legacy-position migration")?.status).toBe("fired")
  })
})
