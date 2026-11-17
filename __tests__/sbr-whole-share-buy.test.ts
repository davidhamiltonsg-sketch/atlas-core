/**
 * Regression tests for computeWholeShareBuy's commission handling (lib/sbr-engine.ts).
 *
 * The old code deducted the whole commission from the FIRST allocation with amount > 0
 * and then zeroed the remaining commission unconditionally — so when the first
 * allocation was smaller than the commission, the shortfall vanished: the first
 * allocation's cash was absorbed, the rest of the commission was never charged, and
 * deployed + carried came up short of the cash that went in. The invariant is
 * deployed + carried + commission-actually-charged === cash in.
 */
import { describe, it, expect } from "vitest"
import { computeWholeShareBuy } from "@/lib/sbr-engine"
import type { DcaPlan } from "@/lib/next-best-move"

function plan(amounts: Record<string, number>): DcaPlan {
  return {
    allocations: Object.entries(amounts).map(([ticker, amount]) => ({
      ticker,
      name: ticker,
      color: "#000",
      amount,
      standardAmount: amount,
      tag: amount > 0 ? ("boosted" as const) : ("zeroed" as const),
      reason: "",
    })),
    headline: "",
    marketOverlayActive: false,
    overlayNote: null,
  }
}

const PRICES = { VWRA: 10, EQAC: 10 }

describe("computeWholeShareBuy commission", () => {
  it("carries an unpaid commission shortfall to the next allocation instead of dropping it", () => {
    // $105 in, $10 commission. VWRA's $5 covers only half the commission; the other $5
    // must come out of EQAC's $100 — not vanish.
    const r = computeWholeShareBuy(plan({ VWRA: 5, EQAC: 100 }), PRICES, {}, 10)
    const vwra = r.instructions.find((i) => i.ticker === "VWRA")!
    const eqac = r.instructions.find((i) => i.ticker === "EQAC")!
    expect(vwra.sharesToBuy).toBe(0)
    expect(vwra.carryForward).toBe(0)
    expect(eqac.sharesToBuy).toBe(9)
    expect(eqac.costSgd).toBe(90)
    expect(eqac.carryForward).toBe(5)
    expect(r.totalDeployed).toBe(90)
    expect(r.totalCarried).toBe(5)
    // Invariant: deployed + carried + commission charged === cash in.
    expect(r.totalDeployed + r.totalCarried + 10).toBe(105)
  })

  it("charges the full commission when the first allocation covers it", () => {
    const r = computeWholeShareBuy(plan({ VWRA: 100 }), PRICES, {}, 10)
    const vwra = r.instructions.find((i) => i.ticker === "VWRA")!
    expect(vwra.sharesToBuy).toBe(9)
    expect(vwra.costSgd).toBe(90)
    expect(vwra.carryForward).toBe(0)
    expect(r.totalDeployed).toBe(90)
    expect(r.totalDeployed + r.totalCarried + 10).toBe(100)
  })

  it("never charges more commission than the cash available", () => {
    const r = computeWholeShareBuy(plan({ VWRA: 100 }), PRICES, {}, 200)
    const vwra = r.instructions.find((i) => i.ticker === "VWRA")!
    expect(vwra.sharesToBuy).toBe(0)
    expect(vwra.carryForward).toBe(0)
    expect(r.totalDeployed).toBe(0)
    expect(r.totalCarried).toBe(0)
  })

  it("accrual balances count toward the cash the commission is drawn from", () => {
    // $0 new cash for VWRA but a $20 accrual; $10 commission leaves $10 → 1 share.
    const r = computeWholeShareBuy(plan({ VWRA: 0, EQAC: 0 }), PRICES, { VWRA: 20 }, 10)
    const vwra = r.instructions.find((i) => i.ticker === "VWRA")!
    expect(vwra.sharesToBuy).toBe(1)
    expect(vwra.costSgd).toBe(10)
    expect(vwra.carryForward).toBe(0)
    expect(r.totalDeployed + r.totalCarried + 10).toBe(20)
  })
})
