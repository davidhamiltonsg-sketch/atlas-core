import { describe, it, expect } from "vitest"
import { convertRetirementToSgd } from "@/lib/retirement-fx"

describe("convertRetirementToSgd", () => {
  it("converts HKD using the HKD/SGD rate", () => {
    expect(convertRetirementToSgd(1000, "HKD", 0.173, 0.9)).toBeCloseTo(173, 6)
  })

  it("converts AUD using the AUD/SGD rate", () => {
    expect(convertRetirementToSgd(1000, "AUD", 0.173, 0.9)).toBeCloseTo(900, 6)
  })

  it("passes SGD through unconverted", () => {
    expect(convertRetirementToSgd(1000, "SGD", 0.173, 0.9)).toBe(1000)
  })

  it("passes an unhandled currency through unconverted rather than guessing", () => {
    expect(convertRetirementToSgd(1000, "EUR", 0.173, 0.9)).toBe(1000)
  })

  it("is case-insensitive on the currency code", () => {
    expect(convertRetirementToSgd(1000, "hkd", 0.173, 0.9)).toBeCloseTo(173, 6)
  })
})
