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
import { ATLAS_SPEC, SBR_SPEC } from "../lib/portfolio-spec"
import { TICKER_TARGETS, HARD_THRESHOLDS, COMBINED_TECH_RULE, DCA_PARAMS } from "../lib/constants"
import { LOOKTHROUGH_SECTOR_CAPS } from "../lib/look-through"
import { CORE_DEFAULTS } from "../lib/core-holdings"
import { SILICON_BRICK_ROAD as SBR, ATLAS_CORE } from "../lib/constitutions"
import { grossEstateTax, nraEstateTax, NRA_UNIFIED_CREDIT_USD } from "../lib/us-estate-tax"
import { OPERATING_ASSUMPTIONS } from "../lib/constants"
import {
  ATLAS_SPEC_V11_1, V11_1_AMENDMENT, V11_1_TARGET_DELTAS, V11_1_ADMITTED_TICKERS,
  V11_1_SLEEVE_ALIASES, AMENDMENT_STATUS, amendmentState, amendmentAdditionsInForce,
} from "../lib/pending-amendment"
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
    ({VWRA:"IE00BK5BQT80",SMH:"IE00BMC38736",VFEM:"IE00B3VVMM84",MMLP:"IE00BKPTXQ89"} as Record<string,string>)[f.ticker] ?? null,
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

// ── Pending amendment (v11.1) — the separation must hold ─────────────────────
// The draft's own closing line is the specification: "No figure in this document changes
// any threshold, band, floor or cap in the application until ratified under Article VI."
// These checks make that mechanically true rather than merely intended.
console.log("\nPending amendment v11.1 — proposal, not policy")

// 1. The in-force spec is still v11.0's. If a v11.1 target ever reaches ATLAS_SPEC without
//    a ratification, these fail — which is the whole point of the file.
eq("in-force constitution is v11.0", ATLAS_CORE.version, "11.0")
eq("amendment is unratified", [AMENDMENT_STATUS, V11_1_AMENDMENT.ratifiedOn], ["draft", null])
eq("amendment additions are NOT in force", amendmentAdditionsInForce(), false)
for (const d of V11_1_TARGET_DELTAS) {
  if (d.to === d.from || d.fromTicker === null) continue // unchanged, or a sleeve that does not exist yet
  eq(`live target ${d.fromTicker} is v11.0's ${d.from}, not v11.1's ${d.to}`,
    TICKER_TARGETS[d.fromTicker] ?? 0, d.from)
}

// 2. The delta table cannot misdescribe the constitution it claims to amend. Every `from`
//    is pinned to the live spec, so an edit to either side is caught here and not in a
//    document a human reads six months later.
for (const d of V11_1_TARGET_DELTAS) {
  if (d.fromTicker === null) { eq(`delta ${d.ticker} is a new sleeve, weighted 0 today`, d.from, 0); continue }
  const live = ATLAS_SPEC.funds.find((f) => f.ticker === d.fromTicker)
  eq(`delta ${d.fromTicker} from-weight matches live spec`, live?.target ?? 0, d.from)
}
// Every sleeve the live constitution governs must appear in the delta table — otherwise a
// v11.0 position could be dropped by omission rather than by a written decision.
eq("delta table covers every live sleeve",
  ATLAS_SPEC.funds.map((f) => f.ticker).filter((t) => !V11_1_TARGET_DELTAS.some((d) => d.fromTicker === t)), [])

// 3. The proposal must be arithmetically whole — a target set that does not sum to 100
//    is not a portfolio.
eq("v11.1 targets sum to 100", Math.round(ATLAS_SPEC_V11_1.funds.reduce((s, f) => s + f.target, 0) * 10) / 10, 100)
eq("v11.1 SMH + VFEM sit exactly on the combined soft ceiling",
  ATLAS_SPEC_V11_1.funds.filter((f) => (ATLAS_SPEC_V11_1.combinedTech.tickers as readonly string[]).includes(f.ticker)).reduce((s, f) => s + f.target, 0),
  ATLAS_SPEC_V11_1.combinedTech.soft)

// 4. Band geometry. A soft band that escapes its own hard floor or cap is incoherent — the
//    sleeve would sit inside its comfortable range while breaching a hard bound. As filed,
//    FWRA and SMH both did; both were clipped on the owner's direction (BAND_RESOLUTION_RULE).
//    Every row must now be sound, and any future row that is not must carry a recorded
//    defect rather than passing quietly.
for (const f of ATLAS_SPEC_V11_1.funds) {
  const escapesFloor = f.hardFloor !== null && f.target - f.band < f.hardFloor
  const escapesCap = f.hardCap !== null && f.target + f.band > f.hardCap
  eq(`v11.1 ${f.ticker} soft band sits inside its own hard floor and cap`, [escapesFloor, escapesCap], [false, false])
  eq(`v11.1 ${f.ticker} band geometry is either sound or recorded as a defect`,
    (escapesFloor || escapesCap) ? Boolean(f.draftingDefect) : true, true)
}
// The clip is the ONLY repair applied: no hard bound moved, so the floors and caps must
// still be exactly those the draft was filed with.
eq("v11.1 hard bounds are unchanged by the band correction",
  ATLAS_SPEC_V11_1.funds.map((f) => [f.ticker, f.hardFloor, f.hardCap]),
  [["FWRA",55,70],["SMH",8,18],["VFEM",6,18],["BTC",2,8],["V",null,6],["DBMF",5,15]])
