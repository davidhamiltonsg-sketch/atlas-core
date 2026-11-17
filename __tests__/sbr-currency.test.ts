/**
 * Regression tests for the 16 Nov 2026 DBMFE currency incident.
 *
 * What happened: DBMFE is quoted in EUR (€132.76) and SBR cash is SGD. The
 * snapshot stored €132.76 as if it were S$132.76, so DBMFE read 11.2% vs its
 * 14.25% target (value S$1,469, 11.0633 units) and the month's plan said "buy
 * 106 units at ~$133" from S$14,166 (S$13,666 set-aside + S$500). Converted at
 * EUR/SGD 1.4194 the real price is ~S$188.44, DBMFE is ~15.1% — overweight,
 * hold — and S$500 buys 2 whole units (2.65 fractional).
 *
 * These tests pin the corrected arithmetic and the mixing guard, using the
 * exact figures from that night.
 */
import { describe, it, expect } from "vitest"
import {
  sbrFundCurrency,
  toSgdPrice,
  wholeUnits,
  fractionalUnits,
  priceDisagreementPct,
  planPriceIsTrustworthy,
  planSnapshotAgeDays,
  resolveLatestPrice,
  PLAN_STALE_SNAPSHOT_DAYS,
  PRICE_DISAGREEMENT_LIMIT,
} from "@/lib/sbr-currency"
import { valueConsistentPrice } from "@/lib/unit-price"
import { SBR_SPEC } from "@/lib/portfolio-spec"

const EUR_SGD = 1.4194 // live rate, 16 Nov 2026
const USD_SGD = 1.35

describe("DBMFE currency (16 Nov 2026 regression)", () => {
  it("DBMFE is EUR in the spec, and every SBR fund declares a currency", () => {
    expect(sbrFundCurrency("DBMFE")).toBe("EUR")
    expect(sbrFundCurrency("VWRA")).toBe("USD")
    expect(sbrFundCurrency("A35")).toBe("SGD")
    for (const f of SBR_SPEC.funds) expect(f.currency).toBeDefined()
  })

  it("€132.76 at EUR/SGD 1.4194 converts to ~S$188.44, not S$132.76", () => {
    const p = toSgdPrice(132.76, "EUR", { usdSgdRate: USD_SGD, eurSgdRate: EUR_SGD })
    expect(p.priceSgd).toBeCloseTo(188.44, 1)
    expect(p.nativePrice).toBe(132.76)
    expect(p.currency).toBe("EUR")
    expect(p.fxRate).toBeCloseTo(EUR_SGD, 4)
    expect(p.unconverted).toBe(false)
  })

  it("DBMFE at the converted price is overweight vs its 14.25% target", () => {
    const units = 11.0633
    const valueSgd = units * toSgdPrice(132.76, "EUR", { usdSgdRate: USD_SGD, eurSgdRate: EUR_SGD }).priceSgd
    const totalValue = 13825 // live total that night
    expect(valueSgd).toBeCloseTo(2084.8, 0)
    expect((valueSgd / totalValue) * 100).toBeGreaterThan(14.25)
  })

  it("S$500 buys 2 whole units (2.65 fractional) at the converted price", () => {
    const priceSgd = toSgdPrice(132.76, "EUR", { usdSgdRate: USD_SGD, eurSgdRate: EUR_SGD }).priceSgd
    expect(wholeUnits(500, priceSgd)).toBe(2)
    expect(fractionalUnits(500, priceSgd)).toBeCloseTo(2.65, 2)
  })

  it("the unconverted price would have bought 106 units — the wrong answer", () => {
    // S$14,166 (set-aside + month) at the misread S$132.76 price.
    expect(wholeUnits(14166, 132.76)).toBe(106)
    // Same cash at the converted price: 75, not 106.
    const priceSgd = toSgdPrice(132.76, "EUR", { usdSgdRate: USD_SGD, eurSgdRate: EUR_SGD }).priceSgd
    expect(wholeUnits(14166, priceSgd)).toBe(75)
  })

  it("a EUR price with no EUR rate is flagged unconverted, never passed as SGD", () => {
    const p = toSgdPrice(132.76, "EUR", { usdSgdRate: USD_SGD, eurSgdRate: null })
    expect(p.unconverted).toBe(true)
    expect(p.fxRate).toBeNull()
    expect(p.priceSgd).toBe(132.76) // unchanged — callers must check unconverted
  })
})

