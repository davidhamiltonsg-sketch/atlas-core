/**
 * Regression test for decidePortfolio's legacy (transition) branch (lib/portfolio-engine-v2.ts).
 *
 * The branch sorted ALL constitution funds by (actual − target) to pick the
 * contribution destination — unfiltered, so a contributionsClosed fund (SBR's A35,
 * target 3.58%) at 0% was the furthest underweight and won the monthly contribution.
 * The file's own comment and scripts/check-portfolio-v2.ts pin "SBR never routes to
 * contributionsClosed A35/IBKR" — but those checks exercise the normal path, not this
 * branch. The destination must come from the routable set only.
 */
import { describe, it, expect } from "vitest"
import { decidePortfolio, type GovernedPosition } from "@/lib/portfolio-engine-v2"
import { SILICON_BRICK_ROAD as SBR } from "@/lib/constitutions"

function pos(ticker: string, actualPct: number): GovernedPosition {
  return { ticker, name: ticker, color: "#000", value: actualPct * 100, actualPct }
}

describe("decidePortfolio — legacy branch never routes to a contributionsClosed fund", () => {
  it("sends the monthly contribution to the furthest-underweight OPEN fund, not A35 at 0%", () => {
    // A held VT row (legacy) triggers the transition branch. A35 at 0% is the furthest
    // underweight fund in the whole book (−3.58) — but it is contributionsClosed, so
    // the money must go to DBMFE (−0.25), the furthest underweight fund still open.
    const positions = [
      pos("VT", 4),
      pos("VWRA", 62),
      pos("EQAC", 10),
      pos("SMH", 5),
      pos("BTC", 5),
      pos("DBMFE", 14),
      pos("A35", 0),
      pos("IBKR", 0),
    ]
    const d = decidePortfolio(SBR, positions)
    expect(d.state).toBe("transition")
    expect(d.legacyTickers).toContain("VT")
    const byTicker = new Map(d.contribution.allocations.map((a) => [a.ticker, a]))
    expect(byTicker.get("A35")!.amount).toBe(0)
    expect(byTicker.get("IBKR")!.amount).toBe(0)
    expect(byTicker.get("DBMFE")!.amount).toBeGreaterThan(0)
    expect(d.contribution.headline).toContain("DBMFE")
    expect(d.contribution.allocations.reduce((s, a) => s + a.amount, 0)).toBe(SBR.monthlyContribution)
  })
})
