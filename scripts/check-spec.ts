/**
 * Portfolio Spec contract check — the single-source guarantee.
 *
 * Asserts that every consumer of a governed rule number matches lib/portfolio-spec.ts:
 *   Atlas  — TICKER_TARGETS / HARD_THRESHOLDS / COMBINED_TECH_RULE / look-through caps and the
 *            DB seed (CORE_DEFAULTS) are DERIVED from ATLAS_SPEC (this pins the derivation).
 *   SBR    — the SILICON_BRICK_ROAD registry numbers are PINNED to SBR_SPEC.
 * If any of them drift from the spec, this fails. Pure constant comparison — no DB, no network.
 *
 * Run:  npx tsx scripts/check-spec.ts   (or: npm run check:spec)
 */
import { ATLAS_SPEC, SBR_SPEC, GOVERNANCE_PERIODS, MAX_GOVERNANCE_PERIOD_DAYS } from "../lib/portfolio-spec"
import { TICKER_TARGETS, HARD_THRESHOLDS, COMBINED_TECH_RULE, DCA_PARAMS } from "../lib/constants"
import { LOOKTHROUGH_SECTOR_CAPS } from "../lib/look-through"
import { CORE_DEFAULTS } from "../lib/core-holdings"
import { SILICON_BRICK_ROAD as SBR, ATLAS_CORE } from "../lib/constitutions"
import { grossEstateTax, nraEstateTax, NRA_UNIFIED_CREDIT_USD } from "../lib/us-estate-tax"
import { OPERATING_ASSUMPTIONS } from "../lib/constants"
import {
  ATLAS_SPEC_V11_1, V11_1_AMENDMENT, V11_1_TARGET_DELTAS, V11_1_ADMITTED_TICKERS,
  AMENDMENT_STATUS, RATIFICATION_OVERRIDE, amendmentState, amendmentAdditionsInForce, addDays,
} from "../lib/pending-amendment"
import { ACCUMULATION_PAIRS } from "../lib/constants"
import { REDESIGN_LEDGER, redesignBudget } from "../lib/redesign-budget"
import { GOVERNANCE_UNIVERSE, isUsSited } from "../lib/approved-alternatives"
import { economicSleeveTicker } from "../lib/instrument-identity"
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
  // DB seed carries every governed ticker incl. SGOV
  eq(`seed ${f.ticker} target`, CORE_DEFAULTS[f.ticker]?.targetPct, f.target)
  eq(`seed ${f.ticker} hardCap`, CORE_DEFAULTS[f.ticker]?.hardCapPct, f.hardCap)
  eq(`seed ${f.ticker} band`, CORE_DEFAULTS[f.ticker]?.toleranceBand, f.band)
  if (f.ticker === "SGOV") continue // SGOV is a buffer, not a target/threshold row
  eq(`target ${f.ticker}`, TICKER_TARGETS[f.ticker], f.target)
  eq(`hard-cap ${f.ticker}`, HARD_THRESHOLDS[f.ticker]?.high, f.hardCap)
  eq(`drift-low ${f.ticker}`, HARD_THRESHOLDS[f.ticker]?.low, f.driftLow)
  eq(`amber-high ${f.ticker}`, HARD_THRESHOLDS[f.ticker]?.amberHigh, f.amberHigh)
}
eq("Atlas registry tickers", ATLAS_CORE.funds.map(f => f.ticker), ATLAS_SPEC.funds.map(f => f.ticker))
for (const f of ATLAS_SPEC.funds) {
  const r = ATLAS_CORE.funds.find(x => x.ticker === f.ticker)
  eq(`Atlas ${f.ticker} registry`, [r?.target, r?.rangeLow, r?.rangeHigh, r?.hardCap, r?.floor ?? null], [f.target, f.target-f.band, f.target+f.band, f.hardCap, f.hardFloor ?? null])
  eq(`Atlas ${f.ticker} identity`, [f.isin ?? null, f.cusip ?? null], [
    ({VWRA:"IE00BK5BQT80",SMH:"IE00BMC38736",VFEM:"IE00B3VVMM84",MMLP:"IE00BKPTXQ89",DBMF:"LU2951555585"} as Record<string,string>)[f.ticker] ?? null,
    ({BTC:"46438F101",V:"92826C839"} as Record<string,string>)[f.ticker] ?? null,
  ])
}
eq("combined tech soft", COMBINED_TECH_RULE.softCeiling, ATLAS_SPEC.combinedTech.soft)
eq("combined tech hard", COMBINED_TECH_RULE.hardCeiling, ATLAS_SPEC.combinedTech.hard)
eq("Atlas currency (DCA)", DCA_PARAMS.currency, ATLAS_SPEC.currency)
eq("Atlas currency (registry)", ATLAS_CORE.currency, ATLAS_SPEC.currency)
eq("Atlas monthly", DCA_PARAMS.monthlyContribution, ATLAS_SPEC.monthlyContribution)
eq("Atlas January boost", DCA_PARAMS.annualJanuaryBoost, ATLAS_SPEC.annualJanuaryBoost)
eq("Atlas horizon", DCA_PARAMS.horizonYear, ATLAS_SPEC.horizonYear)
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
  ["VWRA","IE00BK5BQT80",null],["EQAC","IE00BFZXGZ54",null],["SMH","IE00BMC38736",null],["BTC",null,"46438F101"],["DBMFE","LU2951555403",null],["A35","SG1S08926457",null],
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