describe("price disagreement / mixing guard", () => {
  it("snapshot S$132.82 vs live S$188.44 disagrees by ~42% — over the limit", () => {
    const d = priceDisagreementPct(132.82, 188.44)
    expect(d).not.toBeNull()
    expect(d!).toBeGreaterThan(PRICE_DISAGREEMENT_LIMIT)
  })

  it("a fresh snapshot with agreeing prices is trustworthy", () => {
    expect(planPriceIsTrustworthy({ snapshotAgeDays: 0, marketStale: false, disagreementPct: 0.01 }).ok).toBe(true)
  })

  it("a snapshot 7 days old blocks the share count", () => {
    const t = planPriceIsTrustworthy({ snapshotAgeDays: PLAN_STALE_SNAPSHOT_DAYS, marketStale: false, disagreementPct: 0 })
    expect(t.ok).toBe(false)
    expect(t.reason).toMatch(/days old/)
  })

  it("a >20% live-vs-snapshot disagreement blocks the share count", () => {
    const t = planPriceIsTrustworthy({ snapshotAgeDays: 0, marketStale: false, disagreementPct: 0.42 })
    expect(t.ok).toBe(false)
    expect(t.reason).toMatch(/disagrees/)
  })

  it("a stale live feed alone does not block — the plan is snapshot-only, labelled", () => {
    const t = planPriceIsTrustworthy({ snapshotAgeDays: 0, marketStale: true, disagreementPct: 0 })
    expect(t.ok).toBe(true)
    expect(t.staleNote).toMatch(/snapshot prices only/)
  })
})

describe("valueConsistentPrice, EUR-aware", () => {
  it("a EUR price that only reproduces the value as SGD is rejected", () => {
    // 11.0633 units × €132.76 = S$1,469 only if the euro price is read as SGD.
    // Converted it is ~S$2,085, so the stored price must become value/units.
    const stored = valueConsistentPrice(11.0633, 132.76, 1469, USD_SGD, { currency: "EUR", eurSgdRate: EUR_SGD })
    expect(stored).toBeCloseTo(1469 / 11.0633, 2)
  })

  it("a EUR price that reproduces the converted value is accepted", () => {
    const stored = valueConsistentPrice(11.0633, 132.76, 2085, USD_SGD, { currency: "EUR", eurSgdRate: EUR_SGD })
    expect(stored).toBe(132.76)
  })

  it("without a currency the old behaviour is unchanged", () => {
    expect(valueConsistentPrice(10, 100, 1000, USD_SGD)).toBe(100)
    expect(valueConsistentPrice(10, 100, 5000, USD_SGD)).toBeCloseTo(500, 5)
  })
})

describe("planSnapshotAgeDays — the guard judges the buy ticker, not the freshest holding", () => {
  const NOW = new Date("2026-11-17T12:00:00+08:00").getTime()
  const daysAgo = (n: number) => new Date(NOW - n * 86_400_000)
  it("uses the buy ticker's own snapshot date", () => {
    const rows = [
      { ticker: "VWRA", date: daysAgo(1) },
      { ticker: "DBMFE", date: daysAgo(30) },
    ]
    expect(planSnapshotAgeDays(rows, "DBMFE", NOW)).toBe(30)
    expect(planSnapshotAgeDays(rows, "VWRA", NOW)).toBe(1)
  })
  it("returns 999 when the buy ticker has no snapshot date", () => {
    expect(planSnapshotAgeDays([{ ticker: "VWRA", date: daysAgo(1) }], "DBMFE", NOW)).toBe(999)
    expect(planSnapshotAgeDays([{ ticker: "DBMFE", date: null }], "DBMFE", NOW)).toBe(999)
  })
})

describe("resolveLatestPrice — provenance travels with the price", () => {
  it("labels a snapshot price with the fund's native currency, never SGD by default", () => {
    const r = resolveLatestPrice(undefined, 132.76, "DBMFE")
    expect(r.latestPrice).toBe(132.76)
    expect(r.latestPriceCurrency).toBe("EUR")
    expect(r.latestPriceSource).toBe("snapshot")
    expect(r.latestPriceFxRate).toBeNull()
  })
  it("labels a live quote with the live currency and rate", () => {
    const r = resolveLatestPrice({ price: 188.44, currency: "EUR", fxRate: 1.4194 }, 132.76, "DBMFE")
    expect(r.latestPrice).toBe(188.44)
    expect(r.latestPriceCurrency).toBe("EUR")
    expect(r.latestPriceSource).toBe("live")
    expect(r.latestPriceFxRate).toBe(1.4194)
  })
  it("returns a null currency for an unknown ticker rather than guessing SGD", () => {
    expect(resolveLatestPrice(undefined, 10, "NOPE").latestPriceCurrency).toBeNull()
  })
})
