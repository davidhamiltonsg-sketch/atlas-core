import { describe, it, expect } from "vitest"
import { sbrRoute, computeSbrNextMove, computeSbrDca, type SbrPosition } from "@/lib/sbr-engine"

// IBKR was admitted as SBR's 7th governed holding (target 1%, band 0-2%, hard cap 3%,
// no floor) and was, for a time, an ordinary open destination. v1.2 closed it to new
// contributions — a one-off issuance the owner holds rather than an ongoing accumulation
// target, the same treatment A35 already has (see "A35 (contributionsClosed)" below,
// and lib/portfolio-spec.ts's IBKR entry for the live numbers: target 0.95%, hardCap
// null). The three tests that used to live here exercised IBKR breaching its own hard
// cap and being routed around while still open — that scenario can no longer occur (a
// contributionsClosed fund is filtered out of the routing candidate set before any
// hard-cap check runs, so its hardCap field is now inert, mirroring A35's), and the
// general "a hard-capped fund pauses and money reroutes" mechanism they exercised is
// independently covered against a still-open fund in scripts/check-portfolio-v2.ts
// ("SBR hard cap pauses EQAC and routes core"). What replaces them is the same shape of
// test the A35 describe block below already runs: IBKR must never be selected as a
// contribution destination, however underweight it looks, against the REAL production
// spec (sbrRoute/computeSbrDca below take no explicit `c`, so this exercises the actual
// contributionsClosed flag on SILICON_BRICK_ROAD, not a synthetic fixture value).
// value defaults to actualPct against a fictitious 100,000 total — computeSbrDca derives
// its own zero-check from summed `.value`, not `.actualPct` (both real call sites,
// lib/next-move-plan.ts and components/sbr/sbr-dashboard.tsx, always populate both fields
// together; a fixture that sets only actualPct silently falls through to the "empty" branch).
function pos(overrides: Partial<SbrPosition> & { ticker: string }): SbrPosition {
  return {
    name: overrides.ticker, color: "#000", value: (overrides.actualPct ?? 0) * 1000, actualPct: 0, targetPct: 0,
    rangeLow: 0, rangeHigh: 100, hardCap: null, latestPrice: 100, hi52: 100,
    ...overrides,
  }
}

describe("SBR routing — IBKR (contributionsClosed since v1.2)", () => {
  it("never selects IBKR as a destination even when it is the furthest-underweight holding", () => {
    // IBKR held at 0% against its real 0.95% target (see lib/portfolio-spec.ts) is a
    // -0.95pp gap — the most underweight fund here, since every other fund sits AT OR
    // ABOVE its own target (VWRA/EQAC/SMH/BTC all overweight, DBMFE exactly on target).
    // Runs against the REAL, default SILICON_BRICK_ROAD constitution.
    const positions = [
      pos({ ticker: "VWRA", actualPct: 62, targetPct: 61.89, hardCap: 72.52, rangeLow: 58.01, rangeHigh: 67.68 }),
      pos({ ticker: "EQAC", actualPct: 10, targetPct: 9.67, hardCap: 14.50, rangeLow: 7.26, rangeHigh: 12.09 }),
      pos({ ticker: "SMH", actualPct: 5, targetPct: 4.83, hardCap: 9.67, rangeLow: 3.62, rangeHigh: 6.05 }),
      pos({ ticker: "BTC", actualPct: 5, targetPct: 4.83, floor: 1.93, hardCap: 8, rangeLow: 3.62, rangeHigh: 6.05 }),
      pos({ ticker: "DBMFE", actualPct: 14, targetPct: 14.25, floor: 7.13, hardCap: 21.38, rangeLow: 10.69, rangeHigh: 17.81 }),
      pos({ ticker: "IBKR", actualPct: 0, targetPct: 0.95, hardCap: null, rangeLow: 0, rangeHigh: 1.9 }),
    ]
    const branch = sbrRoute(positions, 100_000)
    expect(branch.tag).not.toBe("hard_cap") // IBKR has no hard cap to breach, closed or not
    if (branch.tag === "underweight" || branch.tag === "standard") expect(branch.fund.ticker).not.toBe("IBKR")

    const move = computeSbrNextMove(positions, 100_000)
    expect(move.ticker).not.toBe("IBKR")
    expect(move.ticker).toBe("DBMFE") // the next-furthest-underweight fund still open to contributions

    const dca = computeSbrDca(positions, 1_000)
    const ibkrAlloc = dca.allocations.find(a => a.ticker === "IBKR")!
    expect(ibkrAlloc.amount).toBe(0)
    expect(ibkrAlloc.tag).toBe("zeroed")
    expect(dca.allocations.some(a => a.amount > 0 && a.ticker !== "IBKR")).toBe(true)
  })
})

describe("SBR routing — A35 (contributionsClosed since v1.1, rebased and capped at 3.58% in v1.3)", () => {
  it("never selects A35 as a destination even when it is the furthest-underweight holding", () => {
    // A35 held at 0% against its real 3.58% target (see lib/portfolio-spec.ts — v1.3 rebased
    // and capped it at its actual current weight, not zeroed; it's held, not exited) is a
    // -3.58pp gap — the most underweight fund here, since every other fund sits at or above
    // its own target. Runs against the REAL, default SILICON_BRICK_ROAD constitution
    // (sbrRoute/computeSbrDca take no explicit `c` below), so this exercises the actual
    // contributionsClosed flag on the actual production spec, not a synthetic fixture value.
    const positions = [
      pos({ ticker: "VWRA", actualPct: 62, targetPct: 61.89, hardCap: 72.52, rangeLow: 58.01, rangeHigh: 67.68 }),
      pos({ ticker: "EQAC", actualPct: 10, targetPct: 9.67, hardCap: 14.50, rangeLow: 7.26, rangeHigh: 12.09 }),
      pos({ ticker: "SMH", actualPct: 5, targetPct: 4.83, hardCap: 9.67, rangeLow: 3.62, rangeHigh: 6.05 }),
      pos({ ticker: "BTC", actualPct: 5, targetPct: 4.83, floor: 1.93, hardCap: 8, rangeLow: 3.62, rangeHigh: 6.05 }),
      pos({ ticker: "DBMFE", actualPct: 14, targetPct: 14.25, floor: 7.13, hardCap: 21.38, rangeLow: 10.69, rangeHigh: 17.81 }),
      pos({ ticker: "A35", actualPct: 0, targetPct: 3.58, hardCap: 3.58, rangeLow: 0, rangeHigh: 3.58 }),
    ]
    const branch = sbrRoute(positions, 100_000)
    expect(branch.tag).not.toBe("hard_cap") // A35 held at 0% has no hard cap to breach
    if (branch.tag === "underweight" || branch.tag === "standard") expect(branch.fund.ticker).not.toBe("A35")

    const move = computeSbrNextMove(positions, 100_000)
    expect(move.ticker).not.toBe("A35")
    expect(move.ticker).toBe("DBMFE") // the next-furthest-underweight fund still open to contributions

    const dca = computeSbrDca(positions, 1_000)
    const a35Alloc = dca.allocations.find(a => a.ticker === "A35")!
    expect(a35Alloc.amount).toBe(0)
    expect(a35Alloc.tag).toBe("zeroed")
    expect(dca.allocations.some(a => a.amount > 0 && a.ticker !== "A35")).toBe(true)
  })
})
