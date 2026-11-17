import { describe, it, expect } from "vitest"
import { judgeAtlasSleeves } from "@/lib/atlas-sleeves"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import { instrumentIdentity } from "@/lib/instrument-identity"
import type { SgtDate } from "@/lib/sgt-date"

const on = (y: number, m: number, d: number): SgtDate => ({ y, m: m - 1, d })

/** The live book as the broker reports it — not one row is named after its sleeve. */
const LIVE = [
  { ticker: "VWRA", actualPct: 72.3 },
  { ticker: "VWO", actualPct: 12.3 },
  { ticker: "SMH.US", actualPct: 8.6 },
  { ticker: "BTC", actualPct: 4.4 },
  { ticker: "IBIT", actualPct: 2.4 },
]

const SLEEVES = ATLAS_SPEC.funds.map((f) => f.ticker)

describe("every governed sleeve is judged, however its rows are named", () => {
  it("judges all five sleeves on a book where no row is named after a sleeve", () => {
    // THE REGRESSION THIS FILE EXISTS FOR. The code this replaced asked
    // `h.ticker === sleeveKey ? HARD_THRESHOLDS[h.ticker] : undefined`, so a sleeve's hard band
    // was reachable only through a row that happened to be NAMED after the sleeve. Drop every
    // such row — which is what the real book looks like — and the band silently vanished.
    const rows = LIVE.filter((r) => !SLEEVES.includes(r.ticker))
    // Only the stand-ins survive: VWRA and IBIT are sleeves that happen to be their own
    // instrument, which is the accident that kept the old test passing.
    expect(rows.map((r) => r.ticker)).toEqual(["VWO", "SMH.US", "BTC"])
    const verdicts = judgeAtlasSleeves(rows, on(2026, 9, 1))
    expect([...verdicts.keys()].sort()).toEqual([...SLEEVES].sort())
    for (const sleeve of SLEEVES) {
      expect(verdicts.get(sleeve)!.hardCapPct, `${sleeve} has no live hard cap`).not.toBeNull()
    }
  })

  it("judges a sleeve nobody holds at all", () => {
    // Iterating the spec rather than the rows is what makes this work. MMLP at 0% is a real
    // state the constitution has an opinion about; a row-driven loop cannot see it.
    const v = judgeAtlasSleeves(LIVE, on(2026, 9, 1)).get("MMLP")!
    expect(v.actualPct).toBe(0)
    expect(v.targetPct).toBe(4)
    // An unheld sleeve is not "under its floor" — it is unfunded. Flagging it would put a
    // permanent hard breach on the dashboard for a position that does not exist.
    expect(v.underFloor).toBe(false)
    expect(v.isHard).toBe(false)
    expect(v.isSoft).toBe(false)
  })

  it("flags a sleeve at 0% against a positive floor as a breach", () => {
    // The other half of the zero-floor rule: a 0% floor is met at 0% (MMLP above), but a
    // positive floor is breached at 0% — the same rule evaluateFundLimits applies on the
    // compliance page, so the two surfaces can never disagree about an unheld sleeve again.
    const v = judgeAtlasSleeves([{ ticker: "VWRA", actualPct: 100 }], on(2026, 9, 1)).get("IBIT")!
    expect(v.actualPct).toBe(0)
    expect(v.hardFloorPct).toBe(3)
    expect(v.underFloor).toBe(true)
    expect(v.isHard).toBe(true)
  })

  it("judges the semiconductor sleeve through a ticker instrumentIdentity can never emit", () => {
    // SMHLN is a sleeve identifier, not an instrument. The Irish UCITS line resolves to "SMH"
    // by ISIN and by LSE listing; neither path can produce the string "SMHLN".
    expect(instrumentIdentity({ symbol: "SMH", isin: "IE00BMC38736" }).ticker).toBe("SMH")
    expect(instrumentIdentity({ symbol: "SMH", exchange: "LSEETF" }).ticker).toBe("SMH")
    const v = judgeAtlasSleeves(LIVE, on(2026, 9, 1)).get("SMHLN")!
    expect(v.actualPct).toBeCloseTo(8.6, 10)
    expect(v.hardFloorPct).toBe(5)
  })
})

