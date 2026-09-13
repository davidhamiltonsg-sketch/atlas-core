import { describe, it, expect } from "vitest"
import { sbrRoute, computeSbrNextMove, computeSbrDca, type SbrPosition } from "@/lib/sbr-engine"

// IBKR was admitted as SBR's 7th governed holding (target 1%, band 0-2%, hard cap 3%,
// no floor) — these scenarios were never exercised by the pre-existing fixtures, all
// of which predate IBKR's admission. A35 was later retired (its 5% target rolled into
// DBMFE, taking it to 15%) then reinstated as an 8th, contribution-closed fund in v1.1 —
// the ×0.95 rebalance that made room for it took DBMFE back down to 14.25%. The IBKR
// fixtures below predate both changes and still use the pre-A35-reinstatement numbers
// (DBMFE 15%, VWRA 60-70/75); that's fine, they're synthetic and self-consistent, not
// read from the live spec — see the "A35 (contributionsClosed)" tests below for coverage
// against the REAL, current SILICON_BRICK_ROAD numbers.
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

const FULL_BOOK_MINUS_IBKR = [
  pos({ ticker: "VWRA", actualPct: 64, targetPct: 64, hardCap: 75, rangeLow: 60, rangeHigh: 70 }),
  pos({ ticker: "EQAC", actualPct: 10, targetPct: 10, hardCap: 15, rangeLow: 7.5, rangeHigh: 12.5 }),
  pos({ ticker: "SMH", actualPct: 5, targetPct: 5, hardCap: 10, rangeLow: 3.75, rangeHigh: 6.25 }),
  pos({ ticker: "BTC", actualPct: 5, targetPct: 5, floor: 2, hardCap: 8, rangeLow: 3.75, rangeHigh: 6.25 }),
  // DBMFE absorbed A35's retired 5% target (10 -> 15); band/floor/hardCap scale by the
  // same multipliers DBMFE already used at 10% (see lib/portfolio-spec.ts).
  pos({ ticker: "DBMFE", actualPct: 15, targetPct: 15, floor: 7.5, hardCap: 22.5, rangeLow: 11.25, rangeHigh: 18.75 }),
]