// ── v11.1 — RATIFIED 19 Aug 2026 by owner override of Article VI ─────────────
// The separation this block used to enforce (proposal must not touch policy) has been
// deliberately collapsed by the owner. What it enforces now is the opposite and equally
// important property: the live spec must match the ratified document EXACTLY, and the app
// must keep saying how adoption happened. An override that quietly becomes indistinguishable
// from compliance is the failure mode this file exists to prevent.
console.log("\nConstitution v11.1 — ratified, with Article VI overridden")

eq("in-force constitution is v11.4", ATLAS_CORE.version, "11.4")
eq("amendment is ratified", [AMENDMENT_STATUS, V11_1_AMENDMENT.ratifiedOn], ["ratified", RATIFICATION_OVERRIDE.ratifiedOn])
eq("ratification additions are in force", amendmentAdditionsInForce(), true)

// 1. The live spec IS the ratified document — every target, band and hard bound, row for row.
//    Retired rows (target 0) are excluded from the comparison: they are held-until-settled
//    carriers, not part of the target set the document defines.
const activeFunds = ATLAS_SPEC.funds.filter((f) => f.target > 0)
eq("live spec matches the ratified v11.1 rule set",
  activeFunds.map((f) => [f.ticker, f.target, f.band, f.hardFloor ?? null, f.hardCap]),
  ATLAS_SPEC_V11_1.funds.map((f) => [f.ticker === "FWRA" ? "VWRA" : f.ticker, f.target, f.band, f.hardFloor, f.hardCap]))
eq("live targets sum to 100", Math.round(ATLAS_SPEC.funds.reduce((s, f) => s + f.target, 0) * 10) / 10, 100)
eq("SMH + VFEM sit exactly on the combined soft ceiling",
  ATLAS_SPEC.funds.filter((f) => (ATLAS_SPEC.combinedTech.tickers as readonly string[]).includes(f.ticker)).reduce((s, f) => s + f.target, 0),
  ATLAS_SPEC.combinedTech.soft)

// 2. Every delta the document promised actually landed, and none of them landed twice.
for (const d of V11_1_TARGET_DELTAS) {
  const liveTicker = d.ticker === "FWRA" ? "VWRA" : d.ticker
  const live = ATLAS_SPEC.funds.find((f) => f.ticker === liveTicker)
  eq(`delta ${d.sleeve} landed at its v11.1 weight`, live?.target ?? 0, d.to)
}

// 3. Band geometry survived ratification — the clip the owner directed, not the drafted bands.
for (const f of ATLAS_SPEC.funds) {
  const escapesFloor = f.hardFloor !== null && f.hardFloor !== undefined && f.target - f.band < f.hardFloor
  const escapesCap = f.hardCap !== null && f.target + f.band > f.hardCap
  eq(`${f.ticker} soft band sits inside its own hard floor and cap`, [escapesFloor, escapesCap], [false, false])
}
eq("the corrected core and semiconductor bands are the ratified ones",
  [ATLAS_SPEC.funds.find((f) => f.ticker === "VWRA")?.band, ATLAS_SPEC.funds.find((f) => f.ticker === "SMH")?.band], [2.4, 2])