describe("verdicts measure the sleeve's combined weight", () => {
  const verdicts = judgeAtlasSleeves(LIVE, on(2026, 9, 1))

  it("adds the Grayscale trust to IBIT rather than judging each line alone", () => {
    // 4.4 + 2.4. Judging the IBIT row alone reads 2.4% against a 3% floor — a phantom hard
    // breach on a sleeve that is in fact slightly UNDER target but comfortably inside its band.
    expect(verdicts.get("IBIT")!.actualPct).toBeCloseTo(6.8, 10)
  })

  it("adds the NASDAQ stand-in to the semiconductor sleeve", () => {
    expect(verdicts.get("SMHLN")!.actualPct).toBeCloseTo(8.6, 10)
  })

  it("reports the CONSTITUTIONAL target, never a redistributed one", () => {
    // applyEconomicSleeves moves targets between rows so drift reads zero on a stand-in. A
    // verdict that inherited those numbers would judge the sleeve against itself and could
    // never report a breach.
    for (const f of ATLAS_SPEC.funds) {
      expect(verdicts.get(f.ticker)!.targetPct, f.ticker).toBe(f.target)
    }
  })

  it("finds no hard breach on the real book", () => {
    // Matches the account as verified against IBKR. If this ever fails, either the book moved
    // or a threshold changed — both worth stopping for.
    expect([...verdicts.values()].filter((v) => v.isHard).map((v) => v.sleeve)).toEqual([])
  })

  it("flags VWRA as soft — above its band, inside its cap", () => {
    const v = verdicts.get("VWRA")!
    expect(v.actualPct).toBeCloseTo(72.3, 10)
    expect(v.isSoft).toBe(true)
    expect(v.overCap).toBe(false)
    expect(v.actualPct).toBeGreaterThan(v.soft.high)
    expect(v.hardCapPct).not.toBeNull()
    expect(v.actualPct).toBeLessThan(v.hardCapPct!)
  })
})

describe("hard bounds are inclusive", () => {
  it("treats sitting exactly ON the cap as a breach", () => {
    // Matches evaluateGovernance and evaluateFundLimits. A sleeve resting precisely on its
    // ceiling has not stayed under it.
    const cap = judgeAtlasSleeves([], on(2026, 9, 1)).get("VWRA")!.hardCapPct!
    const v = judgeAtlasSleeves([{ ticker: "VWRA", actualPct: cap }], on(2026, 9, 1)).get("VWRA")!
    expect(v.overCap).toBe(true)
    expect(v.isHard).toBe(true)
  })

  it("treats sitting exactly ON the floor as a breach, for a sleeve that is held", () => {
    const v = judgeAtlasSleeves([{ ticker: "SMH.US", actualPct: 5 }], on(2026, 9, 1)).get("SMHLN")!
    expect(v.hardFloorPct).toBe(5)
    expect(v.underFloor).toBe(true)
    expect(v.isHard).toBe(true)
  })
})

describe("§5.6 provisional and contribution eligibility", () => {
  it("marks a sleeve provisional when it is held through a stand-in", () => {
    const verdicts = judgeAtlasSleeves(LIVE, on(2026, 9, 1))
    expect(verdicts.get("SMHLN")!.provisional).toBe(true)
    expect(verdicts.get("VFEA")!.provisional).toBe(true)
    expect(verdicts.get("IBIT")!.provisional).toBe(true)
    // VWRA is held in the mandated vehicle; MMLP is not held at all. Neither verdict is
    // reached through a mapping, so neither may carry the disclosure.
    expect(verdicts.get("VWRA")!.provisional).toBe(false)
    expect(verdicts.get("MMLP")!.provisional).toBe(false)
  })

  it("does not mark a sleeve provisional for a stand-in row holding nothing", () => {
    // A fully closed run-off line stays in the ledger at zero. The divergence it once
    // represented is over; leaving the disclosure on would misreport a resolved migration.
    const v = judgeAtlasSleeves([
      { ticker: "SMH", actualPct: 8 },
      { ticker: "SMH.US", actualPct: 0 },
    ], on(2026, 9, 1)).get("SMHLN")!
    expect(v.actualPct).toBe(8)
    expect(v.provisional).toBe(false)
  })

  it("makes every sleeve contribution-eligible now that §5.6 is resolved (v1.3)", () => {
    const verdicts = judgeAtlasSleeves(LIVE, on(2026, 9, 1))
    const eligible = [...verdicts.values()].filter((v) => v.contributionEligible).map((v) => v.sleeve)
    expect(eligible.sort()).toEqual(["IBIT", "MMLP", "SMHLN", "VFEA", "VWRA"])
  })

  it("stays eligible past the old §5.6 deadline — a resolved decision does not lapse", () => {
    // v1.2's Red defect would have paused ALL contributions from 2 Dec 2026 with no decision
    // logged. v1.3 logged one (Path A, migrate) on 2026-09-12, so divergenceState() returns
    // "resolved" on every date, including this one, and eligibility never narrows again.
    const verdicts = judgeAtlasSleeves(LIVE, on(2026, 12, 2))
    const eligible = [...verdicts.values()].filter((v) => v.contributionEligible).map((v) => v.sleeve)
    expect(eligible.sort()).toEqual(["IBIT", "MMLP", "SMHLN", "VFEA", "VWRA"])
    // The bands themselves are unaffected either way — eligibility is a routing question, not
    // a statement about what the constitution says about the weights already held.
    expect(verdicts.get("VWRA")!.isSoft).toBe(true)
  })
})
