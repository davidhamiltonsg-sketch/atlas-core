import { describe, it, expect } from "vitest"
import {
  computeSinceInceptionReturn,
  computeSinceInceptionTotalReturn,
  MIN_ANNUALISATION_SPAN_DAYS,
} from "@/lib/since-inception-return"

const d = (isoDate: string) => new Date(isoDate)
const sgt = (s: string) => new Date(`${s}T00:00:00+08:00`)

// The 14 pure-cash IBKR deposits (scripts/backfill-inception-report-2026-09-11.ts).
const CASH_DEPOSITS: Array<[string, number]> = [
  ["2024-10-29", 2000],
  ["2025-04-21", 7000],
  ["2025-08-11", 2000],
  ["2025-12-31", 6000],
  ["2026-01-26", 15000],
  ["2026-03-26", 7700],
  ["2026-04-01", 3000],
  ["2026-04-02", 1000],
  ["2026-04-27", 10000],
  ["2026-04-29", 6000],
  ["2026-05-04", 2500],
  ["2026-05-25", 3000],
  ["2026-06-29", 4000],
  ["2026-06-30", 5500],
]
const cashFlows = CASH_DEPOSITS.map(([date, amount]) => ({ date: sgt(date), amount }))

describe("computeSinceInceptionReturn", () => {
  it("recovers exactly 100%/yr from a single deposit that doubles in exactly one year", () => {
    const r = computeSinceInceptionReturn(
      [{ date: d("2024-01-01"), amount: 1000 }],
      2000,
      d("2025-01-01"),
    )
    expect(r).not.toBeNull()
    expect(r!).toBeCloseTo(1.0, 2)
  })

  it("recovers 0% from a single deposit that is worth exactly what was put in", () => {
    const r = computeSinceInceptionReturn(
      [{ date: d("2024-01-01"), amount: 1000 }],
      1000,
      d("2025-01-01"),
    )
    expect(r).not.toBeNull()
    expect(r!).toBeCloseTo(0, 4)
  })

  it("recovers a negative rate from a loss", () => {
    const r = computeSinceInceptionReturn(
      [{ date: d("2024-01-01"), amount: 1000 }],
      500,
      d("2025-01-01"),
    )
    expect(r).not.toBeNull()
    expect(r!).toBeLessThan(0)
    expect(r!).toBeCloseTo(-0.5, 2)
  })

  it("handles two staggered deposits with no drift beyond the deposits themselves (0% return)", () => {
    // Deposit 1000 at t0, another 1000 six months later, final value is exactly the sum —
    // no growth at all, so XIRR must be ~0% regardless of the staggered timing.
    const r = computeSinceInceptionReturn(
      [
        { date: d("2024-01-01"), amount: 1000 },
        { date: d("2024-07-01"), amount: 1000 },
      ],
      2000,
      d("2025-01-01"),
    )
    expect(r).not.toBeNull()
    expect(r!).toBeCloseTo(0, 2)
  })

  it("treats a withdrawal (negative ContributionRecord amount) as money returned to the investor", () => {
    // Deposit 1000, withdraw 200 six months later, ending value 900 after a year — a real loss
    // once the withdrawal is accounted for, not just "value went down from 1000 to 900".
    const r = computeSinceInceptionReturn(
      [
        { date: d("2024-01-01"), amount: 1000 },
        { date: d("2024-07-01"), amount: -200 },
      ],
      900,
      d("2025-01-01"),
    )
    expect(r).not.toBeNull()
    // Net invested was 800 (1000 - 200 withdrawn) and ended at 900 — a real gain, not a loss,
    // despite the raw value (1000 -> 900) looking like one.
    expect(r!).toBeGreaterThan(0)
  })

  it("returns null with no contributions", () => {
    expect(computeSinceInceptionReturn([], 1000, d("2025-01-01"))).toBeNull()
  })

  it("returns null with a zero or negative current value", () => {
    expect(computeSinceInceptionReturn([{ date: d("2024-01-01"), amount: 1000 }], 0, d("2025-01-01"))).toBeNull()
    expect(computeSinceInceptionReturn([{ date: d("2024-01-01"), amount: 1000 }], -50, d("2025-01-01"))).toBeNull()
  })

  it("returns null rather than fabricating a rate for a near-total loss with no real solution", () => {
    // Two staggered deposits reduced to almost nothing: the NPV curve can stay the same sign
    // across the entire search bracket for a loss this severe and this unevenly timed — a real
    // characteristic of IRR/XIRR (not every cash-flow series has a solution), not a bug. The
    // honest answer is "no rate solves this", not a guessed extreme number.
    const r = computeSinceInceptionReturn(
      [
        { date: d("2024-01-01"), amount: 1000 },
        { date: d("2024-06-01"), amount: 500 },
      ],
      0.0001,
      d("2025-01-01"),
    )
    expect(r).toBeNull()
  })
})

