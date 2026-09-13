/**
 * Portfolio Spec contract check — the single-source guarantee.
 *
 * Asserts that every consumer of a governed rule number matches lib/portfolio-spec.ts, which
 * under v1.2 reads those numbers from the ratified document rather than carrying copies:
 *   Atlas  — TICKER_TARGETS / HARD_THRESHOLDS / COMBINED_TECH_RULE / look-through caps and the
 *            DB seed (CORE_DEFAULTS) are DERIVED from ATLAS_SPEC (this pins the derivation).
 *   SBR    — the SILICON_BRICK_ROAD registry numbers are PINNED to SBR_SPEC.
 * If any of them drift from the spec, this fails. Pure constant comparison — no DB, no network.
 *
 * The §10.5 hash itself is NOT checked here. scripts/check-integrity.ts does that, standalone
 * and first in both `build` and `check`, so a mis-hashed document produces one legible line
 * instead of an arbitrary failure inside the assertions that all derive from it.
 *
 * Run:  npx tsx scripts/check-spec.ts   (or: npm run check:spec)
 */
import { ATLAS_SPEC, SBR_SPEC, GOVERNANCE_PERIODS, atlasStoredHardCapPct, atlasStoredToleranceBand, atlasHardCapPct, atlasSoftBand } from "../lib/portfolio-spec"
import { TICKER_TARGETS, HARD_THRESHOLDS, COMBINED_TECH_RULE, DCA_PARAMS, ACCUMULATION_PAIRS, OPERATING_ASSUMPTIONS, US_SITUS_PORTFOLIO_TRIGGERS } from "../lib/constants"
import { LOOKTHROUGH_SECTOR_CAPS } from "../lib/look-through"
import { CORE_DEFAULTS } from "../lib/core-holdings"
import { SILICON_BRICK_ROAD as SBR, ATLAS_CORE } from "../lib/constitutions"
import { grossEstateTax, nraEstateTax, NRA_UNIFIED_CREDIT_USD } from "../lib/us-estate-tax"
import { GOVERNANCE_UNIVERSE, isUsSited, CORE_TICKERS } from "../lib/approved-alternatives"
import { economicSleeveTicker, instrumentIdentity } from "../lib/instrument-identity"
import { sleeveMandateTicker, applyEconomicSleeves } from "../lib/atlas-sleeves"
import { RATIFIED_ATLAS } from "../lib/ratified/atlas-v1-3"
import { divergenceState, mandatedSleeveFor, isDivergentVehicle } from "../lib/ratified/divergence"
import { FUND_COMPANY_WEIGHTS, FUND_SECTOR_WEIGHTS, FUND_GEO_WEIGHTS } from "../lib/fund-weights"

let failures = 0
let passes = 0
function eq(label: string, actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    console.error(`  ✗  ${label}\n       spec: ${JSON.stringify(expected)}\n       got:  ${JSON.stringify(actual)}`)
    failures++
  } else { passes++ }
}

console.log("Portfolio Spec — single-source contract check\n")

