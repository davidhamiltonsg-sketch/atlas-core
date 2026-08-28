// ─────────────────────────────────────────────────────────────────────────────
// Atlas Universe — per-user Constitution registry.
//
// Atlas Core hosts more than one investment constitution. Which one a user sees is
// decided by WHO LOGS IN. David → Atlas Core (2045 retirement). Dami → Silicon Brick
// Road (flexible medium-term investment). Each constitution is config-as-data here, so the app can
// render a completely different governed portfolio without forking the codebase.
//
// David's Atlas Core keeps its bespoke engine (lib/next-best-move.ts, lib/constants.ts);
// this registry drives the Silicon Brick Road experience end-to-end (lib/sbr-engine.ts).
//
// The SBR rule NUMBERS below are DERIVED from the single source in lib/portfolio-spec.ts
// (SBR_SPEC); this file only adds the plain-English presentation (names, roles, colours,
// notes, phase copy). scripts/check-spec.ts asserts the derivation, so a rule value here
// can never drift from the spec / engine / served doc.
// ─────────────────────────────────────────────────────────────────────────────

import { ATLAS_SPEC, SBR_SPEC, GOVERNANCE_PERIODS, MAX_GOVERNANCE_PERIOD_DAYS } from "@/lib/portfolio-spec"

export type ConstitutionId = "atlas-core" | "silicon-brick-road"

export interface ConstitutionFund {
  ticker: string
  name: string
  role: string
  target: number          // % of portfolio
  rangeLow: number        // comfortable range low
  rangeHigh: number       // comfortable range high
  hardCap: number | null  // outer limit that triggers mandatory action (null = floor-only)
  floor?: number          // required allocation floor — below this, contributions redirect here
  color: string
  note?: string
}

export interface ConstitutionPhase {
  key: string
  label: string
  range: string
  min: number             // portfolio value lower bound (inclusive)
  max: number | null      // upper bound (exclusive); null = open-ended
  selling: boolean
  body: string
  targets?: Record<string, number>  // redirect targets in this phase
}

export interface Constitution {
  id: ConstitutionId
  name: string
  shortName: string
  version: string
  updated: string
  motto?: string
  objective: string
  targetValue: number | null
  currency: "SGD" | "USD"
  monthlyContribution: number
  broker: string
  docPath: string                    // served from public/
  funds: ConstitutionFund[]
  combined?: { tickers: string[]; warning: number; hard: number; resume: number; label: string }
  totalEquityMaxPct?: number
  drawdownTriggerPct?: number
  skipAtHighPct: number
  phases?: ConstitutionPhase[]
  decisionLadder: { n: number; title: string; detail: string }[]
  rules: { category: string; title: string; description: string }[]
  scorecard?: { category: string; weight: number; assessed: string }[]
}

// Which constitution a user owns. Email-based so no schema migration is needed; add
// entries here as the Atlas Universe grows.
const CONSTITUTION_BY_EMAIL: Record<string, ConstitutionId> = {
  "dutszm@gmail.com": "silicon-brick-road",
  "admin@atlas.local": "atlas-core",
  "davidhamiltonsg@gmail.com": "atlas-core",
}

// The addresses above, for tooling that has to reject an unregistered one rather than let it
// fall through to the atlas-core default in constitutionIdForEmail (see scripts/admin-reset.ts).
export const REGISTERED_CONSTITUTION_EMAILS = Object.keys(CONSTITUTION_BY_EMAIL)

// Accounts allowed to view every portfolio, not just their own. Atlas Core stays their
// home portfolio; the topbar switcher lets them read SBR without owning it.
const CROSS_VIEW_EMAILS = new Set(["admin@atlas.local", "davidhamiltonsg@gmail.com"])

export function canViewAllPortfolios(email: string | undefined | null, role?: string): boolean {
  if (role === "admin") return true
  if (!email) return false
  return CROSS_VIEW_EMAILS.has(email.trim().toLowerCase())
}

export function constitutionIdForEmail(email: string | undefined | null): ConstitutionId {
  if (!email) return "atlas-core"
  return CONSTITUTION_BY_EMAIL[email.trim().toLowerCase()] ?? "atlas-core"
}