eq("the corrected bands are the widest that fit, and strictly tighter than those filed",
  [ATLAS_SPEC_V11_1.funds.find((f) => f.ticker === "FWRA")?.band, ATLAS_SPEC_V11_1.funds.find((f) => f.ticker === "SMH")?.band],
  [2.4, 2])
eq("both corrections are recorded rather than silently applied",
  ATLAS_SPEC_V11_1.funds.filter((f) => f.resolvedDefect).map((f) => f.ticker), ["FWRA", "SMH"])
eq("the band correction is on the amendment record", V11_1_AMENDMENT.corrections.length, 1)
eq("band consistency now reads as a MET gate",
  amendmentState(new Date("2027-01-01T00:00:00Z")).gates.find((g) => g.id === "drafting")?.met, true)

// 5. Article VI gates. Neither limb has cleared on the evidence date, and the moratorium —
//    not the cooling-off — is what actually binds.
const atFiling = amendmentState(new Date(`${V11_1_AMENDMENT.evidenceFiledOn}T00:00:00Z`))
eq("not adoptable on the filing date", atFiling.adoptable, false)
eq("cooling-off is unmet on the filing date", atFiling.gates.find((g) => g.id === "cooling-off")?.met, false)
eq("the binding constraint is the gate that clears LAST", atFiling.blockedBy, "90-day redesign moratorium")
eq("moratorium is unmet on the filing date", atFiling.gates.find((g) => g.id === "moratorium")?.met, false)
const afterCooling = amendmentState(new Date("2026-09-18T00:00:00Z"))
eq("cooling-off clears the day after its expiry", afterCooling.gates.find((g) => g.id === "cooling-off")?.met, true)
eq("the moratorium still binds after the cooling-off clears", afterCooling.gates.find((g) => g.id === "moratorium")?.met, false)
eq("the moratorium is the binding constraint", afterCooling.blockedBy, "90-day redesign moratorium")
eq("still not adoptable after both dates pass, absent ratification",
  amendmentState(new Date("2026-11-16T00:00:00Z")).adoptable, false)

// 6. Identity is recognised now; GOVERNANCE waits. FWRA and DBMF must resolve to themselves
//    and must NOT be swept into the estate-tax base — Irish and Luxembourg domicile is a fact
//    about the instrument, not a rule awaiting adoption. But neither is in the governed
//    universe, and FWRA does not yet fold into the VWRA sleeve.
for (const t of V11_1_ADMITTED_TICKERS) {
  eq(`${t} is not US-sited`, isUsSited(t), false)
  eq(`${t} is classified for look-through`, [t in FUND_COMPANY_WEIGHTS, t in FUND_SECTOR_WEIGHTS, t in FUND_GEO_WEIGHTS], [true, true, true])
  eq(`${t} is NOT in the governed universe before ratification`, GOVERNANCE_UNIVERSE.has(t), false)
}
eq("FWRA does NOT fold into the VWRA sleeve before ratification", economicSleeveTicker("FWRA"), "FWRA")
eq("FWRA would fold into VWRA on ratification", V11_1_SLEEVE_ALIASES.FWRA, "VWRA")
eq("FWRA mirrors VWRA's composition", FUND_SECTOR_WEIGHTS.FWRA, FUND_SECTOR_WEIGHTS.VWRA)
// DBMF and DBMFE are DIFFERENT share classes (different ISINs, venues and currencies), so
// they must stay distinct instruments — aliasing them would let a legacy Atlas DBMFE row
// silently satisfy the proposed trend sleeve.
eq("DBMF and DBMFE are not aliased to each other",
  [economicSleeveTicker("DBMF"), economicSleeveTicker("DBMFE")], ["DBMF", "DBMFE"])
eq("v11.1 identities", ATLAS_SPEC_V11_1.funds.map((f) => [f.ticker, f.isin ?? null, f.cusip ?? null]), [
  ["FWRA","IE000716YHJ7",null],["SMH","IE00BMC38736",null],["VFEM","IE00B3VVMM84",null],
  ["BTC",null,"46438F101"],["V",null,"92826C839"],["DBMF","LU2951555585",null],
])
// MMLP is retired BY the proposal, so it must not appear in it — and must still be governed
// today, since it holds a live 4% target under v11.0.
eq("MMLP is absent from the v11.1 target set", ATLAS_SPEC_V11_1.funds.some((f) => f.ticker === "MMLP"), false)
eq("MMLP is still governed under v11.0", GOVERNANCE_UNIVERSE.has("MMLP"), true)

// ── Summary ───────────────────────────────────────────────────────────────────
console.log(`\n${"─".repeat(54)}`)
if (failures === 0) { console.log(`  All ${passes} checks passed. Portfolio spec is the single source ✓`); process.exit(0) }
else { console.error(`  ${failures} check(s) failed, ${passes} passed — a rule number has drifted from lib/portfolio-spec.ts.`); process.exit(1) }