// ── Atlas Core: constants + seed derive from ATLAS_SPEC ───────────────────────
console.log("Atlas Core — derived from ATLAS_SPEC")
for (const f of ATLAS_SPEC.funds) {
  // The DB seed and the static registry store a BASELINE, not a live verdict: IBIT's cap is
  // re-resolved against the halving cycle at render, and the stored ± is the tighter side of
  // an asymmetric band. Both derivations are pinned here so a surface cannot quietly pick a
  // different projection.
  // Keyed by the INSTRUMENT that carries the sleeve, not by the sleeve key. SMHLN is a sleeve;
  // SMH is the instrument, and "SMHLN" is a string instrumentIdentity can never emit.
  const seedKey = sleeveMandateTicker(f.ticker)
  eq(`seed ${f.ticker} target`, CORE_DEFAULTS[seedKey]?.targetPct, f.target)
  eq(`seed ${f.ticker} hardCap`, CORE_DEFAULTS[seedKey]?.hardCapPct, atlasStoredHardCapPct(f))
  eq(`seed ${f.ticker} band`, CORE_DEFAULTS[seedKey]?.toleranceBand, atlasStoredToleranceBand(f))
  eq(`target ${f.ticker}`, TICKER_TARGETS[f.ticker], f.target)
  eq(`hard-cap ${f.ticker}`, HARD_THRESHOLDS[f.ticker]?.high, atlasStoredHardCapPct(f))
  eq(`hard-floor ${f.ticker}`, HARD_THRESHOLDS[f.ticker]?.low, f.hardFloor ?? undefined)
}
eq("Atlas registry tickers", ATLAS_CORE.funds.map(f => f.ticker), ATLAS_SPEC.funds.map(f => f.ticker))
for (const f of ATLAS_SPEC.funds) {
  const r = ATLAS_CORE.funds.find(x => x.ticker === f.ticker)
  // rangeLow/rangeHigh are the ratified band's OWN edges — never target ± a symmetric number.
  eq(`Atlas ${f.ticker} registry`, [r?.target, r?.rangeLow, r?.rangeHigh, r?.hardCap, r?.floor ?? null],
    [f.target, f.soft.low, f.soft.high, atlasStoredHardCapPct(f), f.hardFloor ?? null])
  eq(`Atlas ${f.ticker} identity`, [f.isin ?? null, f.cusip ?? null], [
    ({VWRA:"IE00BK5BQT80",SMHLN:"IE00BMC38736",VFEA:"IE00BK5BR733",MMLP:"IE00BKPTXQ89"} as Record<string,string>)[f.ticker] ?? null,
    ({IBIT:"46438F101"} as Record<string,string>)[f.ticker] ?? null,
  ])
}
eq("combined tech soft", COMBINED_TECH_RULE.softCeiling, ATLAS_SPEC.combinedTech.soft)
eq("combined tech hard", COMBINED_TECH_RULE.hardCeiling, ATLAS_SPEC.combinedTech.hard)
eq("Atlas currency (DCA)", DCA_PARAMS.currency, ATLAS_SPEC.currency)
eq("Atlas currency (registry)", ATLAS_CORE.currency, ATLAS_SPEC.currency)
eq("Atlas monthly", DCA_PARAMS.monthlyContribution, ATLAS_SPEC.monthlyContribution)
eq("Atlas January boost", DCA_PARAMS.annualJanuaryBoost, ATLAS_SPEC.annualJanuaryBoost)
eq("Atlas horizon", DCA_PARAMS.horizonYear, ATLAS_SPEC.horizonYear)
eq("Atlas registry version derives from the document", ATLAS_CORE.version, RATIFIED_ATLAS.version)
eq("Atlas served document is the ratified one", ATLAS_CORE.docPath, `/downloads/atlas-core-constitution-v${RATIFIED_ATLAS.version}.html`)
for (const [k, v] of Object.entries(ATLAS_SPEC.lookThroughSectors)) {
  eq(`look-through ${k}`, [LOOKTHROUGH_SECTOR_CAPS[k]?.soft, LOOKTHROUGH_SECTOR_CAPS[k]?.hard], [v.soft, v.hard])
}

// ── Article VII: the estate-tax table must stay self-consistent ───────────────
// The exemption equivalent is a DERIVED property of the §2001(c) table plus the credit,
// never an independent number: gross tax on exactly $60,000 must equal the $13,000 credit,
// so tax payable at the exemption is exactly zero. If either drifts, this fails.
console.log("\nArticle VII — US estate tax table")
eq("gross tax at the exemption equals the credit", grossEstateTax(OPERATING_ASSUMPTIONS.usNonresidentAlienExemptionUsd), NRA_UNIFIED_CREDIT_USD)
eq("tax payable at the exemption is zero", nraEstateTax(OPERATING_ASSUMPTIONS.usNonresidentAlienExemptionUsd), 0)
eq("tax payable below the exemption is zero", nraEstateTax(OPERATING_ASSUMPTIONS.usEstateTaxTriggerUsd), 0)
eq("top bracket is 40%", Math.round(nraEstateTax(2_000_000) - nraEstateTax(1_000_000)), 400_000)