// ─── Atlas Core (David) — light registry entry; the full engine lives in lib/constants.ts ──
export const ATLAS_CORE: Constitution = {
  id: "atlas-core",
  name: "Atlas Core — Investment Constitution",
  shortName: "Atlas Core",
  version: "11.4",
  updated: "2026-08",
  motto: "Disciplina Supra Praedictio",
  objective: "A long-term retirement portfolio targeting 2045. Its job is to grow wealth by following a fixed set of rules instead of feelings, headlines, or random ideas. Not for trading or gambling — for staying invested until 2045 and letting compounding do the work.",
  targetValue: null,
  currency: "USD",
  monthlyContribution: 3000,
  broker: "IBKR Singapore",
  docPath: "/downloads/atlas-core-constitution-v11.4.html",
  funds: ATLAS_SPEC.funds.map((f) => ({
    ticker: f.ticker,
    name: ({ VWRA: "FTSE All-World core — FWRA (accumulating) + VWRA (held)", SMH: "VanEck Semiconductor UCITS ETF", VFEM: "Vanguard FTSE Emerging Markets UCITS ETF (USD Dist)", BTC: "Bitcoin sleeve — IBIT", V: "Visa Inc. Class A", DBMF: "iMGP DBi Managed Futures UCITS ETF" } as Record<string,string>)[f.ticker] ?? f.ticker,
    role: ({ VWRA: "The broad global equity core. FWRA and VWRA track the same FTSE All-World index and are governed as ONE sleeve; new money buys FWRA at 0.15%, and the held VWRA line is never sold to force the switch.", SMH: "Secular semiconductor tilt, trimmed to 10% by v11.1 on estate-exposure and look-through grounds — the risk effect of the trim alone is close to cosmetic.", VFEM: "Dedicated EM growth and currency-cycle exposure beyond the core's cap-weighted allocation — VFEM, not legacy VWO.", BTC: "IBIT is the approved vehicle; GBTC counts with it during migration.", V: "The single bounded single-stock exception — never bought above target; a hard review fires past 6%. Earns its slot at 0.68 correlation to the core, not through stock-picking.", DBMF: "The managed-futures diversifier and the only sleeve that is not equity beta. Carries 86% of v11.1's volatility reduction and 72% of its drawdown improvement. Held for low correlation sustained through drawdowns — never sold on underperformance." } as Record<string,string>)[f.ticker] ?? "",
    target: f.target, rangeLow: f.target - f.band, rangeHigh: f.target + f.band,
    hardCap: f.hardCap, ...(f.hardFloor !== null && f.hardFloor !== undefined ? { floor: f.hardFloor } : {}),
    color: ({ VWRA: "#7c3aed", SMH: "#c026d3", VFEM: "#8b5cf6", BTC: "#f59e0b", V: "#db2777", DBMF: "#10b981" } as Record<string,string>)[f.ticker] ?? "#64748b",
  })),
  combined: { tickers: [...ATLAS_SPEC.combinedTech.tickers], warning: ATLAS_SPEC.combinedTech.soft, hard: ATLAS_SPEC.combinedTech.hard, resume: ATLAS_SPEC.combinedTech.hard, label: "Combined SMH + VFEM ceiling" },
  skipAtHighPct: 3,
  decisionLadder: [],
  rules: [
    { category: "Authority", title: "The written constitution controls", description: "Atlas v11.4 governs. The app implements its thresholds and contribution-first decision process; any disagreement must be resolved in favour of the written constitution." },
    { category: "Amendments", title: `No governance waiting period may exceed ${MAX_GOVERNANCE_PERIOD_DAYS} days`, description: `Owner instruction, 19 August 2026: any change to the constitution, or to a band, cap or target, waits at most ${MAX_GOVERNANCE_PERIOD_DAYS} days — "nimble but adequate to reduce emotional decision making". This is written as a ceiling rather than applied by hand, so no future period can quietly reintroduce a long wait: the contract check fails if any governance period exceeds it. v11.2 brought the cooling-off to ${GOVERNANCE_PERIODS.coolingOffDays} days; v11.3 brings the redesign moratorium from 90 to ${GOVERNANCE_PERIODS.redesignMoratoriumDays}. The 72-hour wait before an unscheduled sale was already inside the ceiling and is unchanged.` },
    { category: "Amendments", title: `At most ${GOVERNANCE_PERIODS.redesignsPerRollingYear} discretionary redesigns in any rolling year`, description: `v11.4 separates two controls the old 90-day moratorium was running through one dial. LATENCY and SPACING stay at ${GOVERNANCE_PERIODS.redesignMoratoriumDays} days — never wait longer than a week to act on a decided change, and never make two redesigns closer than a week apart. RATE is now explicit: at most ${GOVERNANCE_PERIODS.redesignsPerRollingYear} discretionary changes to a target weight, band or hard cap in any rolling 12 months. Four matches both the old moratorium's effective rate and the Quarterly Review cadence this document already runs on — one discretionary redesign per quarterly review. The window is ROLLING, not calendar: a calendar reset would permit four in December and four in January, which is the burst the rule exists to prevent.` },
    { category: "Amendments", title: "A budget is not a waiting period, and the two cannot both be capped", description: `The ${MAX_GOVERNANCE_PERIOD_DAYS}-day ceiling governs how long you WAIT. The rolling-year budget governs how OFTEN you act. They are different axes, which is why the ceiling does not apply to the budget — and it is also why "never wait more than ${MAX_GOVERNANCE_PERIOD_DAYS} days" and "a bounded number of changes per year" cannot both hold absolutely. When the budget is exhausted you are not waiting; you are stopped until a slot ages out, which may be months. That is the accepted price of bounding frequency at all. Nothing weaker than a real stop would bound it.` },
    { category: "Amendments", title: "What consumes a slot, and what does not", description: `A slot is consumed by a DISCRETIONARY change to a target weight, band or hard cap. Free, on the same scope the moratorium always had: rule-mandated trims, migrations and cycle-overlay adjustments — the governance working rather than the owner redesigning. Also free, made explicit by v11.4: a correction that removes an internal contradiction and moves the rule strictly tighter, because repairing a defect is not a redesign and charging for it would discourage the repair. And a procedural amendment that changes Article VI itself while touching no target, band or cap. That last exemption is a KNOWN GAP, left visible rather than hidden: v11.2, v11.3 and v11.4 each cost nothing, so the amendment rules can still be rewritten without ever spending a slot. Closing it means charging procedural amendments a slot, or giving them a separate small budget.` },
    { category: "Amendments", title: "Shortening a waiting period does not reach backwards", description: "Every amendment is judged against the cooling-off in force when its written evidence was filed, not the current one. v11.1 was filed under the 30-day rule and remains measured against it. Without this, cutting the period would silently re-answer every past compliance question — the v11.1 override would shrink from 29 days early to 6 days early because a later meeting changed a number, and no one would have decided that it should." },
    { category: "Amendments", title: "Article VI is not entrenched — a known structural gap", description: `Because the cooling-off applies to allocation changes rather than to Article VI itself, a waiting period can be shortened with no waiting period and then used immediately. v11.2 and v11.3 both travelled that path legitimately. With the ceiling now at ${MAX_GOVERNANCE_PERIOD_DAYS} days the gap matters less in practice — there is little left to shorten — but it is unclosed, and it is the reason the ceiling itself could be raised again as quickly as it was lowered. Proposed fix for a future review: require any amendment to Article VI to observe the LONGER of the outgoing and incoming period, so a reduction can never take effect faster than the rule it replaces.` },
    { category: "Authority", title: "v11.1 was adopted by owner override of Article VI", description: "v11.1 took effect on 19 August 2026 with two Article VI preconditions unmet: the 30-day cooling-off, which would have cleared 17 September 2026, and the 90-day redesign moratorium, which would have cleared 15 November 2026. No route through the constitution permitted earlier adoption — the cooling-off's only written exception is a legal or operational emergency making delay unsafe, and the 90-day limb has no documented-trigger escape at all. The owner directed adoption regardless, which is their right over their own document. It is recorded as an override rather than as compliance because a governance system that cannot tell the two apart is worth nothing." },
    { category: "Portfolio construction", title: "A broad core with bounded return sleeves", description: "Target FTSE All-World core 57.4% (FWRA accumulating, VWRA held), SMH 10%, VFEM 12%, Bitcoin through IBIT 5.6%, Visa 5% and managed futures 10%. Personal SGD liquidity is maintained outside Atlas." },
    { category: "Legacy migration", title: "History stays with the original instrument", description: "VT, VWO, QQQM, US-listed SMH, GBTC, the v11-retired EQAC and DBMFE, and the v11.1-retired MMLP remain visible until authoritative sale settlement. Never rename them or transfer their cost basis. Settled proceeds enter the DCA cash bank before replacement purchases." },
    { category: "Legacy migration", title: "US-sited exposure has an estate-tax review trigger", description: "US-sited legacy instruments (VT, VWO, QQQM, US-listed SMH, GBTC) carry US estate-tax exposure that Irish-domiciled UCITS funds do not. The nonresident-alien exemption is a fixed USD 60,000 in aggregate — above it, the entire US-sited estate is taxable, not just the excess. At USD 45,000 (75% of the exemption), the compliance page raises a watch. At USD 54,000 (90% of the exemption), it escalates to a mandatory review — migration to the equivalent UCITS line is expected but must be confirmed with a qualified adviser first, not executed automatically. The 90% threshold sits below the exemption itself, leaving a buffer for market moves and review lag." },
    { category: "Contributions", title: "Repair drift with new money", description: "Route each contribution to the furthest-underweight eligible holding. Buy whole shares after commission and FX; unused cash carries in Atlas's separate DCA bank." },
    { category: "Contributions", title: "The rebalancing rule, written down", description: "If the FTSE All-World core sleeve (FWRA + VWRA combined) breaches 55% or 70% of the portfolio, steer it back toward 57.4% at the next monthly contribution or the quarterly review, whichever comes first. Drift is repaired with new money; a market fall alone never forces a sale. Above the cap this means additions pause — it never means selling the held VWRA line, which would realise a capital-gains event the fee saving does not justify." },
    { category: "Portfolio construction", title: "Bitcoin keeps a 2% minimum; SMH an 8% floor; managed futures a 5% floor", description: "BTC holds a 2% hard floor, SMH an 8% hard floor and DBMF a 5% hard floor as deliberate conviction positions. The trend floor exists because letting that sleeve drift toward zero would quietly undo v11.1 itself. Below the floor, contributions top the sleeve back up; above the cap, additions pause. Removing either sleeve requires a written amendment, not quiet attrition during a drawdown." },
    { category: "Portfolio construction", title: "The SMH + VFEM overlap is known and bounded", description: "SMH and VFEM carry a measured 0.74 correlation on synchronized weekly closes — the highest satellite pair in the book. Combined exposure is watched at 22% and hard-capped at 30%. Above the cap, additions to either sleeve pause; existing positions are never sold to force compliance." },
    { category: "Portfolio construction", title: "Visa is a bounded single-stock exception", description: "Visa is the first individual company Atlas Core has ever held directly — a deliberate, bounded exception, not a change in philosophy toward stock-picking. It is never purchased above its 5% target (contribution-first routing only buys underweight sleeves), any weight above 6% triggers a hard documented review, its exit test is a positive thesis-break finding, and its permanent US-situs estate-tax weight is a known, accepted feature." },
    { category: "Look-through", title: "Measure underlying concentration", description: "Combine repeated company, country, technology and semiconductor exposure across funds. Stale data block concentration-led trades until refreshed." },
    { category: "Crash behaviour", title: "A drawdown is not a sell rule", description: "Continue contributions when personal liquidity is secure. Do not borrow, use margin or panic sell. Wait 72 hours before an unscheduled trade." },
    { category: "Portfolio construction", title: "Bitcoin's hard cap flexes with the halving cycle", description: "The 5.6% target and 4.1–7.1% soft band never change. Only the hard cap moves with the cycle: 10% in the post-halving bull window (12–24 months after a halving), 8% in normal conditions, and 6% if Bitcoin is down 50% or more from its post-halving cycle high. Where the time-based phase and a real drawdown disagree, the more conservative (lower) cap always applies." },
    { category: "Exit criteria", title: "A conviction position is sold only when its thesis is broken", description: "SMH, VFEM, the managed-futures sleeve, the Bitcoin sleeve and Visa each have a specific, written test for exit — a paper loss, a headline or short-term underperformance is never sufficient on its own. Absent a documented thesis-break finding logged before any sale, every position is held or accumulated toward target." },
    { category: "Behaviour and liquidity", title: "The external SGD reserve has a fixed floor", description: "SGD 10,000, held at all times outside Atlas Core, is the standing minimum external reserve — deliberately flat rather than scaled, re-verified at every Quarterly Review. Falling below it is itself an Amber-state trigger, independent of income status." },
    { category: "Behaviour and liquidity", title: "The crisis-resilience trade-off is conscious", description: "v10.7's DBMFE sleeve cushioned crises better than v11.0's mix — real synchronized data puts v11.0 at ~16.3% calm volatility versus ~13.3% before. v11.0 is adopted anyway because it wins on expected return, weight concentration and full-cycle risk-adjusted return. A trade of crisis cushioning for expected compounding, made deliberately — not discovered after the fact." },
    { category: "Behaviour and liquidity", title: "Why there is no internal cash sleeve", description: "Atlas holds no dedicated cash or T-bill position — the external SGD reserve is the shock buffer, and Atlas itself stays fully invested at all times. Idle cash inside a 2045-horizon accumulation vehicle costs more in foregone compounding than the liquidity risk it would offset. During a drawdown, scheduled contributions still route to whichever sleeve is furthest below target; there is no separate buffer to deploy because none is held." },
    { category: "Exit criteria", title: "The trend sleeve is sold only on a written finding of correlation, wrapper or strategy failure", description: "DBMF is held for one measurable property: low correlation to the equity core, sustained through drawdowns. It is sold only on a written finding that the property has failed — rolling three-year correlation to the core above 0.50 (or above 0.60 measured on weeks the core fell) sustained across two consecutive Annual Reviews; swap counterparty concentration, tracking divergence beyond 300bp annualised from the US-listed sibling, or fund assets below EUR 50m; or the manager abandoning the replication approach. A prolonged equity melt-up in which trend lags badly is explicitly NOT an exit trigger — that regime is the documented, tested cost of holding the sleeve." },
    { category: "Portfolio construction", title: "The trend sleeve's constraint is liquidity, not size", description: "The UCITS wrapper has been live since March 2025, holds roughly USD 117m, and is swap-based. Its London line (DBMG) averages about USD 317k of daily volume and its Paris line (DBMF) about USD 491k, against roughly USD 41m daily for the US-listed sibling. The 15% hard cap bounds the wrapper, not the strategy. Orders are worked with a limit and never sent at market, and the quote convention and currency of whichever line is used must be confirmed against a live two-sided market before any order." },
    { category: "Amendments", title: "Evidence before change", description: `Material allocation changes require a written case, versioned decision minute and ${GOVERNANCE_PERIODS.coolingOffDays}-day cooling-off period unless a legal or operational emergency makes delay unsafe. The period was reduced from 30 days to ${GOVERNANCE_PERIODS.coolingOffDays} by the governance meeting of 19 August 2026 (v11.2), across both constitutions. Shortening the wait does not weaken the evidence requirement: a written case and a versioned decision minute are still required, and neither is satisfied by recent performance, fear or a persuasive forecast.` },
    { category: "Amendments", title: "Redesign moratorium", description: "No change to a target weight, band or hard cap within 90 days of the last such change. No full structural redesign more than once per calendar year without a documented trigger — a genuine life change, horizon change, liquidity need, risk-tolerance change, or a sustained income change greater than 15% held 12 or more consecutive months. Rule-mandated trims, migrations and the Bitcoin cycle-overlay's own adjustments are exempt — this throttles discretionary redesign, not governance mechanics." },
  ],
}

