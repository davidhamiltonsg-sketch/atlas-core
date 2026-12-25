import { describe, it, expect } from "vitest"
import { simulate } from "@/lib/atlas-shadow"

const book = [{ ticker: "VWRA", value: 900, currency: "USD" }]
describe("screenshot shadow", () => {
  it("reserves existing cash and fees, reranks units and respects pauses", () => {
    const p = simulate(book, 100, 1000, 213, 5, { JPGL: 50, AVGS: 50 })
    expect(p.nav).toBe(120800)
    expect(p.rows.map((r) => r.units)).toEqual([0, 2, 2, 0, 0])
    expect(p.left).toBe(800)
    expect(p.rows[0].status).toBe("Review")
  })
  it("aggregates bitcoin and forbids buying past 6.5%", () => {
    const p = simulate([...book, { ticker: "GBTC", value: 50, currency: "USD" }], 50, 1000, 100, 0, {
      IBIT: 22,
    })
    expect(p.rows[4].value).toBe(5000)
    expect(p.left).toBe(10000)
  })
  it("keeps legacy lines and residuals without selling", () => {
    const p = simulate([{ ...book[0], ticker: "VFEA" }], 0, 900, 100, 0, {})
    expect(p.values.get("VFEA")).toBe(90000)
    expect(p.left).toBe(10000)
  })
  it("rejects incomplete or duplicated positions, negative cash and currency uncertainty", () => {
    expect(() => simulate(book, 0, 1000, 0, 0, {})).toThrow()
    expect(() => simulate([...book, ...book], 0, 1800, 0, 0, {})).toThrow()
    expect(() => simulate(book, -1, 899, 0, 0, {})).toThrow()
    expect(() => simulate([{ ...book[0], currency: "SGD" }], 0, 900, 0, 0, {})).toThrow()
  })
})