// ── Silicon Brick Road: registry pinned to SBR_SPEC ───────────────────────────
console.log("\nSilicon Brick Road — pinned to SBR_SPEC")
const sbrFund = (t: string) => SBR.funds.find((f) => f.ticker === t)
for (const f of SBR_SPEC.funds) {
  const r = sbrFund(f.ticker)
  eq(`SBR ${f.ticker} target/range/cap/floor`,
    [r?.target, r?.rangeLow, r?.rangeHigh, r?.hardCap, r?.floor ?? null],
    [f.target, f.rangeLow, f.rangeHigh, f.hardCap, f.floor ?? null])
}
eq("SBR identities", SBR_SPEC.funds.map(f => [f.ticker, f.isin ?? null, f.cusip ?? null]), [
  ["VWRA","IE00BK5BQT80",null],["EQAC","IE00BFZXGZ54",null],["SMH","IE00BMC38736",null],["BTC",null,"46438F101"],["DBMFE","LU2951555403",null],["IBKR",null,"45841N107"],["A35","SG1S08926457",null],
])
eq("SBR monthly", SBR.monthlyContribution, SBR_SPEC.monthlyContribution)
eq("SBR target value", SBR.targetValue, SBR_SPEC.hasFixedTarget ? SBR_SPEC.targetValue : null)
eq("SBR currency", SBR.currency, SBR_SPEC.currency)
eq("SBR combined", [SBR.combined?.warning, SBR.combined?.hard, SBR.combined?.resume],
  [SBR_SPEC.combined.warning, SBR_SPEC.combined.hard, SBR_SPEC.combined.resume])
eq("SBR total-equity max", SBR.totalEquityMaxPct, SBR_SPEC.totalEquityMaxPct)
eq("SBR drawdown trigger", SBR.drawdownTriggerPct, SBR_SPEC.drawdownTriggerPct)
eq("SBR skip-at-high", SBR.skipAtHighPct, SBR_SPEC.skipAtHighPct)
for (const p of SBR_SPEC.phases) {
  const rp = SBR.phases?.find((x) => x.key === p.key)
  eq(`SBR phase ${p.key} range`, [rp?.min, rp?.max], [p.min, p.max])
}

// ── v1.2 — the ratified rule set, and that nothing paraphrases it ────────────
//
// The v11 blocks this replaces asserted that a hand-transcribed proposal matched a
// hand-transcribed spec. Under v1.2 both sides of that comparison come from the same file, so
// what is worth asserting changes: not "do the two copies agree" but "is the derivation
// faithful, and is the rule set internally coherent".
console.log("\nConstitution v1.3 — the ratified rule set")

eq("in-force constitution is v1.3", ATLAS_CORE.version, "1.3")
eq("the spec carries the document's own hash", ATLAS_SPEC.contentHash, RATIFIED_ATLAS.contentHash)
eq("every sleeve derives from the document, in its order",
  ATLAS_SPEC.funds.map((f) => [f.ticker, f.target, f.soft.low, f.soft.high, f.hardFloor]),
  RATIFIED_ATLAS.sleeves.map((s) => [s.ticker, s.target, s.soft.low, s.soft.high, s.hardFloor]))
eq("targets sum to exactly 100", ATLAS_SPEC.funds.reduce((s, f) => s + f.target, 0), 100)
eq("SMHLN + VFEA equal the document's combined TARGET, not its watch line",
  ATLAS_SPEC.funds.filter((f) => (ATLAS_SPEC.combinedTech.tickers as readonly string[]).includes(f.ticker)).reduce((s, f) => s + f.target, 0),
  ATLAS_SPEC.combinedTech.target)
// The combined pair sits exactly ON its target, so treating the target as a soft ceiling
// would put the book permanently on its own warning line. The watch is the soft ceiling.
eq("the combined watch line sits above the combined target",
  ATLAS_SPEC.combinedTech.soft > ATLAS_SPEC.combinedTech.target, true)
eq("the combined hard cap sits above the watch line",
  ATLAS_SPEC.combinedTech.hard > ATLAS_SPEC.combinedTech.soft, true)

