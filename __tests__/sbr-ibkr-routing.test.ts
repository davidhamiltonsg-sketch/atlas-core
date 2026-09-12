import { describe, it, expect } from "vitest"
import { sbrRoute, computeSbrNextMove, computeSbrDca, type SbrPosition } from "@/lib/sbr-engine"

// IBKR was admitted as SBR's 7th governed holding (target 1%, band 0-2%, hard cap 3%,
// no floor) after this session's constitution change — these scenarios were never
// exercised by the pre-existing fixtures, all of which predate IBKR's admission.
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
  pos({ ticker: "DBMFE", actualPct: 10, targetPct: 10, floor: 5, hardCap: 15, rangeLow: 7.5, rangeHigh: 12.5 }),
  pos({ ticker: "A35", actualPct: 5, targetPct: 5, hardCap: 10, rangeLow: 3.75, rangeHigh: 6.25 }),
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
      pos({ ticker: "DBMFE", actualPct: 10, targetPct: 10, floor: 5, hardCap: 15, rangeLow: 7.5, rangeHigh: 12.5 }),
      pos({ ticker: "A35", actualPct: 5, targetPct: 5, hardCap: 10, rangeLow: 3.75, rangeHigh: 6.25 }),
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
      pos({ ticker: "DBMFE", actualPct: 10, targetPct: 10, floor: 5, hardCap: 15, rangeLow: 7.5, rangeHigh: 12.5 }),
      pos({ ticker: "A35", actualPct: 5, targetPct: 5, hardCap: 10, rangeLow: 3.75, rangeHigh: 6.25 }),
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
