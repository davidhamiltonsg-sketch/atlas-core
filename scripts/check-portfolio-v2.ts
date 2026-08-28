import { ATLAS_CORE, SILICON_BRICK_ROAD } from "../lib/constitutions"
import { decidePortfolio, type GovernedPosition } from "../lib/portfolio-engine-v2"
import { planWholeSharePurchases } from "../lib/dca-cash-bank"
import { ATLAS_SPEC, SBR_SPEC } from "../lib/portfolio-spec"
import { computeSbrLookThrough } from "../lib/sbr-look-through"
import { instrumentIdentity } from "../lib/instrument-identity"

let failures = 0
function eq(label: string, got: unknown, expected: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(expected)) {
    failures++; console.error(`  ✗ ${label}\n    expected ${JSON.stringify(expected)}\n    got      ${JSON.stringify(got)}`)
  } else console.log(`  ✓ ${label}`)
}
function p(ticker: string, pct: number): GovernedPosition {
  return { ticker, name: ticker, color: "#fff", value: pct * 1000, actualPct: pct }
}

console.log("Portfolio v2 — constitutional routing checks\n")

eq("Atlas target weights sum to 100", Math.round(ATLAS_SPEC.funds.reduce((s, f) => s + f.target, 0) * 1e6) / 1e6, 100)
eq("SBR target weights sum to 100", SBR_SPEC.funds.reduce((s, f) => s + f.target, 0), 100)
// v11.1: DBMF admitted; MMLP retained at a 0% target rather than deleted, so a residual
// holding stays governed instead of being classified as an unroutable legacy item.
eq("Atlas approved tickers", ATLAS_SPEC.funds.map(f => f.ticker), ["VWRA", "SMH", "VFEM", "BTC", "V", "DBMF", "MMLP"])
eq("only the retired sleeve carries a 0% target", ATLAS_SPEC.funds.filter(f => f.target === 0).map(f => f.ticker), ["MMLP"])
eq("SBR approved tickers", SBR_SPEC.funds.map(f => f.ticker), ["VWRA", "EQAC", "SMH", "BTC", "DBMFE", "A35"])
eq("UCITS identities", ATLAS_SPEC.funds.filter(f => f.isin).map(f => f.isin), ["IE00BK5BQT80", "IE00BMC38736", "IE00B3VVMM84", "LU2951555585", "IE00BKPTXQ89"])
eq("US-sited identities", ATLAS_SPEC.funds.filter(f => f.cusip).map(f => [f.ticker, f.cusip]), [["BTC", "46438F101"], ["V", "92826C839"]])
eq("SBR has no fixed value target", [SBR_SPEC.hasFixedTarget, SBR_SPEC.phases.map(p => p.key)], [false, ["GROWTH"]])

let d = decidePortfolio(SILICON_BRICK_ROAD, [])
eq("SBR empty starts with VWRA", [d.state, d.move.ticker, d.contribution.allocations.find(a => a.amount > 0)?.ticker], ["unfunded", "VWRA", "VWRA"])

d = decidePortfolio(SILICON_BRICK_ROAD, [p("VWRA", 60), p("EQAC", 12), p("SMH", 5), p("BTC", 5), p("DBMFE", 12), p("A35", 6)])
eq("SBR routes to furthest-underweight VWRA", [d.state, d.move.ticker], ["invested", "VWRA"])

d = decidePortfolio(SILICON_BRICK_ROAD, [p("VWRA", 55), p("EQAC", 23), p("SMH", 7), p("BTC", 5), p("DBMFE", 10)])
eq("SBR hard cap pauses EQAC and routes core", [d.move.severity, d.move.ticker, d.contribution.allocations.find(a => a.amount > 0)?.ticker], ["critical", "EQAC", "VWRA"])

// VWRA breaches its 75% cap; new money goes to the furthest-underweight eligible holding,
// which with A35 absent (0% vs 5% target) is the A35 anchor.
d = decidePortfolio(SILICON_BRICK_ROAD, [p("VWRA", 76), p("EQAC", 10), p("SMH", 4), p("BTC", 4), p("DBMFE", 6)])
eq("SBR capped core cannot receive contribution", [d.move.severity, d.move.ticker, d.contribution.allocations.find(a => a.amount > 0)?.ticker], ["critical", "VWRA", "A35"])

d = decidePortfolio(ATLAS_CORE, [p("VT", 40), p("QQQM", 30), p("VWO", 15), p("SMH_US", 10), p("BTC", 5)])
eq("Atlas legacy holdings enter transition", [d.state, d.legacyTickers], ["transition", ["VT", "QQQM", "VWO", "SMH_US"]])

d = decidePortfolio(ATLAS_CORE, [p("VWRA", 57.4), p("SMH", 10), p("VFEM", 12), p("BTC", 5.6), p("V", 5), p("DBMF", 10)])
eq("Atlas target state remains contribution-first", [d.state, d.move.severity, d.move.ticker], ["invested", "none", "VWRA"])

// A residual holding in the RETIRED sleeve must not freeze routing — the failure mode that
// deleting MMLP from the spec would have produced. See scripts/check-routing.ts.
d = decidePortfolio(ATLAS_CORE, [p("VWRA", 53.4), p("SMH", 10), p("VFEM", 12), p("BTC", 5.6), p("V", 5), p("DBMF", 10), p("MMLP", 4)])
eq("a residual retired sleeve still yields a destination", [d.move.ticker !== null, d.move.ticker !== "MMLP"], [true, true])

d = decidePortfolio(ATLAS_CORE, [p("VWRA", 47.4), p("SMH", 20), p("VFEM", 12), p("DBMF", 10), p("BTC", 5.6), p("V", 5)])
eq("Atlas hard cap pauses SMH and routes core", [d.move.severity, d.move.ticker, d.contribution.allocations.find(a => a.amount > 0)?.ticker], ["critical", "SMH", "VWRA"])

// DBMF sits ON its 10% target so its own 5% floor is satisfied — otherwise the trend floor
// would outrank SMH's and this would stop testing what it names.
d = decidePortfolio(ATLAS_CORE, [p("VWRA", 61.4), p("SMH", 5), p("VFEM", 13), p("DBMF", 10), p("BTC", 5.6), p("V", 5)])
eq("Atlas SMH floor takes contribution priority", [d.move.severity, d.move.ticker, d.contribution.allocations.find(a => a.amount > 0)?.ticker], ["high", "SMH", "SMH"])

const whole = planWholeSharePurchases(d.contribution, [{ ticker: "SMH", price: 100, fxToBank: 1.5, commission: 5 }], 120, 3000)
eq("whole-share bank reserves commission and carries remainder", [whole.instructions[0]?.units, whole.closingBank], [20, 115])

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