// Bands. Three of five are asymmetric, which is the whole reason `band: number` was deleted:
// a single ± cannot represent any of them, and a derived midpoint would widen the tight side.
for (const f of ATLAS_SPEC.funds) {
  eq(`${f.ticker} target sits inside its own soft band`,
    [f.target >= f.soft.low, f.target <= f.soft.high], [true, true])
  if (f.hardFloor !== null) {
    eq(`${f.ticker} soft floor sits at or above its hard floor`, f.soft.low >= f.hardFloor, true)
  }
}
eq("three sleeves are asymmetric — a symmetric band cannot represent this rule set",
  ATLAS_SPEC.funds.filter((f) => (f.target - f.soft.low) !== (f.soft.high - f.target)).map((f) => f.ticker),
  ["VFEA", "MMLP", "IBIT"])

// §5.3 — the cycle overlay, and the clamp that keeps the soft band inside it.
console.log("\nSection 5.3 — the bitcoin cycle overlay")
const ibit = ATLAS_SPEC.funds.find((f) => f.ticker === "IBIT")!
eq("IBIT's cap is cycle-dependent and cannot be read as a plain number", ibit.hardCap.kind, "cycle")
eq("the cycle caps are 12 / 10 / 8",
  [atlasHardCapPct(ibit, "post_halving_bull"), atlasHardCapPct(ibit, "normal"), atlasHardCapPct(ibit, "bear_risk_off")],
  [12, 10, 8])
for (const phase of ["post_halving_bull", "normal", "bear_risk_off"] as const) {
  for (const f of ATLAS_SPEC.funds) {
    const cap = atlasHardCapPct(f, phase)
    if (cap === null) continue
    eq(`${f.ticker} clamped soft top stays inside its ${phase} cap`, atlasSoftBand(f, phase).high <= cap, true)
  }
}
// The clamp must actually bite somewhere, or it is passing by doing nothing.
eq("the clamp bites in the bear phase, and only there",
  [atlasSoftBand(ibit, "normal").high, atlasSoftBand(ibit, "bear_risk_off").high], [10, 8])
eq("the clamp only ever restricts", atlasSoftBand(ibit, "bear_risk_off").high < ibit.soft.high, true)

// §5.4 / §5.6 — the vehicle map. This is the block that would have caught the silent
// USD 5,353 drop: renaming the sleeve to IBIT without an explicit BTC alias.
console.log("\nSections 5.4 and 5.6 — vehicles and divergence")
eq("the second bitcoin trust folds into the IBIT sleeve", economicSleeveTicker("BTC", "atlas-core"), "IBIT")
eq("GBTC folds into the IBIT sleeve too", economicSleeveTicker("GBTC", "atlas-core"), "IBIT")
eq("IBIT is its own sleeve, not an alternative to something else", economicSleeveTicker("IBIT", "atlas-core"), "IBIT")
eq("NASDAQ SMH stands in for the mandated UCITS line", economicSleeveTicker("SMH.US", "atlas-core"), "SMHLN")
eq("the mandated UCITS line IS the sleeve", economicSleeveTicker("SMH", "atlas-core"), "SMHLN")
eq("SMGB folds into the same sleeve", economicSleeveTicker("SMGB", "atlas-core"), "SMHLN")
eq("VWO stands in for VFEA", economicSleeveTicker("VWO", "atlas-core"), "VFEA")
eq("SEMI is never folded into the semiconductor sleeve — it is iShares, not VanEck", economicSleeveTicker("SEMI", "atlas-core"), "SEMI")
eq("Martin Midstream is not the MMLP sleeve", mandatedSleeveFor("MMLP.US"), null)
// Divergent vs mandated is stated per vehicle. Inferring it from a ticker/sleeve name
// mismatch would mark the compliant UCITS line provisional.
eq("stand-ins are marked divergent",
  ["SMH.US", "VWO", "BTC", "GBTC"].map(isDivergentVehicle), [true, true, true, true])
eq("mandated vehicles are not",
  ["VWRA", "SMH", "SMGB", "VFEA", "IBIT", "MMLP"].map(isDivergentVehicle), [false, false, false, false, false, false])

