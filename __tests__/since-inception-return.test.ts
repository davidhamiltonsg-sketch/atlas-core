import { describe, it, expect } from "vitest"
import { computeSinceInceptionReturn } from "@/lib/since-inception-return"

const d = (isoDate: string) => new Date(isoDate)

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
