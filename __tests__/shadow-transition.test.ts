import { expect, it } from "vitest"
import { shadowTransition } from "@/lib/shadow-transition"

const today = "2026-12-25"
const positions = [
  { ticker: "VWRA", value: 660, date: today },
  { ticker: "IBIT", value: 80, date: today },
  { ticker: "SMHLN", value: 80, date: today },
  { ticker: "VFEA", value: 140, date: today },
  { ticker: "MMLP", value: 40, date: today },
]
const book = { today, fx: 1.35, cash: 0, positions }

it("funds the proposed five holdings using exits and only the excess of retained positions", () => {
  const snapshot = structuredClone(book)
  const plan = shadowTransition(book, 0, true)
  if (!plan.rows) throw Error(plan.error)
  expect(plan.sales).toBe(50000)
  expect(plan.exits.map((x) => x.ticker)).toEqual(["SMHLN", "VFEA", "MMLP"])
  expect(plan.rows.map((r) => r.value)).toEqual([45000, 20000, 20000, 10000, 5000])
  expect(plan.rows.map((r) => r.change)).toEqual([-21000, 20000, 20000, 10000, -3000])
  expect(book).toEqual(snapshot)
})

it("can preserve retained units while funding deficits proportionally", () => {
  const plan = shadowTransition(book, 0, false)
  if (!plan.rows) throw Error(plan.error)
  expect(plan.sales).toBe(26000)
  expect(plan.rows.map((r) => r.value)).toEqual([66000, 10400, 10400, 5200, 8000])
  expect(plan.rows[0].review).toBe(true)
})

it("counts opening cash once, pays costs and balances fractional cents", () => {
  for (const trim of [true, false]) {
    const plan = shadowTransition({ ...book, cash: 51.23 }, 3.12, trim)
    if (!plan.rows) throw Error(plan.error)
    expect(plan.rows.reduce((s, r) => s + r.value, 0)).toBe(104811)
    expect(plan.purchases).toBe(plan.sales + 5123 - 312)
    expect(plan.rows.reduce((s, r) => s + Math.max(0, r.change), 0)).toBe(plan.purchases)
  }
})

it("does not assume negative cash, missing prices or impossible costs can fund a purchase", () => {
  expect(shadowTransition({ ...book, cash: -1 }, 0, true).error).toBeTruthy()
  expect(
    shadowTransition({ ...book, positions: [{ ...positions[0], value: 0 }] }, 0, true).error,
  ).toBeTruthy()
  expect(shadowTransition(book, 300, false).error).toBeTruthy()
})

it("preserves actual vehicle names in the sale ledger", () => {
  const plan = shadowTransition(
    { ...book, positions: [{ ticker: "GBTC", value: 100, date: today }] },
    0,
    true,
  )
  expect(plan.exits).toEqual([{ ticker: "GBTC", value: 10000 }])
  expect(plan.rows?.[4].change).toBe(500)
})

it("does not count a US DBMF position as the London UCITS fund", () => {
  const plan = shadowTransition(
    { ...book, positions: [{ ticker: "DBMF", value: 100, date: today, exchange: "NYSE Arca" }] },
    0,
    true,
  )
  expect(plan.exits?.[0].value).toBe(10000)
  expect(plan.rows?.[3].change).toBe(1000)
})
