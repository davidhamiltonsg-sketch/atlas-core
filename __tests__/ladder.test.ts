import { describe, it, expect } from "vitest"
import { computeLadder, type PositionInput } from "@/lib/ladder"

function pos(overrides: Partial<PositionInput> & { ticker: string; actualPct: number }): PositionInput {
  return {
    name: overrides.ticker, color: "#000", value: overrides.actualPct * 1000,
    targetPct: overrides.actualPct, hardCapPct: null, toleranceBand: 2.5, latestPrice: 100,
    ...overrides,
  }
}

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