describe("since-inception annualisation guard (18 Nov 2026: the live −86.5%/yr tile)", () => {
  it("reproduces the live −86.5%/yr from the inflated flow series — the solver is fine, the series was wrong", () => {
    // Live tiles: S$595,042 in vs S$148,068 value = −75.1% total. The bulk of
    // that money is dated recently, so the money-weighted window is ~0.69y and
    // annualising the −75.1% total over it gives −86.5% — the number David
    // circled. A small early flow keeps the span over a year (so the guard
    // below does not swallow the reproduction); the big recent flow dominates
    // the solve. This pins the arithmetic; the fix is the resolved series
    // (lib/contribution-ledger.ts), not a change to the solver.
    const r = computeSinceInceptionReturn(
      [
        { date: sgt("2024-11-18"), amount: 1000 },
        { date: sgt("2026-03-10"), amount: 594042 },
      ],
      148068,
      sgt("2026-11-18"),
    )
    expect(r).not.toBeNull()
    expect(r!).toBeCloseTo(-0.865, 2)
  })

  it("withholds the annualised rate when the flow span is under a year, and the total return still answers", () => {
    // A deposit that doubles in six months is +100% total — annualising it to ~+300%/yr
    // would present an extrapolation as a measured rate. Old code returned a number here.
    const flows = [{ date: d("2025-01-01"), amount: 1000 }]
    expect(computeSinceInceptionReturn(flows, 2000, d("2025-07-01"))).toBeNull()
    expect(computeSinceInceptionTotalReturn(flows, 2000)).toBeCloseTo(1.0, 4)
  })

  it("annualises once the span reaches a year", () => {
    expect(MIN_ANNUALISATION_SPAN_DAYS).toBe(365)
    const r = computeSinceInceptionReturn(
      [{ date: d("2024-01-01"), amount: 1000 }],
      2000,
      d("2025-01-01"),
    )
    expect(r).not.toBeNull()
    expect(r!).toBeCloseTo(1.0, 2)
  })

  it("withholds both rates when the flow series is known incomplete (transfer-ins missing)", () => {
    // Cash deposits alone give +123.9%/yr against the live S$148,068 — absurd in the
    // other direction — because ~S$49,559 of ACAT transfer-ins are invisible as inflows.
    // A naive cash-only fix would have flipped the tile from −86.5% to +123.9%.
    const r = computeSinceInceptionReturn(cashFlows, 148068, sgt("2026-11-18"), {
      incompleteFlows: true,
    })
    expect(r).toBeNull()
    expect(computeSinceInceptionTotalReturn(cashFlows, 148068, { incompleteFlows: true })).toBeNull()
  })

  it("documents the cash-only rate the UI withholds: +123.9%/yr without the ACAT inflows", () => {
    // No incompleteFlows flag: the solver faithfully returns what the (incomplete)
    // series implies. This is why the callers must pass the flag — the function
    // cannot know the series is incomplete on its own.
    const r = computeSinceInceptionReturn(cashFlows, 148068, sgt("2026-11-18"))
    expect(r).not.toBeNull()
    expect(r!).toBeCloseTo(1.239, 2)
  })

  it("recovers a plausible +15.1%/yr once the ACAT transfer-ins are in the series", () => {
    // Same 14 deposits plus the ~S$49,559 of ACAT transfer-ins (dated 2025-01-01
    // here — the report gives no dates, so this is a sensitivity check, not a fact).
    const withAcat = [...cashFlows, { date: sgt("2025-01-01"), amount: 49559 }]
    const r = computeSinceInceptionReturn(withAcat, 148068, sgt("2026-11-18"))
    expect(r).not.toBeNull()
    expect(r!).toBeCloseTo(0.151, 2)
  })

  it("total return is value versus net cash in, over any span", () => {
    expect(
      computeSinceInceptionTotalReturn([{ date: d("2025-01-01"), amount: 1000 }], 1480.68),
    ).toBeCloseTo(0.48068, 4)
    expect(computeSinceInceptionTotalReturn([], 1000)).toBeNull()
    expect(
      computeSinceInceptionTotalReturn([{ date: d("2025-01-01"), amount: 1000 }], 0),
    ).toBeNull()
    // Net cash in of zero or less (fully withdrawn) defines no total return.
    expect(
      computeSinceInceptionTotalReturn(
        [
          { date: d("2025-01-01"), amount: 1000 },
          { date: d("2025-02-01"), amount: -1000 },
        ],
        100,
      ),
    ).toBeNull()
  })
})