// Every sleeve must be REACHABLE from some held ticker, or a position silently leaves scope.
for (const f of ATLAS_SPEC.funds) {
  eq(`${f.ticker} is reachable from at least one ticker`, economicSleeveTicker(f.ticker, "atlas-core"), f.ticker)
  eq(`${f.ticker} is in the governed universe`, GOVERNANCE_UNIVERSE.has(f.ticker), true)
}
// Retired and stand-in lines must STAY in the universe. Dropping them would flag every one of
// them as "not in plan" on the day v1.2 took effect — which is precisely the set §5.6 says to
// keep visible at original cost basis.
for (const t of ["SMH", "SMH.US", "VWO", "VFEM", "BTC", "GBTC", "V", "DBMF", "FWRA"]) {
  eq(`${t} remains in the governed universe rather than falling out of scope`, GOVERNANCE_UNIVERSE.has(t), true)
}
for (const t of ["VWRA", "SMHLN", "VFEA", "MMLP"]) {
  eq(`${t} is not US-sited`, isUsSited(t), false)
}
eq("mandated sleeves are classified for look-through",
  ATLAS_SPEC.funds.map((f) => f.ticker in FUND_COMPANY_WEIGHTS && f.ticker in FUND_SECTOR_WEIGHTS && f.ticker in FUND_GEO_WEIGHTS),
  ATLAS_SPEC.funds.map(() => true))

// The accumulation model. v1.2 has exactly one pair-set: the Grayscale lines running off into
// IBIT. The v11.1 core pair (VWRA -> FWRA) is gone, because v1.2 mandates VWRA itself.
eq("the Grayscale lines accumulate into IBIT",
  ACCUMULATION_PAIRS.map((p) => [p.runoff, p.accumulate]), [["BTC", "IBIT"], ["GBTC", "IBIT"]])
eq("there is no core accumulation pair — VWRA is the mandate, not a run-off line",
  ACCUMULATION_PAIRS.some((p) => p.runoff === "VWRA"), false)

// §5.6 resolution (v1.3). The Principal logged Path A — migrate — on 2026-09-12, ahead of the
// 1 Dec 2026 deadline, so divergenceState() now returns "resolved" on every date rather than
// walking the open/due/red ladder — a logged decision does not lapse back to "open" because the
// date it is compared against changes. Injected dates, including ones the old ladder would have
// called open, due, and red, prove the short-circuit actually runs before the deadline math.
eq("the divergence decision was due 1 Dec 2026", divergenceState({ y: 2026, m: 10, d: 30 }).deadline, "2026-12-01")
eq("resolved before the deadline — no ladder phase, no pause",
  [divergenceState({ y: 2026, m: 10, d: 30 }).phase, divergenceState({ y: 2026, m: 10, d: 30 }).contributionsPaused], ["resolved", false])
eq("resolved ON the old deadline date too",
  [divergenceState({ y: 2026, m: 11, d: 1 }).phase, divergenceState({ y: 2026, m: 11, d: 1 }).contributionsPaused], ["resolved", false])
eq("resolved past the old deadline — it does not turn Red",
  [divergenceState({ y: 2026, m: 11, d: 2 }).phase, divergenceState({ y: 2026, m: 11, d: 2 }).contributionsPaused], ["resolved", false])
eq("every mandated sleeve is eligible now the decision is logged",
  divergenceState({ y: 2026, m: 11, d: 2 }).contributionEligibleSleeves, ["VWRA", "SMHLN", "VFEA", "MMLP", "IBIT"])
eq("eligibility is unrestricted now that the divergence is resolved",
  divergenceState({ y: 2026, m: 8, d: 1 }).contributionEligibleSleeves, ["VWRA", "SMHLN", "VFEA", "MMLP", "IBIT"])
eq("verdicts are no longer disclosed as provisional", divergenceState({ y: 2026, m: 8, d: 1 }).verdictsProvisional, false)

// §11 — the estate assumption, and the division that would otherwise be by zero.
console.log("\nSection 11 — the estate assumption")
eq("the standing US-situs weight is zero under A-ESTATE-1", OPERATING_ASSUMPTIONS.permanentUsSitusWeightPct, 0)
eq("the contingent weight is the whole IBIT sleeve", OPERATING_ASSUMPTIONS.contingentUsSitusWeightPct, ibit.target)
// A zero weight has no portfolio-value trigger. Rendering Infinity as a number would be worse
// than saying "not applicable", which is what null means here.
eq("no portfolio value reaches the trigger at a zero standing weight",
  [US_SITUS_PORTFOLIO_TRIGGERS.watchPortfolioValueUsd, US_SITUS_PORTFOLIO_TRIGGERS.reviewPortfolioValueUsd], [null, null])
