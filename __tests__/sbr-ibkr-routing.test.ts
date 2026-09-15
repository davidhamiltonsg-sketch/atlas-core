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
      pos({ ticker: "VWRA", actualPct: 65, targetPct: 64.6, hardCap: 75.71, rangeLow: 60.57, rangeHigh: 70.67 }),
      pos({ ticker: "EQAC", actualPct: 10.5, targetPct: 10.1, hardCap: 15.14, rangeLow: 7.58, rangeHigh: 12.62 }),
      pos({ ticker: "SMH", actualPct: 5.1, targetPct: 5.05, hardCap: 10.1, rangeLow: 3.78, rangeHigh: 6.31 }),
      pos({ ticker: "BTC", actualPct: 5.1, targetPct: 5.05, floor: 2.02, hardCap: 8, rangeLow: 3.78, rangeHigh: 6.31 }),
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

describe("SBR routing — A35 (exited, contributionsClosed, target 0% since v1.3)", () => {
  it("never selects A35 as a destination even when it holds a residual, overweight position", () => {
    // A35's target is now 0% (v1.3 exit — the fund holder does not want a bond ballast), so
    // it can no longer be constructed as "underweight" (its gap can never go below 0). The
    // meaningful scenario now: a RESIDUAL A35 holding (units still held pending an actual sale
    // — this app places no SBR trades) sits overweight against its own 0% target, yet must
    // still never be a routing destination, while a genuinely underweight open fund (VWRA
    // here) receives the contribution normally. Runs against the REAL, default
    // SILICON_BRICK_ROAD constitution (sbrRoute/computeSbrDca take no explicit `c` below), so
    // this exercises the actual contributionsClosed flag on the actual production spec, not a
    // synthetic fixture value.
    const positions = [
      pos({ ticker: "VWRA", actualPct: 58, targetPct: 64.6, hardCap: 75.71, rangeLow: 60.57, rangeHigh: 70.67 }),
      pos({ ticker: "EQAC", actualPct: 12, targetPct: 10.1, hardCap: 15.14, rangeLow: 7.58, rangeHigh: 12.62 }),
      pos({ ticker: "SMH", actualPct: 5, targetPct: 5.05, hardCap: 10.1, rangeLow: 3.78, rangeHigh: 6.31 }),
      pos({ ticker: "BTC", actualPct: 5, targetPct: 5.05, floor: 2.02, hardCap: 8, rangeLow: 3.78, rangeHigh: 6.31 }),
      pos({ ticker: "DBMFE", actualPct: 14, targetPct: 14.25, floor: 7.13, hardCap: 21.38, rangeLow: 10.69, rangeHigh: 17.81 }),
      pos({ ticker: "A35", actualPct: 3, targetPct: 0, hardCap: null, rangeLow: 0, rangeHigh: 0 }),
    ]
    const branch = sbrRoute(positions, 100_000)
    expect(branch.tag).not.toBe("hard_cap") // A35 has no hard cap to breach
    if (branch.tag === "underweight" || branch.tag === "standard") expect(branch.fund.ticker).not.toBe("A35")

    const move = computeSbrNextMove(positions, 100_000)
    expect(move.ticker).not.toBe("A35")
    expect(move.ticker).toBe("VWRA") // the next-furthest-underweight fund still open to contributions

    const dca = computeSbrDca(positions, 1_000)
    const a35Alloc = dca.allocations.find(a => a.ticker === "A35")!
    expect(a35Alloc.amount).toBe(0)
    expect(a35Alloc.tag).toBe("zeroed")
    expect(dca.allocations.some(a => a.amount > 0 && a.ticker !== "A35")).toBe(true)
  })
})