// 4. The override is recorded and stays visible. If someone later "cleans up" the record,
//    or the gates silently start reading as met, these fail.
eq("adoption is recorded as an override, not as compliance", RATIFICATION_OVERRIDE.compliantRouteAvailable, false)
eq("the overridden article is named", RATIFICATION_OVERRIDE.articleOverridden, "VI")
const atAdoption = amendmentState(new Date(`${RATIFICATION_OVERRIDE.ratifiedOn}T00:00:00Z`))
eq("the app reports the amendment as adopted under override", atAdoption.adoptedWithOverride, true)
eq("both time-based gates were unmet at adoption",
  atAdoption.unmet, [`${V11_1_AMENDMENT.coolingOffDays}-day cooling-off`, `${V11_1_AMENDMENT.moratoriumDays}-day redesign moratorium`])
eq("the moratorium remains unmet on its own terms until 15 Nov",
  amendmentState(new Date("2026-11-14T00:00:00Z")).gates.find((g) => g.id === "moratorium")?.met, false)
eq("a documented trigger still does not clear the 90-day limb", V11_1_AMENDMENT.documentedTrigger, null)

// 5. Instruments. FWRA now folds into the core sleeve and DBMF is governed; the core is
//    keyed on VWRA so the held line is not orphaned, and new money routes to FWRA.
for (const t of V11_1_ADMITTED_TICKERS) {
  eq(`${t} is not US-sited`, isUsSited(t), false)
  eq(`${t} is classified for look-through`, [t in FUND_COMPANY_WEIGHTS, t in FUND_SECTOR_WEIGHTS, t in FUND_GEO_WEIGHTS], [true, true, true])
  eq(`${t} is in the governed universe`, GOVERNANCE_UNIVERSE.has(t), true)
}
eq("FWRA folds into the VWRA core sleeve", economicSleeveTicker("FWRA"), "VWRA")
eq("FWRA mirrors VWRA's composition", FUND_SECTOR_WEIGHTS.FWRA, FUND_SECTOR_WEIGHTS.VWRA)
eq("the core sleeve is keyed on the HELD line, so no live holding is orphaned",
  ATLAS_SPEC.funds.some((f) => f.ticker === "VWRA"), true)
eq("new core money routes to FWRA, not the run-off line",
  ACCUMULATION_PAIRS.find((x) => x.runoff === "VWRA")?.accumulate, "FWRA")
eq("the Bitcoin accumulation pair is unchanged",
  ACCUMULATION_PAIRS.find((x) => x.runoff === "BTC")?.accumulate, "IBIT")
// DBMG (LSE) and DBMF (Paris) are one ISIN on two venues; SEMI is a DIFFERENT fund entirely.
eq("DBMG folds into the DBMF sleeve", economicSleeveTicker("DBMG"), "DBMF")
eq("SEMI is never folded into SMH — it is iShares, not VanEck", economicSleeveTicker("SEMI"), "SEMI")

// 6. MMLP is retired to a 0% target but must remain a GOVERNED row. Deleting it from the
//    spec would make any residual unit a "legacy migration" item, and that branch of
//    computeNextBestMove returns early with no contribution destination — freezing routing
//    entirely while a single unit is held. Retired must never mean unroutable.
const mmlp = ATLAS_SPEC.funds.find((f) => f.ticker === "MMLP")
eq("MMLP is retired to a 0% target", mmlp?.target, 0)
eq("MMLP is still a governed row, so a residual holding is not treated as legacy", Boolean(mmlp), true)
eq("MMLP keeps its hard cap so a retired sleeve cannot quietly grow", mmlp?.hardCap, 8)
eq("MMLP remains in the governed universe", GOVERNANCE_UNIVERSE.has("MMLP"), true)
eq("no retired row is a contribution target", ATLAS_SPEC.funds.filter((f) => f.target === 0).map((f) => f.ticker), ["MMLP"])


// ── v11.2 — Article VI governance periods ────────────────────────────────────
// The cooling-off was prose in six places until v11.2. Now it is a number, and these
// checks are what stop it going back to prose.
console.log("\nConstitution v11.2 — Article VI periods")