describe("SBR routing — IBKR (the single-stock satellite)", () => {
  it("pauses IBKR and routes elsewhere once it reaches its 3% hard cap", () => {
    const positions = [
      ...FULL_BOOK_MINUS_IBKR.map(p => p.ticker === "VWRA" ? { ...p, actualPct: 61 } : p),
      pos({ ticker: "IBKR", actualPct: 3, targetPct: 1, hardCap: 3, rangeLow: 0, rangeHigh: 2 }),
    ]
    const branch = sbrRoute(positions, 100_000)
    expect(branch.tag).toBe("hard_cap")
    if (branch.tag === "hard_cap") expect(branch.fund.ticker).toBe("IBKR")

    const move = computeSbrNextMove(positions, 100_000)
    expect(move.severity).toBe("critical")
    expect(move.ticker).toBe("IBKR")
    expect(move.action).toMatch(/Pause IBKR/)
    // The contribution must land somewhere else, not on the paused fund.
    const dca = computeSbrDca(positions, 1_000)
    const ibkrAlloc = dca.allocations.find(a => a.ticker === "IBKR")!
    expect(ibkrAlloc.amount).toBe(0)
    expect(dca.allocations.some(a => a.amount > 0 && a.ticker !== "IBKR")).toBe(true)
  })

  it("routes a contribution to IBKR when it is the furthest-underweight eligible holding", () => {
    // Every other fund sits comfortably at or above target; IBKR is untouched (0%) — the
    // real-world case this admission started from (a stray position not yet grown to target).
    const positions = [
      pos({ ticker: "VWRA", actualPct: 65, targetPct: 64, hardCap: 75, rangeLow: 60, rangeHigh: 70 }),
      pos({ ticker: "EQAC", actualPct: 10, targetPct: 10, hardCap: 15, rangeLow: 7.5, rangeHigh: 12.5 }),
      pos({ ticker: "SMH", actualPct: 5, targetPct: 5, hardCap: 10, rangeLow: 3.75, rangeHigh: 6.25 }),
      pos({ ticker: "BTC", actualPct: 5, targetPct: 5, floor: 2, hardCap: 8, rangeLow: 3.75, rangeHigh: 6.25 }),
      pos({ ticker: "DBMFE", actualPct: 15, targetPct: 15, floor: 7.5, hardCap: 22.5, rangeLow: 11.25, rangeHigh: 18.75 }),
      pos({ ticker: "IBKR", actualPct: 0, targetPct: 1, hardCap: 3, rangeLow: 0, rangeHigh: 2 }),
    ]
    // "standard", not "underweight": IBKR's rangeLow is 0 (no floor — see
    // lib/portfolio-spec.ts), so sitting at 0% is within its accepted range rather than a
    // below-band condition. It still wins routing on gap-to-target via the standard branch's
    // furthest-below-target fallback — same destination, correctly lower urgency.
    const branch = sbrRoute(positions, 100_000)
    expect(branch.tag).toBe("standard")
    if (branch.tag === "standard") expect(branch.fund.ticker).toBe("IBKR")

    const move = computeSbrNextMove(positions, 100_000)
    expect(move.ticker).toBe("IBKR")
    expect(move.severity).toBe("none")

    const dca = computeSbrDca(positions, 1_000)
    const ibkrAlloc = dca.allocations.find(a => a.ticker === "IBKR")!
    expect(ibkrAlloc.amount).toBe(1_000)
    expect(ibkrAlloc.tag).toBe("boosted")
  })

  it("never selects IBKR as a destination once it is at or above its hard cap, even with VWRA underweight elsewhere", () => {
    // VWRA underweight AND IBKR over cap at the same time. IBKR's own breach ranks first
    // (route() checks hard caps before underweight), so the branch that actually fires is
    // IBKR's hard_cap — and for a hard_cap branch, move.ticker names the PAUSED fund
    // (IBKR), not the destination (see lib/sbr-engine.ts's result()). The real assertion
    // this scenario exists for is on eligibleDestination: even with VWRA sitting well
    // below target and eager for cash, the DCA allocator must never route a single dollar
    // to IBKR while it is at/above its cap.
    const positions = [
      pos({ ticker: "VWRA", actualPct: 55, targetPct: 64, hardCap: 75, rangeLow: 60, rangeHigh: 70 }),
      pos({ ticker: "EQAC", actualPct: 10, targetPct: 10, hardCap: 15, rangeLow: 7.5, rangeHigh: 12.5 }),
      pos({ ticker: "SMH", actualPct: 5, targetPct: 5, hardCap: 10, rangeLow: 3.75, rangeHigh: 6.25 }),
      pos({ ticker: "BTC", actualPct: 5, targetPct: 5, floor: 2, hardCap: 8, rangeLow: 3.75, rangeHigh: 6.25 }),
      pos({ ticker: "DBMFE", actualPct: 15, targetPct: 15, floor: 7.5, hardCap: 22.5, rangeLow: 11.25, rangeHigh: 18.75 }),
      pos({ ticker: "IBKR", actualPct: 3, targetPct: 1, hardCap: 3, rangeLow: 0, rangeHigh: 2 }),
    ]
    const branch = sbrRoute(positions, 100_000)
    expect(branch.tag).toBe("hard_cap")
    if (branch.tag === "hard_cap") expect(branch.fund.ticker).toBe("IBKR")

    const move = computeSbrNextMove(positions, 100_000)
    expect(move.ticker).toBe("IBKR") // names the paused fund, not the destination

    // The real guarantee under test: eligibleDestination must exclude IBKR, so the
    // contribution lands on the furthest-underweight fund that isn't over its own cap —
    // VWRA — never on IBKR itself.
    const dca = computeSbrDca(positions, 1_000)
    const ibkrAlloc = dca.allocations.find(a => a.ticker === "IBKR")!
    expect(ibkrAlloc.amount).toBe(0)
    const vwraAlloc = dca.allocations.find(a => a.ticker === "VWRA")!
    expect(vwraAlloc.amount).toBe(1_000)
  })
})

describe("SBR routing — A35 (contributionsClosed)", () => {
  it("never selects A35 as a destination even when it is the furthest-underweight holding", () => {
    // A35 held at 0% against its real 5% target (see lib/portfolio-spec.ts) is a -5pp gap —
    // more underweight than every other fund here. Runs against the REAL, default
    // SILICON_BRICK_ROAD constitution (sbrRoute/computeSbrDca take no explicit `c` below), so
    // this exercises the actual contributionsClosed flag on the actual production spec, not a
    // synthetic fixture value.
    const positions = [
      pos({ ticker: "VWRA", actualPct: 58, targetPct: 60.8, hardCap: 71.25, rangeLow: 57, rangeHigh: 66.5 }),
      pos({ ticker: "EQAC", actualPct: 12, targetPct: 9.5, hardCap: 14.25, rangeLow: 7.13, rangeHigh: 11.88 }),
      pos({ ticker: "SMH", actualPct: 5, targetPct: 4.75, hardCap: 9.5, rangeLow: 3.56, rangeHigh: 5.94 }),
      pos({ ticker: "BTC", actualPct: 5, targetPct: 4.75, floor: 1.9, hardCap: 8, rangeLow: 3.56, rangeHigh: 5.94 }),
      pos({ ticker: "DBMFE", actualPct: 14, targetPct: 14.25, floor: 7.13, hardCap: 21.38, rangeLow: 10.69, rangeHigh: 17.81 }),
      pos({ ticker: "A35", actualPct: 0, targetPct: 5, hardCap: null, rangeLow: 3.75, rangeHigh: 6.25 }),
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