// The document states these directly (§11: 562,000 and 675,000). Computing them and checking
// agreement is stronger than copying them — it proves the app's arithmetic matches the
// document's rather than merely repeating its output.
//
// Agreement to the nearest THOUSAND, not exactly: 45,000 / 0.08 is 562,500 and the document
// rounds down to 562,000. That is the document's presentation choice, not a different rule,
// and asserting exact equality would force the app to reproduce a rounding rather than the
// calculation. A tighter tolerance would fail on presentation; a looser one would stop
// catching a real weight change — an IBIT target of 8.1% moves the line to 555,556.
const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) <= 1000
eq("the contingent watch line agrees with the document to the nearest thousand",
  near(US_SITUS_PORTFOLIO_TRIGGERS.ifRevokedWatchPortfolioValueUsd, RATIFIED_ATLAS.estate.watchAtPortfolioUsd), true)
eq("the contingent review line agrees with the document to the nearest thousand",
  near(US_SITUS_PORTFOLIO_TRIGGERS.ifRevokedReviewPortfolioValueUsd, RATIFIED_ATLAS.estate.reviewAtPortfolioUsd), true)

// ── Sleeve keys are not instrument tickers ───────────────────────────────────
//
// The block that would have caught the whole defect family. A naive round-trip
// (instrumentIdentity({symbol: T}).ticker === T) PASSES for "SMHLN", because an unknown symbol
// falls through unchanged — so the check has to be driven from the lines the broker actually
// sends, with the identifiers it actually sends.
console.log("\nSleeve keys, instrument tickers, and what the broker can produce")

const BROKER_LINES = [
  { symbol: "VWRA", isin: "IE00BK5BQT80", exchange: "LSEETF" },
  { symbol: "SMH",  isin: "IE00BMC38736", exchange: "LSE"    },  // the UCITS line  -> SMH
  { symbol: "SMH",                        exchange: "NASDAQ" },  // the US fund     -> SMH.US
  { symbol: "SMGB", isin: "IE00BMC38736", exchange: "LSE"    },
  { symbol: "VFEA", isin: "IE00BK5BR733" },
  { symbol: "VWO",                        exchange: "ARCA"   },
  { symbol: "MMLP", isin: "IE00BKPTXQ89" },
  { symbol: "IBIT", cusip: "46438F101"   },
  { symbol: "BTC" },
]
const producible = new Set(BROKER_LINES.map((l) => instrumentIdentity(l).ticker))

eq("no provisioned row carries a target under a ticker no broker line can produce",
  CORE_TICKERS.filter((t) => (CORE_DEFAULTS[t]?.targetPct ?? 0) > 0 && !producible.has(t)), [])
eq("every sleeve resolves to exactly one mandated instrument line",
  ATLAS_SPEC.funds.map((f) => sleeveMandateTicker(f.ticker)), ["VWRA", "SMH", "VFEA", "MMLP", "IBIT"])
eq("the semiconductor sleeve is named after a listing, not an instrument ticker",
  [sleeveMandateTicker("SMHLN"), (CORE_TICKERS as readonly string[]).includes("SMHLN")], ["SMH", false])
eq("a sleeve key is governed even when it is never provisioned",
  ATLAS_SPEC.funds.filter((f) => !GOVERNANCE_UNIVERSE.has(f.ticker)).map((f) => f.ticker), [])

// ── The live book, as IBKR reports it ────────────────────────────────────────
//
// Not a sleeve name in sight — which is the point. The routing fixtures elsewhere are written
// in sleeve keys the broker never sends, so they cannot catch a target that lands on the wrong
// row.
console.log("\nThe live book: every held position is judged against a real target")

