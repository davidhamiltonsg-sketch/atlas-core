import { describe, it, expect } from "vitest"
import {
  resolveContributionSeries,
  hasTransferInSales,
  type ContributionRecordLike,
} from "@/lib/contribution-ledger"
import { sgtYear } from "@/lib/sgt-date"

// SGT-midnight dates, so the SGT calendar buckets in the tests match the app's.
const d = (s: string) => new Date(`${s}T00:00:00+08:00`)

// The 14 pure-cash IBKR deposits from the Since Inception report
// (scripts/backfill-inception-report-2026-09-11.ts) — the ground truth the
// resolved ledger must reproduce.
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
const cashRecords = (notes = "[csv-backfill:deposit:]"): ContributionRecordLike[] =>
  CASH_DEPOSITS.map(([date, amount]) => ({ amount, date: d(date), note: notes }))

describe("resolveContributionSeries", () => {
  it("reproduces the IBKR Since Inception totals from the cash deposits: S$74,700 all-time, S$57,700 in 2026", () => {
    const resolved = resolveContributionSeries(cashRecords())
    expect(resolved.basis).toBe("cash")
    expect(resolved.series.reduce((s, r) => s + r.amount, 0)).toBe(74700)
    expect(
      resolved.series.filter((r) => sgtYear(r.date) === 2026).reduce((s, r) => s + r.amount, 0),
    ).toBe(57700)
    expect(resolved.duplicatesRemoved).toBe(0)
  })

  it("prefers cash over trade-proxy records: the live S$595,042 mix resolves to S$74,700", () => {
    // Shape of the live Atlas table: the 14 cash deposits plus trade-proxy
    // records whose signed net is S$520,342 — the blind sum is the S$595,042
    // the ledger tiles showed on 18 Nov 2026 against a S$148,068 book.
    const proxy: ContributionRecordLike[] = [
      { amount: 400000, date: d("2026-09-15"), note: "[trade:abc] BUY 100 VWRA @ $100" },
      { amount: 120342, date: d("2026-09-16"), note: "[trade:def] BUY 50 VFEA @ $50" },
    ]
    const mixed = [...cashRecords(), ...proxy]
    expect(mixed.reduce((s, r) => s + r.amount, 0)).toBe(595042) // the old blind sum
    const resolved = resolveContributionSeries(mixed)
    expect(resolved.basis).toBe("cash")
    expect(resolved.series.reduce((s, r) => s + r.amount, 0)).toBe(74700)
    expect(resolved.excludedProxyTotal).toBe(520342)
  })

  it("counts the same deposit recorded once per source (backfill + Flex) only once", () => {
    const doubled = [
      ...cashRecords("[csv-backfill:deposit:]"),
      // The same 14 deposits arriving again from the Flex cash import.
      ...cashRecords("[ibkr-cash:ext-1]"),
    ]
    const resolved = resolveContributionSeries(doubled)
    expect(resolved.basis).toBe("cash")
    expect(resolved.series.reduce((s, r) => s + r.amount, 0)).toBe(74700)
    expect(resolved.duplicatesRemoved).toBe(14)
  })

  it("falls back to net trade-proxy records when no cash exists (never gross BUY alone)", () => {
    const proxyOnly: ContributionRecordLike[] = [
      { amount: 50000, date: d("2025-01-10"), note: "[trade:1] BUY 100 VWRA @ $100" },
      { amount: -20000, date: d("2025-06-10"), note: "[trade:2] SELL 40 VWO @ $50" },
      { amount: 30000, date: d("2025-09-10"), note: "[trade:3] BUY 60 VFEA @ $50" },
    ]
    const resolved = resolveContributionSeries(proxyOnly)
    expect(resolved.basis).toBe("trade-proxy")
    // Net 60,000 — the rebalance's sale offsets the buys; gross BUY (80,000) would double-count it.
    expect(resolved.series.reduce((s, r) => s + r.amount, 0)).toBe(60000)
    expect(resolved.excludedProxyTotal).toBe(0)
  })

  it("returns an empty series with basis 'none' when there are no records", () => {
    const resolved = resolveContributionSeries([])
    expect(resolved.basis).toBe("none")
    expect(resolved.series).toEqual([])
  })

  it("treats unmarked and manual records as cash", () => {
    const resolved = resolveContributionSeries([
      { amount: 1000, date: d("2025-01-01"), note: "[manual] deposit" },
      { amount: 500, date: d("2025-02-01"), note: null },
      { amount: 999, date: d("2025-03-01"), note: "[trade:9] BUY 1 VWRA @ $99" },
    ])
    expect(resolved.basis).toBe("cash")
    expect(resolved.series.reduce((s, r) => s + r.amount, 0)).toBe(1500)
    expect(resolved.excludedProxyTotal).toBe(999)
  })
})

describe("hasTransferInSales", () => {
  it("fires when a ticker's sells exceed its buys (units arrived by transfer)", () => {
    // The Atlas ACAT case: 8 securities transferred in and later sold, with
    // no BUY trades for them in the log at all.
    expect(
      hasTransferInSales([
        { ticker: "VWRA", type: "BUY", units: 100 },
        { ticker: "VWRA", type: "SELL", units: 20 },
        { ticker: "IVV", type: "SELL", units: 50 },
      ]),
    ).toBe(true)
  })

  it("does not fire for a fully bought-then-sold book", () => {
    expect(
      hasTransferInSales([
        { ticker: "VWRA", type: "BUY", units: 100 },
        { ticker: "VWRA", type: "SELL", units: 100 },
        { ticker: "VFEA", type: "BUY", units: 50 },
      ]),
    ).toBe(false)
  })

  it("does not fire with no trades at all", () => {
    expect(hasTransferInSales([])).toBe(false)
  })
})