// v11.3: the ceiling is the rule. Checking each period against it — rather than against a
// hardcoded 7 — is what makes "no waiting period may exceed 7 days" enforceable rather than
// merely stated, and what stops a future period reintroducing a long wait unnoticed.
eq("cooling-off is 7 days", GOVERNANCE_PERIODS.coolingOffDays, 7)
eq("the redesign moratorium is 7 days", GOVERNANCE_PERIODS.redesignMoratoriumDays, 7)
eq("the 72-hour unscheduled-sale wait is unchanged", GOVERNANCE_PERIODS.unscheduledSaleCoolingHours, 72)
for (const [name, days] of [
  ["cooling-off", GOVERNANCE_PERIODS.coolingOffDays],
  ["redesign moratorium", GOVERNANCE_PERIODS.redesignMoratoriumDays],
  ["unscheduled-sale wait", GOVERNANCE_PERIODS.unscheduledSaleCoolingHours / 24],
] as const) {
  eq(`${name} is within the ${MAX_GOVERNANCE_PERIOD_DAYS}-day ceiling`, days <= MAX_GOVERNANCE_PERIOD_DAYS, true)
}

// Every surface that STATES the period must derive it. A literal "30-day cooling-off"
// surviving anywhere is the exact failure this block exists to catch.
for (const [label, text] of [
  ["Atlas rule card", ATLAS_CORE.rules.find((r) => r.title === "Evidence before change")?.description ?? ""],
  ["SBR rule card", SBR.rules.find((r) => r.title === "Changes require evidence and cooling-off")?.description ?? ""],
] as const) {
  eq(`${label} states the live cooling-off`, text.includes(`${GOVERNANCE_PERIODS.coolingOffDays}-day cooling-off`), true)
  eq(`${label} carries no stale 30-day claim as the operative rule`, /requires? a written case[^.]*30-day/.test(text), false)
}
eq("both constitutions carry the same cooling-off — 'across all areas'",
  [ATLAS_CORE.rules.some((r) => r.description.includes(`${GOVERNANCE_PERIODS.coolingOffDays}-day cooling-off`)),
   SBR.rules.some((r) => r.description.includes(`${GOVERNANCE_PERIODS.coolingOffDays}-day cooling-off`))], [true, true])

// Expiries must be DERIVED from their period, never hand-typed alongside it.
eq("v11.1 cooling-off expiry derives from its own filed-under period",
  V11_1_AMENDMENT.coolingOffEndsOn, addDays(V11_1_AMENDMENT.evidenceFiledOn, V11_1_AMENDMENT.coolingOffDays))
eq("v11.1 moratorium expiry derives from its own filed-under period",
  V11_1_AMENDMENT.moratoriumEndsOn, addDays(V11_1_AMENDMENT.lastRuleChangeOn, V11_1_AMENDMENT.moratoriumDays))
// Same protection as the cooling-off: v11.3 cut the live moratorium 90 -> 7. If v11.1
// tracked that, its expiry would jump from 15 Nov back to 24 Aug and the override would
// restate itself from 88 days early to 5. Both of v11.1's periods stay pinned.
eq("v11.1 remains judged against the moratorium in force when it was filed", V11_1_AMENDMENT.moratoriumDays, 90)
eq("v11.1's filed-under moratorium is NOT the current one",
  (V11_1_AMENDMENT.moratoriumDays as number) !== (GOVERNANCE_PERIODS.redesignMoratoriumDays as number), true)
eq("the override record still names the 90-day moratorium",
  RATIFICATION_OVERRIDE.gatesUnmetAtAdoption[1].startsWith("90-day"), true)

// A rule change must not re-answer a past compliance question. v11.1 was filed under the
// 30-day rule and stays measured against it; if this ever tracks the live constant, the
// v11.1 override silently shrinks from 29 days early to 6 and the record becomes a lie.
eq("v11.1 remains judged against the period in force when it was filed", V11_1_AMENDMENT.coolingOffDays, 30)
// Widened to number on purpose: TS narrows both to literals and calls the comparison
// unintentional, which is precisely the assertion being made — they must NOT be equal.
eq("v11.1's filed-under period is NOT the current one",
  (V11_1_AMENDMENT.coolingOffDays as number) !== (GOVERNANCE_PERIODS.coolingOffDays as number), true)
