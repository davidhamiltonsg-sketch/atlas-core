import { describe, it, expect } from "vitest"
import { getBitcoinCyclePhase, getBitcoinSleeveHardCap, btcDrawdownFromCycleHighPct } from "@/lib/bitcoin-cycle"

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
  })
})