const live = [
  { ticker: "VWRA",   actualPct: 72.3, targetPct: 66 },
  { ticker: "SMH.US", actualPct: 8.6,  targetPct: 0  },
  { ticker: "VWO",    actualPct: 12.3, targetPct: 0  },
  { ticker: "BTC",    actualPct: 4.4,  targetPct: 0  },
  { ticker: "IBIT",   actualPct: 2.4,  targetPct: 8  },
]
const distributed = applyEconomicSleeves(live, "atlas-core")
const governedSleeves = new Set(ATLAS_SPEC.funds.map((f) => f.ticker))
eq("no held position is judged against a zero target",
  distributed.filter((p) => p.actualPct > 0.5 && p.targetPct === 0
    && governedSleeves.has(economicSleeveTicker(p.ticker, "atlas-core"))).map((p) => p.ticker), [])

for (const f of ATLAS_SPEC.funds) {
  const members = distributed.filter((p) => economicSleeveTicker(p.ticker, "atlas-core") === f.ticker)
  if (!members.length) continue
  const standIn = members.filter((p) => p.ticker !== sleeveMandateTicker(f.ticker)).reduce((s, p) => s + p.actualPct, 0)
  const round1 = (x: number) => Math.round(x * 10) / 10
  // The members' effective targets reconstruct the sleeve's constitutional target — unless the
  // stand-ins alone already exceed it, in which case they hold in place and the remainder is 0.
  eq(`${f.ticker} effective targets reconstruct the sleeve target`,
    round1(members.reduce((s, p) => s + p.targetPct, 0)), round1(Math.max(f.target, standIn)))
}

// Idempotence, pinned rather than assumed: pages bake the effective target into engine inputs
// and the engines apply the same transform again.
eq("applying the sleeve model twice changes nothing", applyEconomicSleeves(distributed, "atlas-core"), distributed)

// ── §10 — governance periods ─────────────────────────────────────────────────
console.log("\nSection 10 — governance periods")

eq("cooling-off is 30 days", GOVERNANCE_PERIODS.coolingOffDays, 30)
eq("the target-weight moratorium is 90 days", GOVERNANCE_PERIODS.redesignMoratoriumDays, 90)
eq("one full redesign per calendar year", GOVERNANCE_PERIODS.redesignsPerCalendarYear, 1)
eq("the 72-hour unscheduled-sale wait is unchanged", GOVERNANCE_PERIODS.unscheduledSaleCoolingHours, 72)
eq("every period derives from the document",
  [GOVERNANCE_PERIODS.coolingOffDays, GOVERNANCE_PERIODS.redesignMoratoriumDays, GOVERNANCE_PERIODS.redesignsPerCalendarYear],
  [RATIFIED_ATLAS.governance.coolingOffDays, RATIFIED_ATLAS.governance.targetWeightMoratoriumDays, RATIFIED_ATLAS.governance.redesignsPerCalendarYear])
eq("the external reserve floor is SGD 25,000", OPERATING_ASSUMPTIONS.externalReserveSgdMinimum, 25_000)
// The floor has TWO limbs and the app enforces only the fixed one. Asserting the rule text is
// carried alongside the number keeps that gap visible instead of implied.
eq("the opex limb of the reserve rule is stated, not silently dropped",
  OPERATING_ASSUMPTIONS.externalReserveRule.includes("3 months"), true)

// Every surface that STATES a period must derive it. A literal surviving anywhere is the
// exact failure this block exists to catch.
for (const [label, text] of [
  ["Atlas rule card", ATLAS_CORE.rules.find((r) => r.title === "Evidence before change, and thirty days to sit with it")?.description ?? ""],
  ["SBR rule card", SBR.rules.find((r) => r.title === "Changes require evidence and cooling-off")?.description ?? ""],
] as const) {
  eq(`${label} states the live cooling-off`, text.includes(`${GOVERNANCE_PERIODS.coolingOffDays}-day cooling-off`), true)
}

// ── Summary ───────────────────────────────────────────────────────────────────
console.log(`\n${"─".repeat(54)}`)
if (failures === 0) { console.log(`  All ${passes} checks passed. Portfolio spec is the single source ✓`); process.exit(0) }
else { console.error(`  ${failures} check(s) failed, ${passes} passed — a rule number has drifted from lib/portfolio-spec.ts.`); process.exit(1) }