eq("the override record is a fixed historical string, not a recomputation",
  RATIFICATION_OVERRIDE.gatesUnmetAtAdoption[0].startsWith("30-day cooling-off"), true)

// The decision does not unblock v11.1 — the moratorium was always the binding limb.
eq("shortening the cooling-off does not clear the moratorium",
  amendmentState(new Date("2026-09-01T00:00:00Z")).gates.find((g) => g.id === "moratorium")?.met, false)
eq("the moratorium still binds the day before it expires",
  amendmentState(new Date("2026-11-14T00:00:00Z")).blockedBy, `${V11_1_AMENDMENT.moratoriumDays}-day redesign moratorium`)

// ── v11.4 — the rate limit, split from the wait ──────────────────────────────
console.log("\nConstitution v11.4 — redesign budget")

eq("four discretionary redesigns per rolling year", GOVERNANCE_PERIODS.redesignsPerRollingYear, 4)
eq("spacing and latency stay at the ceiling", GOVERNANCE_PERIODS.redesignMoratoriumDays, MAX_GOVERNANCE_PERIOD_DAYS)
// The budget is NOT a waiting period, so it is deliberately exempt from the day ceiling.
// Asserting that explicitly stops a future reader "fixing" it down to 7.
// Widened to number: TS narrows both to literals and calls the comparison unintentional,
// which is exactly the assertion — the budget is a COUNT and must not be confused with,
// or "corrected" down to, the day ceiling.
eq("the budget is a count, not a period, and is not the day ceiling",
  (GOVERNANCE_PERIODS.redesignsPerRollingYear as number) > 0
  && (GOVERNANCE_PERIODS.redesignsPerRollingYear as number) !== (MAX_GOVERNANCE_PERIOD_DAYS as number), true)

// Every non-consuming ledger entry must ARGUE its exemption. An unexplained zero is how a
// budget quietly stops binding.
for (const e of REDESIGN_LEDGER) {
  eq(`ledger ${e.version} ${e.on} states an exemption when it does not consume a slot`,
    e.consumesSlot ? true : Boolean(e.exemption), true)
}
const atToday = redesignBudget(new Date("2026-08-19T00:00:00Z"))
eq("two slots consumed to date (v11.0 and v11.1)", atToday.consumed, 2)
eq("two slots remain", atToday.remaining, 2)
eq("spacing blocks a further redesign today", [atToday.spacingMet, atToday.blockedBy], [false, "minimum spacing"])
eq("the next redesign is permitted one week after the last", atToday.nextPermittedOn, "2026-08-26")
// Rolling, not calendar: v11.0 (17 Aug 2026) must age out during Aug 2027, not on 1 Jan.
eq("the window rolls — v11.0 still counts on 31 Dec 2026",
  redesignBudget(new Date("2026-12-31T00:00:00Z")).consumed, 2)
// Both boundaries pinned. v11.0 (17 Aug 2026) ages out first; v11.1 (19 Aug 2026) is
// exactly 365 days old on 19 Aug 2027 and has aged out by then, not on it.
eq("the window rolls — v11.0 aged out, v11.1 still counts on 18 Aug 2027",
  redesignBudget(new Date("2027-08-18T00:00:00Z")).consumed, 1)
eq("the window rolls — both aged out on 19 Aug 2027",
  redesignBudget(new Date("2027-08-19T00:00:00Z")).consumed, 0)
// Procedural amendments are free by design. Pinned so the gap stays visible rather than
// being discovered later as a surprise.
eq("v11.2, v11.3 and v11.4 consumed no slots",
  REDESIGN_LEDGER.filter((e) => ["11.2", "11.3", "11.4"].includes(e.version)).every((e) => !e.consumesSlot), true)

// ── Summary ───────────────────────────────────────────────────────────────────
console.log(`\n${"─".repeat(54)}`)
if (failures === 0) { console.log(`  All ${passes} checks passed. Portfolio spec is the single source ✓`); process.exit(0) }
else { console.error(`  ${failures} check(s) failed, ${passes} passed — a rule number has drifted from lib/portfolio-spec.ts.`); process.exit(1) }