// ─── Silicon Brick Road (Dami) — full config, drives the whole SBR experience ──────────

// Presentation only — plain-English names, roles, colours, notes. Rule numbers (target,
// range, cap, floor) come from SBR_SPEC.funds, merged in below.
const SBR_PRESENTATION: Record<string, { name: string; role: string; color: string; note?: string }> = {
  VWRA: { name: "Vanguard FTSE All-World UCITS ETF (Acc)", role: "The simple global core — most of the portfolio", color: "#38bdf8" },
  EQAC: { name: "Invesco EQQQ Nasdaq-100 UCITS ETF Acc", role: "A small Nasdaq-100 growth tilt", color: "#2563eb" },
  SMH: { name: "VanEck Semiconductor UCITS ETF", role: "A bounded semiconductor satellite", color: "#818cf8" },
  BTC: { name: "Bitcoin sleeve", role: "A capped asymmetric return sleeve with a 2% minimum conviction floor", color: "#f59e0b" },
  DBMFE: { name: "iMGP DBi Managed Futures Fund R EUR UCITS ETF", role: "A Luxembourg UCITS managed-futures diversifier with a governed floor", color: "#0891b2" },
  A35: { name: "ABF Singapore Bond Index Fund", role: "The SGD anchor — Singapore government and quasi-government bonds in Dami's own currency", color: "#64748b" },
}

