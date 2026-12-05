import { describe, it, expect } from "vitest"
import {
  getBitcoinCyclePhase, getBitcoinSleeveHardCap, btcDrawdownFromCycleHighPct,
  BTC_CYCLE_REFERENCE_AS_OF, BTC_SPOT_REFERENCE_USD, BTC_POST_HALVING_CYCLE_HIGH_USD,
} from "@/lib/bitcoin-cycle"

describe("Bitcoin Cycle Badge", () => {
  describe("getBitcoinCyclePhase", () => {
    it("should identify normal phase before the post-halving bull window", () => {
      // June 2024 is 2 months after April 2024 halving — before the 12-month bull window opens.
      const date = new Date("2024-06-19")
      expect(getBitcoinCyclePhase(date)).toBe("normal")
    })

    it("should identify post-halving-bull phase (12-24 months after halving)", () => {
      // May 2025 is 13 months after April 2024 halving.
      const date = new Date("2025-05-19")
      expect(getBitcoinCyclePhase(date)).toBe("post-halving-bull")
    })

    it("should identify normal phase after the bull window closes (24+ months, absent a bear signal)", () => {
      // May 2026 is 25 months after April 2024 halving.
      const date = new Date("2026-05-19")
      expect(getBitcoinCyclePhase(date)).toBe("normal")
    })

    it("should use current date by default", () => {
      const phase = getBitcoinCyclePhase()
      expect(["post-halving-bull", "normal", "bear"]).toContain(phase)
    })

    it("should handle boundary dates correctly", () => {
      const at12mo = getBitcoinCyclePhase(new Date("2025-04-19"))
      expect(["normal", "post-halving-bull"]).toContain(at12mo)

      const at24mo = getBitcoinCyclePhase(new Date("2026-04-19"))
      expect(["post-halving-bull", "normal"]).toContain(at24mo)
    })
  })

  describe("getBitcoinSleeveHardCap", () => {
    it("maps each phase to its constitution-defined cap", () => {
      // Per book, because v1.2 §5.3 raises Atlas's caps to 12/10/8 while SBR keeps 10/8/6
      // (unchanged since v10.6, carried through the v1.0 reset). A single shared table
      // would have applied Atlas's looser ceiling to SBR —
      // a governance failure that reads as no failure at all, since every check still passes.
      expect(getBitcoinSleeveHardCap("atlas-core", new Date("2025-05-19"))).toBe(12) // post-halving-bull
      expect(getBitcoinSleeveHardCap("atlas-core", new Date("2026-05-19"))).toBe(10) // normal
      expect(getBitcoinSleeveHardCap("silicon-brick-road", new Date("2025-05-19"))).toBe(10)
      expect(getBitcoinSleeveHardCap("silicon-brick-road", new Date("2026-05-19"))).toBe(8)
    })
  })

  describe("btcDrawdownFromCycleHighPct", () => {
    it("returns a negative percentage when the reference spot is below the reference cycle high", () => {
      expect(btcDrawdownFromCycleHighPct()).toBeLessThan(0)
    })

    it("is the plain drawdown of the spot reference from the cycle high", () => {
      const expected = (BTC_SPOT_REFERENCE_USD - BTC_POST_HALVING_CYCLE_HIGH_USD) / BTC_POST_HALVING_CYCLE_HIGH_USD * 100
      expect(btcDrawdownFromCycleHighPct()).toBeCloseTo(expected, 10)
    })
  })

  describe("the bear override is a dated reading, not a retroactive one", () => {
    // The reference spot is a price observed ON BTC_CYCLE_REFERENCE_AS_OF. It says nothing about
    // earlier dates — BTC was near its cycle high through 2025 — so a refresh that crosses the
    // −50% line must not rewrite every historical phase lookup to "bear". Before this gate, the
    // first such refresh would have failed the three date-pinned tests above for a reason that
    // had nothing to do with those dates.
    const asOf = new Date(BTC_CYCLE_REFERENCE_AS_OF)
    const dayBefore = new Date(asOf.getTime() - 86_400_000)

    it("applies on and after the reference date when the drawdown is past −50%", () => {
      if (btcDrawdownFromCycleHighPct() > -50) return // reference refreshed into a non-bear reading
      expect(getBitcoinCyclePhase(asOf)).toBe("bear")
      expect(getBitcoinCyclePhase(new Date(asOf.getTime() + 30 * 86_400_000))).toBe("bear")
      // The more conservative cap wins (Art. II): Atlas 8, SBR 6.
      expect(getBitcoinSleeveHardCap("atlas-core", asOf)).toBe(8)
      expect(getBitcoinSleeveHardCap("silicon-brick-road", asOf)).toBe(6)
    })

    it("never back-dates the signal onto a date before the reading was taken", () => {
      expect(getBitcoinCyclePhase(dayBefore)).not.toBe("bear")
    })

    it("reads the 5 December 2026 refresh as a live bear signal", () => {
      // BTC $42,643 against a $126,529 cycle high is −66%. The previous reference ($64,164,
      // −49.3%, set 24 July) had been one point shy of the trigger through a further one-third
      // fall — the IBIT line on the live book was down 44% while the app still read "normal".
      expect(BTC_CYCLE_REFERENCE_AS_OF >= "2026-12-05").toBe(true)
      expect(btcDrawdownFromCycleHighPct()).toBeLessThanOrEqual(-50)
      expect(getBitcoinCyclePhase(new Date("2026-12-05T12:00:00Z"))).toBe("bear")
    })
  })
})
