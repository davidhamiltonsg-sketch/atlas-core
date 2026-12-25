import { it, expect } from "vitest"
import { holdingsAt, markBook, performance, parseQuote, type Paper, type Mark } from "@/lib/paper-book"
import { sleeves } from "@/lib/atlas-shadow"
const day = "2026-12-24"
const empty: Paper = { day, opening: 10000, sourceDate: day, fxIndicative: false, marks: [] }
const prices = Object.fromEntries(sleeves.map((s) => [s, { day, price: 100 }]))
const initial: Mark = { day, actual: 10000, actualDate: day, quotes: prices, flows: 500, fxIndicative: false }
const start = markBook(empty, initial)
it("locks the five fractional holdings and does not rebalance them on live deposits", () => {
  const moved = markBook(start, {
    ...initial,
    day: "2026-12-25",
    actual: 13100,
    flows: 3500,
    quotes: { VWRA: { price: 110, day } },
  })
  const rows = holdingsAt(moved, moved.marks.at(-1))
  expect(rows.map((r) => r.units)).toEqual([45, 20, 20, 10, 5])
  expect(rows.map((r) => r.value)).toEqual([4950, 2000, 2000, 1000, 500])
  expect(performance(moved)[1].actualGain).toBe(100)
  expect(performance(moved)[1].pct).toBeCloseTo(4.5)
  expect(start.marks).toHaveLength(1)
})
it("requires a complete opening and preserves partial prices", () => {
  const partial = markBook(empty, { ...initial, quotes: { AVGS: { day, price: 50 } } })
  expect(partial.marks).toHaveLength(0)
  expect(holdingsAt(partial)[0].units).toBeNull()
  const completed = markBook(partial, { ...initial, quotes: { ...prices, AVGS: undefined } })
  expect(holdingsAt(completed)[2].units).toBe(40)
})
it("never overwrites inception, keeps one daily close and can value without a live book", () => {
  const changed = markBook(start, { ...initial, actual: null, quotes: { IBIT: { price: 120, day } } })
  const updated = markBook(changed, { ...initial, actual: null, quotes: { IBIT: { price: 130, day } } })
  expect(updated.marks).toHaveLength(2)
  expect(updated.marks[0].quotes.IBIT?.price).toBe(100)
  expect(performance(updated)[1].value).toBe(10150)
  expect(performance(updated)[1].actualGain).toBeNull()
})
it("rejects the US DBMF line, non-USD prices and stale quotes", () => {
  const now = Date.parse(day)
  const meta = { currency: "USD", symbol: "DBMF.L", regularMarketPrice: 30, regularMarketTime: now / 1000 }
  expect(parseQuote("DBMF.L", meta, now)?.price).toBe(30)
  expect(parseQuote("DBMF.L", { ...meta, symbol: "DBMF" }, now)).toBeUndefined()
  expect(parseQuote("DBMF.L", { ...meta, currency: "GBp" }, now)).toBeUndefined()
  expect(parseQuote("DBMF.L", meta, now + 86400000 * 6)).toBeUndefined()
})