const SBR_FUNDS: ConstitutionFund[] = SBR_SPEC.funds.map((f) => ({
  ticker: f.ticker,
  name: SBR_PRESENTATION[f.ticker]?.name ?? f.ticker,
  role: SBR_PRESENTATION[f.ticker]?.role ?? "",
  target: f.target,
  rangeLow: f.rangeLow,
  rangeHigh: f.rangeHigh,
  hardCap: f.hardCap,
  ...(f.floor !== undefined ? { floor: f.floor } : {}),
  color: SBR_PRESENTATION[f.ticker]?.color ?? "#64748b",
  ...(SBR_PRESENTATION[f.ticker]?.note ? { note: SBR_PRESENTATION[f.ticker]!.note } : {}),
}))

// Phase copy is presentation; the value bounds (min/max) are derived from SBR_SPEC.phases by key.
const SBR_PHASE_COPY: Array<Omit<ConstitutionPhase, "min" | "max">> = [
  { key: "GROWTH", label: "Flexible growth", range: "No fixed end date", selling: false, body: "Remain in growth mode until Dami records a genuine SGD use, amount and date. Market falls alone do not create an exit date.", targets: Object.fromEntries(SBR_SPEC.funds.map(f => [f.ticker, f.target])) },
]

const SBR_PHASES: ConstitutionPhase[] = SBR_PHASE_COPY.map((p) => {
  const spec = SBR_SPEC.phases.find((x) => x.key === p.key)
  if (!spec) throw new Error(`SBR phase ${p.key} missing from SBR_SPEC`)
  return { ...p, min: spec.min, max: spec.max }
})

