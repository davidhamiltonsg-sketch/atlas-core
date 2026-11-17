import { describe, it, expect } from "vitest"
import { countUpEased } from "@/components/animated-number"

// Part 2 animation fix: a rAF timestamp can arrive a few ms BEFORE the
// performance.now() captured when the delay timer fired (frame timestamps snap
// to frame start). The unclamped progress went slightly negative on that first
// tick, and the hero total flashed "-S$838" before climbing (caught in a
// mid-animation screenshot). The easing must stay inside [0, 1] for every
// elapsed time, including negative ones.
describe("countUpEased", () => {
  it("is 0 at and before the start", () => {
    expect(countUpEased(0, 1000)).toBe(0)
    expect(countUpEased(-5, 1000)).toBe(0)
    expect(countUpEased(-100, 1000)).toBe(0)
  })

  it("is 1 at and after the end", () => {
    expect(countUpEased(1000, 1000)).toBe(1)
    expect(countUpEased(1500, 1000)).toBe(1)
  })

  it("eases out cubic through the middle", () => {
    expect(countUpEased(500, 1000)).toBeCloseTo(0.875, 10)
    expect(countUpEased(250, 1000)).toBeCloseTo(0.578125, 10)
  })

  it("never leaves [0, 1] for any elapsed time in range", () => {
    for (let t = -200; t <= 2000; t += 7) {
      const v = countUpEased(t, 1000)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
    }
  })
})
