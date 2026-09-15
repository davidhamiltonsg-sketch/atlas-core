import { ATLAS_CORE, SILICON_BRICK_ROAD } from "../lib/constitutions"
import { decidePortfolio, type GovernedPosition } from "../lib/portfolio-engine-v2"
import { planWholeSharePurchases } from "../lib/dca-cash-bank"
import { executionCostReserveSgd } from "../lib/constants"
import { ATLAS_SPEC, SBR_SPEC } from "../lib/portfolio-spec"
import { computeSbrLookThrough } from "../lib/sbr-look-through"
import { instrumentIdentity } from "../lib/instrument-identity"

let failures = 0
function eq(label: string, got: unknown, expected: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(expected)) {
    failures++; console.error(`  ✗ ${label}\n    expected ${JSON.stringify(expected)}\n    got      ${JSON.stringify(got)}`)
  } else console.log(`  ✓ ${label}`)
}
function ok(label: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ✓ ${label}`)
  else { failures++; console.error(`  ✗ ${label}${detail ? `\n    ${detail}` : ""}`) }
}
function p(ticker: string, pct: number): GovernedPosition {
  return { ticker, name: ticker, color: "#fff", value: pct * 1000, actualPct: pct }
}

console.log("Portfolio v2 — constitutional routing checks\n")

eq("Atlas target weights sum to 100", Math.round(ATLAS_SPEC.funds.reduce((s, f) => s + f.target, 0) * 1e6) / 1e6, 100)
eq("SBR target weights sum to 100", Math.round(SBR_SPEC.funds.reduce((s, f) => s + f.target, 0) * 1e6) / 1e6, 100)
// v11.1: DBMF admitted; MMLP retained at a 0% target rather than deleted, so a residual
// holding stays governed instead of being classified as an unroutable legacy item.
eq("Atlas approved tickers", ATLAS_SPEC.funds.map(f => f.ticker), ["VWRA", "SMHLN", "VFEA", "MMLP", "IBIT"])
// v1.2 has no retired-at-zero row. v11.1 kept MMLP at target 0 so a residual holding would
// not read as legacy; v1.2 RESTORES the sleeve to a 4% target, and the "held but not
// mandated" problem it was solving is now §5.6's vehicle map instead.
eq("no sleeve carries a 0% target", ATLAS_SPEC.funds.filter(f => f.target === 0).map(f => f.ticker), [])
eq("SBR approved tickers", SBR_SPEC.funds.map(f => f.ticker), ["VWRA", "EQAC", "SMH", "BTC", "DBMFE", "IBKR", "A35"])
// VFEA is IE00BK5BR733 — a DIFFERENT fund from the VFEM (IE00B3VVMM84) that v11 mandated.
eq("UCITS identities", ATLAS_SPEC.funds.filter(f => f.isin).map(f => f.isin), ["IE00BK5BQT80", "IE00BMC38736", "IE00BK5BR733", "IE00BKPTXQ89"])
// One US-listed vehicle remains in the mandated book, and A-ESTATE-1 holds even that to be
// non-US-SITUS. Visa is gone entirely.
eq("US-listed identities", ATLAS_SPEC.funds.filter(f => f.cusip).map(f => [f.ticker, f.cusip]), [["IBIT", "46438F101"]])
eq("no mandated vehicle carries a standing US situs", ATLAS_SPEC.funds.filter(f => f.usSitus).map(f => f.ticker), [])
eq("the contingent US-situs stack is IBIT alone", ATLAS_SPEC.funds.filter(f => f.usSitusIfRevoked).map(f => f.ticker), ["IBIT"])
eq("SBR has no fixed value target", [SBR_SPEC.hasFixedTarget, SBR_SPEC.phases.map(p => p.key)], [false, ["GROWTH"]])

let d = decidePortfolio(SILICON_BRICK_ROAD, [])
eq("SBR empty starts with VWRA", [d.state, d.move.ticker, d.contribution.allocations.find(a => a.amount > 0)?.ticker], ["unfunded", "VWRA", "VWRA"])

d = decidePortfolio(SILICON_BRICK_ROAD, [p("VWRA", 55), p("EQAC", 12), p("SMH", 5), p("BTC", 5), p("DBMFE", 14)])
eq("SBR routes to furthest-underweight VWRA", [d.state, d.move.ticker], ["invested", "VWRA"])

// v1.3 exited A35 to a 0% target, so it can no longer be constructed as "underweight" (its
// gap can never go below 0). The meaningful scenario now: a RESIDUAL A35 holding (units still
// held pending an actual sale — this app places no SBR trades) sits overweight against its
// own 0% target, yet must still never be a routing destination or otherwise interfere, while
// a genuinely underweight open fund (DBMFE here) receives the contribution normally.
d = decidePortfolio(SILICON_BRICK_ROAD, [p("VWRA", 66), p("EQAC", 11), p("SMH", 5), p("BTC", 5), p("DBMFE", 10), p("A35", 3)])
eq("SBR never routes to contributionsClosed A35 (a residual, exited position)", [d.state, d.move.ticker], ["invested", "DBMFE"])

// IBKR (0.95% target, closed to new contributions since v1.2) held at 0% is a -0.95pp gap —
// on its own the most underweight fund here, since every other fund sits at or above its own
// target except DBMFE, which is slightly underweight but by less. contributionsClosed must
// still route past IBKR to DBMFE, the next-furthest-underweight open fund.
d = decidePortfolio(SILICON_BRICK_ROAD, [p("VWRA", 65), p("EQAC", 10.5), p("SMH", 5.1), p("BTC", 5.1), p("DBMFE", 14), p("IBKR", 0)])
eq("SBR never routes to contributionsClosed IBKR", [d.state, d.move.ticker], ["invested", "DBMFE"])

d = decidePortfolio(SILICON_BRICK_ROAD, [p("VWRA", 55), p("EQAC", 23), p("SMH", 7), p("BTC", 5), p("DBMFE", 10)])
eq("SBR hard cap pauses EQAC and routes core", [d.move.severity, d.move.ticker, d.contribution.allocations.find(a => a.amount > 0)?.ticker], ["critical", "EQAC", "VWRA"])

// VWRA breaches its 71.25% cap; new money goes to the furthest-underweight eligible holding,
// which is DBMFE (6% vs its 14.25% target).
d = decidePortfolio(SILICON_BRICK_ROAD, [p("VWRA", 76), p("EQAC", 10), p("SMH", 4), p("BTC", 4), p("DBMFE", 6)])
eq("SBR capped core cannot receive contribution", [d.move.severity, d.move.ticker, d.contribution.allocations.find(a => a.amount > 0)?.ticker], ["critical", "VWRA", "DBMFE"])

// VWO is deliberately absent from the expectation. Under v11 it was a legacy migration item;
// under §5.6 it is the emerging-markets sleeve's held vehicle, and a vehicle the constitution
// maps into a sleeve is never legacy. SMH_US is an unnormalised spelling that no identity
// resolution reaches, so it stays outside the book.
d = decidePortfolio(ATLAS_CORE, [p("VT", 40), p("QQQM", 30), p("VWO", 15), p("SMH_US", 10), p("BTC", 5)])
eq("Atlas legacy holdings enter transition", [d.state, d.legacyTickers], ["transition", ["VT", "QQQM", "SMH_US"]])

d = decidePortfolio(ATLAS_CORE, [p("VWRA", 66), p("SMHLN", 8), p("VFEA", 14), p("MMLP", 4), p("IBIT", 8)])
eq("Atlas target state remains contribution-first", [d.state, d.move.severity, d.move.ticker], ["invested", "none", "VWRA"])

// A book held entirely through §5.6 stand-ins must still yield a destination — the failure
// mode that classifying them as legacy would have produced. See scripts/check-routing.ts.
d = decidePortfolio(ATLAS_CORE, [p("VWRA", 62), p("SMH.US", 8), p("VWO", 14), p("BTC", 5), p("IBIT", 3), p("MMLP", 8)])
eq("a book of §5.6 stand-ins still yields a destination", [d.state, d.move.ticker !== null], ["invested", true])

d = decidePortfolio(ATLAS_CORE, [p("VWRA", 56), p("SMHLN", 14), p("VFEA", 14), p("MMLP", 4), p("IBIT", 8)])
eq("Atlas hard cap pauses the semiconductor sleeve and routes core", [d.move.severity, d.move.ticker, d.contribution.allocations.find(a => a.amount > 0)?.ticker], ["critical", "SMHLN", "VWRA"])

// The bitcoin sleeve below its 3% floor. It is one of only two sleeves §5.6 leaves eligible,
// so unlike a divergent sleeve its floor CAN be repaired with new money.
d = decidePortfolio(ATLAS_CORE, [p("VWRA", 71), p("SMHLN", 8), p("VFEA", 14), p("MMLP", 4), p("IBIT", 2)])
eq("the bitcoin floor takes contribution priority", [d.move.severity, d.move.ticker, d.contribution.allocations.find(a => a.amount > 0)?.ticker], ["high", "IBIT", "IBIT"])

const whole = planWholeSharePurchases(d.contribution, [{ ticker: "IBIT", price: 100, fxToBank: 1.5, commission: 5 }], 120, 3000)
eq("whole-share bank reserves commission and carries remainder", [whole.instructions[0]?.units, whole.closingBank], [20, 115])

// The execution-cost reserve must actually reduce the units when the leftover after buying
// is smaller than the fees. Zeroing it — which is what app/next did — produces an instruction
// the account cannot settle: the debit lands over budget by exactly the fees.
{
  const bank = 120, contribution = 4050, available = bank + contribution
  const price = 96.9 // chosen so the unreserved plan leaves less than the reserve behind
  const reserve = executionCostReserveSgd(available)
  const unreserved = planWholeSharePurchases(d.contribution, [{ ticker: "IBIT", price, fxToBank: 1, commission: 0 }], bank, contribution)
  const reserved = planWholeSharePurchases(d.contribution, [{ ticker: "IBIT", price, fxToBank: 1, commission: reserve }], bank, contribution)
  ok("a zero reserve leaves less cash than the order costs to execute",
    (unreserved.closingBank ?? 0) < reserve)
  ok("the reserve buys one unit fewer rather than overdrawing",
    (reserved.instructions[0]?.units ?? 0) === (unreserved.instructions[0]?.units ?? 0) - 1,
    `unreserved ${unreserved.instructions[0]?.units} vs reserved ${reserved.instructions[0]?.units}`)
  ok("the reserved plan's total debit fits inside the available cash",
    (reserved.instructions[0]?.totalDebit ?? 0) <= available)
}

const tooSmall = planWholeSharePurchases(d.contribution, [{ ticker: "DBMFE", price: 1000, fxToBank: 1.5, commission: 5 }], 20, 100)
eq("insufficient cash buys zero and carries all", [tooSmall.instructions.length, tooSmall.closingBank], [0, 120])

const emptyLt = computeSbrLookThrough([])
eq("empty SBR has no phantom look-through", [emptyLt.topCompany.pct, emptyLt.topCountry.pct, emptyLt.assets.length], [0, 0, 0])
const targetPositions = [p("VWRA", 65), p("EQAC", 15), p("SMH", 5), p("BTC", 5), p("DBMFE", 10)]
const targetLt = computeSbrLookThrough(targetPositions)
eq("SBR target look-through has four lenses", [targetLt.companies.length > 0, targetLt.countries.length > 0, targetLt.industries.length > 0, targetLt.assets.length > 0], [true, true, true, true])
eq("US SMH identity stays separate", instrumentIdentity({ symbol: "SMH", cusip: "92189F676", exchange: "NASDAQ" }).ticker, "SMH.US")
eq("UCITS SMH uses governed canonical key", instrumentIdentity({ symbol: "SMH", isin: "IE00BMC38736", exchange: "LSE" }).ticker, "SMH")
eq("IBIT identity remains the instrument", instrumentIdentity({ symbol: "IBIT", cusip: "46438F101", exchange: "NASDAQ" }).ticker, "IBIT")

if (failures) { console.error(`\n${failures} v2 routing check(s) failed.`); process.exit(1) }
console.log("\nAll portfolio v2 routing checks passed ✓")