export const SILICON_BRICK_ROAD: Constitution = {
  id: "silicon-brick-road",
  name: "Silicon Brick Road — Investment Constitution",
  shortName: "Silicon Brick Road",
  version: "10.6",
  updated: "2026-07",
  motto: "Discipline Over Prediction",
  objective: "Grow medium-term wealth through a simple global portfolio with no required end date. A future spending need must be written down before de-risking begins.",
  targetValue: null,
  currency: SBR_SPEC.currency,
  monthlyContribution: SBR_SPEC.monthlyContribution,
  broker: "IBKR Singapore",
  docPath: "/downloads/silicon-brick-road-constitution-v10.6.html",
  funds: SBR_FUNDS,
  combined: { tickers: [...SBR_SPEC.combined.tickers], warning: SBR_SPEC.combined.warning, hard: SBR_SPEC.combined.hard, resume: SBR_SPEC.combined.resume, label: "Combined EQAC + SMH ceiling" },
  totalEquityMaxPct: SBR_SPEC.totalEquityMaxPct,
  drawdownTriggerPct: SBR_SPEC.drawdownTriggerPct,
  skipAtHighPct: SBR_SPEC.skipAtHighPct,
  phases: SBR_PHASES,
  decisionLadder: [
    { n: 1, title: "Is any holding above a hard cap or below a required floor?", detail: "Pause additions to the breached holding. Route new cash to the furthest-underweight eligible core or reserve. Document a correction; do not sell automatically." },
    { n: 2, title: `Is EQAC plus SMH above ${SBR_SPEC.combined.hard}%?`, detail: "Pause both satellites and direct new contributions to the furthest-underweight eligible holding until the combined allocation is back within the mandate." },
    { n: 3, title: "Is look-through data stale or a concentration trigger active?", detail: "Refresh the source data. Warn after 35 days and block concentration-led trades after 75 days. A confirmed trigger pauses the overlapping satellite; it does not force a sale." },
    { n: 4, title: "Has Dami recorded a real SGD use, amount and date?", detail: "If no, remain in flexible growth mode. If yes, write a liability-matching transition plan before changing risk." },
    { n: 5, title: "Is a fund below its soft band?", detail: "Put the available whole-share contribution into the furthest-underweight eligible fund. Carry unused cash in SBR's separate DCA bank." },
    { n: 6, title: "None of the above — the portfolio is on mandate.", detail: "Continue the monthly contribution. Do not trade merely because markets moved or a forecast changed." },
  ],
  rules: [
    { category: "The Ground Rules", title: "Flexible medium-term growth", description: "SBR has no fixed end date or pre-assigned spending purpose. It remains in growth mode until Dami writes down a genuine use, SGD amount and date." },
    { category: "How to Split Your Money", title: "One broad core, four bounded sleeves and an SGD anchor", description: "Target VWRA 65%, EQAC 10%, SMH 5%, Bitcoin 5%, DBMFE managed futures 10% and A35 Singapore bonds 5%. Approved funds are identified by immutable instrument identity, not ticker alone." },
    { category: "Keeping Things in Balance", title: "Use contributions before selling", description: "Route each contribution to the furthest-underweight eligible holding. Soft bands guide new cash; hard caps require a documented correction. Market falls alone never force a sale." },
    { category: "Keeping Things in Balance", title: "The rebalancing rule, written down", description: "If VWRA rises above 70% or falls below 60% of the portfolio, direct the following monthly contributions toward VWRA (or away from it) until it is back around its 65% target. Repair drift with new money, never with panic selling." },
    { category: "Keeping Things in Balance", title: "Bitcoin keeps a 2% minimum", description: "Bitcoin holds a 2% floor as a minimum conviction position. If it drifts below 2%, contributions top it back up; above 8%, additions pause. If the conviction ever goes, the right move is a written amendment to remove the sleeve, not quiet neglect." },
    { category: "Regular Investing", title: "Whole shares and the DCA cash bank", description: "Buy whole shares after reserving commission and FX. Unused contribution cash carries forward in SBR's separate SGD bank and is never treated as invested." },
    { category: "What You Actually Own", title: "Look through every fund", description: "Combine repeated exposure across VWRA, EQAC, SMH and DBMFE. Data freshness and concentration limits govern additions to overlapping sleeves." },
    { category: "Portfolio construction", title: "Bitcoin's hard cap flexes with the halving cycle", description: "The 5% target and 3.75\u20136.25% soft band never change. Only the hard cap moves with the cycle: 10% in the post-halving bull window (12\u201324 months after a halving), 8% in normal conditions, and 6% if Bitcoin is down 50% or more from its post-halving cycle high. Where the time-based phase and a real drawdown disagree, the more conservative (lower) cap always applies." },
    { category: "Exit criteria", title: "A conviction position is sold only when its thesis is broken", description: "EQAC, SMH, the Bitcoin sleeve, DBMFE and A35 each have a specific, written test for exit \u2014 a paper loss, a headline or short-term underperformance is never sufficient on its own. A35's test is narrow: only a change in what the index actually holds, never ordinary yield or rate moves. Absent a documented thesis-break finding logged before any sale, every position is held or accumulated toward target." },
    { category: "Staying Disciplined", title: "Crash protocol", description: "A sharp correction is accepted risk. Continue contributions if personal liquidity is secure; do not borrow, use margin or panic sell. Wait 72 hours before an unscheduled sale." },
    { category: "Staying Disciplined", title: "A35 is not the emergency reserve", description: "A35 is an in-portfolio bond holding subject to market price and interest-rate risk \u2014 it can fall in value like any other position here. Dami's external SGD reserve is separate emergency liquidity held outside SBR and is not invested. Never treat A35, DBMFE or Bitcoin as emergency cash." },
    { category: "Future Spending", title: "Define the liability before de-risking", description: "Record the purpose, SGD amount, earliest and latest date, and flexibility after a market fall. Only then should required money transition toward suitable SGD-safe assets \u2014 on top of the standing 5% A35 sleeve, which exists from day one regardless of whether a liability has been declared." },
    { category: "Future Spending", title: "A35 is a standing anchor, not a liability-triggered buffer", description: "A35 is part of the canonical target from day one \u2014 a permanent SGD-denominated ballast against currency and rate risk, distinct from any future liability-driven de-risking. When a real SGD liability is recorded, additional funds move to SGD-safe assets on top of the standing A35 position; that incremental movement is governed separately from A35's baseline presence." },
    { category: "Changing the Rules", title: "Changes require evidence and cooling-off", description: `Material allocation changes need a written case and ${GOVERNANCE_PERIODS.coolingOffDays}-day cooling-off period, reduced from 30 days by the governance meeting of 19 August 2026. Recent performance, fear or a persuasive forecast is not sufficient evidence — that has not changed, and it is the part that does the work.` },
    { category: "Changing the Rules", title: "Bands are re-examined every year", description: "The wide VWRA band (60\u201370%) is a deliberate choice, not an accident. Each annual review re-examines every band against how the portfolio actually behaved; tightening them is a one-line amendment if drift proves troublesome." },
    { category: "Changing the Rules", title: "Redesign moratorium", description: "No change to a target weight, band or hard cap within 90 days of the last such change. No full structural redesign more than once per calendar year without a documented trigger \u2014 a genuine life change, horizon change, liquidity need, risk-tolerance change, or a sustained income change greater than 15% held 12 or more consecutive months. Rule-mandated trims, migrations and the Bitcoin cycle-overlay's own adjustments are exempt \u2014 this throttles discretionary redesign, not governance mechanics." },
  ],
  // Mirrors computeSbrHealth's real weights (lib/sbr-engine.ts) exactly — governance .25 +
  // risk .20 + allocation .15 + contribution/freshness .20 + behavioural .10 + liquidity
  // .10. The engine's "documentation" output field is not separately weighted; it mirrors
  // the same freshness score as contribution, so that content is folded into that line here.
  scorecard: [
    { category: "Governance compliance", weight: 25, assessed: "Monthly decision ladder followed; no undocumented trades or hard-limit breaches." },
    { category: "Risk management", weight: 20, assessed: "Holding, combined-satellite and look-through limits respected or a documented correction is active." },
    { category: "Allocation discipline", weight: 15, assessed: "Contribution routed to the furthest-underweight eligible holding." },
    { category: "Contribution & data freshness", weight: 20, assessed: "Contribution and DCA-bank carry-forward recorded accurately; trades, source data and exceptions are current." },
    { category: "Behavioural discipline", weight: 10, assessed: "No prediction-led trading; crash and 72-hour rules followed." },
    { category: "Liquidity and currency safety", weight: 10, assessed: "Personal SGD liquidity remains outside SBR; investment and FX risks are understood." },
  ],
}

export const CONSTITUTIONS: Record<ConstitutionId, Constitution> = {
  "atlas-core": ATLAS_CORE,
  "silicon-brick-road": SILICON_BRICK_ROAD,
}

export function getConstitution(id: ConstitutionId): Constitution {
  return CONSTITUTIONS[id]
}

export function constitutionForEmail(email: string | undefined | null): Constitution {
  return CONSTITUTIONS[constitutionIdForEmail(email)]
}
