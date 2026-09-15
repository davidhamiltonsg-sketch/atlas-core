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

import { ATLAS_SPEC, SBR_SPEC, GOVERNANCE_PERIODS, atlasStoredHardCapPct } from "@/lib/portfolio-spec"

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
  /** Held at its standing target weight but never a contribution destination — see
   *  lib/sbr-engine.ts's route(). */
  contributionsClosed?: boolean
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

// Small readers so a rule card can quote a governed number without a second copy of it
// appearing in prose. Each throws rather than defaulting: a card that silently renders "0%"
// because a sleeve was renamed is worse than a build that stops.
function atlasFundOrThrow(ticker: string) {
  const f = ATLAS_SPEC.funds.find((x) => x.ticker === ticker)
  if (!f) throw new Error(`Rule card references sleeve ${ticker}, which is not in the ratified spec.`)
  return f
}
const fundTarget = (ticker: string) => atlasFundOrThrow(ticker).target
const fundBand = (ticker: string) => `${atlasFundOrThrow(ticker).soft.low}–${atlasFundOrThrow(ticker).soft.high}`
const cycleCap = (phase: keyof typeof ATLAS_SPEC.bitcoinCycleCaps) => ATLAS_SPEC.bitcoinCycleCaps[phase]
const lookThrough = (key: "singleCompany" | "digital" | "semiconductor" | "us") =>
  key === "singleCompany" ? ATLAS_SPEC.singleCompany : ATLAS_SPEC.lookThroughSectors[key]

// ─── Atlas Core (David) — light registry entry; the full engine lives in lib/constants.ts ──
//
// Constitution v1.2, ratified 1 September 2026. Every NUMBER here derives from
// lib/portfolio-spec.ts, which reads them from the ratified document; this file adds only the
// plain-English presentation — names, roles, colours and the rule cards.
//
// The rule cards below were rewritten wholesale rather than edited. v1.2 is a standalone
// ratification with no amendment history to carry forward, so the v11 cards — which were
// largely ABOUT the v11 amendment lineage (the v11.1 override, the 7-day ceiling, the
// rolling-year redesign budget) — describe machinery that no longer exists. The record of
// that lineage moves to docs/superseded.md.
const ATLAS_PRESENTATION: Record<string, { name: string; role: string; color: string }> = {
  VWRA:  { name: "Vanguard FTSE All-World UCITS ETF (USD) Acc", color: "#7c3aed",
           role: "The broad global equity core — two thirds of the book, and the sleeve every other position is measured against." },
  SMHLN: { name: "VanEck Semiconductor UCITS ETF (SMH LN)", color: "#c026d3",
           role: "A bounded semiconductor tilt. The Irish UCITS line specifically — the NASDAQ fund of the same name is a different security with US estate surface." },
  VFEA:  { name: "Vanguard FTSE Emerging Markets UCITS ETF", color: "#8b5cf6",
           role: "Dedicated emerging-markets exposure beyond the core's cap-weighted allocation. VFEA (IE00BK5BR733), not the VFEM line the previous book mandated." },
  MMLP:  { name: "HANetf Alerian Midstream Energy Dividend UCITS ETF", color: "#0d9488",
           role: "Midstream energy infrastructure — the only sleeve in the book that is not equity beta, restored to a 4% target and currently unfunded." },
  IBIT:  { name: "iShares Bitcoin Trust ETF", color: "#f59e0b",
           role: "The bitcoin sleeve. §5.4 mandates IBIT and only IBIT; a second trust is held alongside it and is a §5.6 divergence to resolve, not an approved alternative." },
}

export const ATLAS_CORE: Constitution = {
  id: "atlas-core",
  name: "Atlas Core — Investment Constitution",
  shortName: "Atlas Core",
  version: ATLAS_SPEC.version,
  updated: ATLAS_SPEC.ratified.slice(0, 7),
  motto: "Disciplina Supra Praedictio",
  objective: "A long-term retirement portfolio targeting 2045. Its job is to grow wealth by following a fixed set of rules instead of feelings, headlines, or random ideas. Not for trading or gambling — for staying invested until 2045 and letting compounding do the work.",
  targetValue: null,
  currency: "USD",
  monthlyContribution: ATLAS_SPEC.monthlyContribution,
  broker: "IBKR Singapore",
  // Derived from the version, and pointing at the RATIFIED document rather than a generated
  // one — §10.5 makes the signed file authoritative, and a second generated Atlas document
  // would be an unhashed rival to it.
  docPath: `/downloads/atlas-core-constitution-v${ATLAS_SPEC.version}.html`,
  funds: ATLAS_SPEC.funds.map((f) => ({
    ticker: f.ticker,
    name: ATLAS_PRESENTATION[f.ticker]?.name ?? f.ticker,
    role: ATLAS_PRESENTATION[f.ticker]?.role ?? "",
    target: f.target,
    // The ratified soft band's own edges. NOT target ± a symmetric number: VFEA is −3/+2,
    // MMLP −1/+2 and IBIT −3/+2, so a ± reading widens the tight side of three of five sleeves.
    rangeLow: f.soft.low,
    rangeHigh: f.soft.high,
    // The stored normal-phase baseline. Every verdict surface re-resolves IBIT's cap against
    // the live halving cycle (lib/governance-engine.ts's withDynamicBitcoinCap).
    hardCap: atlasStoredHardCapPct(f),
    ...(f.hardFloor !== null ? { floor: f.hardFloor } : {}),
    color: ATLAS_PRESENTATION[f.ticker]?.color ?? "#64748b",
  })),
  combined: {
    tickers: [...ATLAS_SPEC.combinedTech.tickers],
    warning: ATLAS_SPEC.combinedTech.soft,
    hard: ATLAS_SPEC.combinedTech.hard,
    resume: ATLAS_SPEC.combinedTech.hard,
    label: `Combined ${ATLAS_SPEC.combinedTech.tickers.join(" + ")} ceiling`,
  },
  skipAtHighPct: 3,
  decisionLadder: [],
  rules: [
    { category: "Authority", title: "The written constitution controls", description: `Atlas v${ATLAS_SPEC.version} governs. The app implements its thresholds and its contribution-first decision process; any disagreement must be resolved in favour of the written constitution.` },
    { category: "Authority", title: "The document proves it has not been edited", description: `§10.5 carries a SHA-256 hash over the document's own machine-readable rule block, and the app recomputes it from the file rather than trusting it. A mismatch is a hard stop — the build fails and no deploy ships. This is why every number in this app can be traced to the ratified document instead of to whoever last typed it in. Current hash begins ${ATLAS_SPEC.contentHash.slice(0, 12)}.` },
    { category: "Authority", title: "This is version 1.2, and the number went backwards on purpose", description: "v1.2 is a standalone ratification, not an amendment to the v11.x lineage — its own note says there is no prior amendment history to carry forward. The version number therefore restarts. The superseded v11 documents remain served and their governance record is kept in docs/superseded.md, including the fact that v11.1 was adopted by owner override of Article VI rather than in compliance with it." },
    { category: "Portfolio construction", title: "A broad core with four bounded sleeves", description: `Target VWRA ${fundTarget("VWRA")}%, SMH LN ${fundTarget("SMHLN")}%, VFEA ${fundTarget("VFEA")}%, MMLP ${fundTarget("MMLP")}% and bitcoin through IBIT ${fundTarget("IBIT")}%. The targets sum to exactly 100 — there is no cash sleeve inside Atlas, and personal SGD liquidity is held outside it.` },
    { category: "Portfolio construction", title: "Soft bands are asymmetric, and that is deliberate", description: `A soft band guides contributions; a hard band requires a documented review. Three of the five sleeves are asymmetric — VFEA ${fundBand("VFEA")}, MMLP ${fundBand("MMLP")} and IBIT ${fundBand("IBIT")} — because the room to run above target is not the same as the tolerance for sitting below it. The app stores both edges rather than a single ± figure; a symmetric reading would silently widen the tight side of each.` },
    { category: "Portfolio construction", title: "Bitcoin's hard cap flexes with the halving cycle; its target does not", description: `The ${fundTarget("IBIT")}% target and ${fundBand("IBIT")}% soft band never change. Only the hard cap moves: ${cycleCap("post_halving_bull")}% in the post-halving bull window (12–24 months after a halving), ${cycleCap("normal")}% in normal conditions, and ${cycleCap("bear_risk_off")}% if bitcoin is down 50% or more from its post-halving cycle high. Where the time-based phase and a real drawdown disagree, the more conservative cap applies.` },
    { category: "Portfolio construction", title: "In a bear phase the soft band is clipped to the cap", description: `§5.3 fixes the soft band at ${fundBand("IBIT")}% while flexing the cap to ${cycleCap("bear_risk_off")}%, so on the document's own terms the soft top would sit above the hard ceiling — a sleeve could read as "comfortable" while breaching a cap. The app clips the band to the live cap instead. That only ever restricts, never relaxes, which §10.4 permits on logging; rendering the unclipped band would be the change, because it would show a permitted zone the document forbids.` },
    { category: "Portfolio construction", title: "Only IBIT may be bought for the bitcoin sleeve", description: "§5.4 names one vehicle. A second bitcoin trust is currently held and counts toward the same sleeve's weight — so the sleeve reads as funded while the vehicle rule is breached. It is not sold automatically: §5.6 leaves the resolution open between divesting under §5.4 and writing the situs analysis that would justify keeping it." },
    { category: "Portfolio construction", title: "The semiconductor and emerging-market overlap is bounded together", description: `SMH LN and VFEA carry a measured 0.71 correlation — the highest pair in the book. Their combined target is ${ATLAS_SPEC.combinedTech.target}%, which is exactly the sum of their individual targets; combined exposure is watched past ${ATLAS_SPEC.combinedTech.soft}% and hard-capped at ${ATLAS_SPEC.combinedTech.hard}%. Above the cap additions to either pause; neither is ever sold to force compliance.` },
    { category: "Section 5.6", title: "The mandated book and the held book are not the same book", description: `§5.1 names five vehicles. Three sleeves currently hold a stand-in: NASDAQ SMH for SMH LN, VWO for VFEA, and a second trust alongside IBIT. Their compliance verdicts are reached through a documented vehicle mapping and are therefore PROVISIONAL — a verdict on a book you do not hold is an opinion, not a measurement, and the app labels it as one wherever it appears.` },
    { category: "Section 5.6", title: "New money reaches only the sleeves that match their mandate", description: "While the divergence holds, contributions route only to VWRA and IBIT. Buying more of a vehicle you may be about to migrate away from is exactly what the restriction exists to stop. In practice the core already sits near the top of its soft band, so most new money reaches the bitcoin sleeve until the divergence resolves — restrictive by design, and worth knowing before it happens rather than after." },
    { category: "Section 5.6", title: "The decision has a deadline, and missing it stops contributions", description: "A decision is due 1 December 2026: migrate the book to §5.1, or amend §5.1 with evidence and reopen §11. From 2 December, an unlogged decision is a Red defect and ALL contributions pause — not narrow further, stop. The app evaluates that ladder on the Singapore calendar date, because a UTC comparison would pause contributions eight hours early on a day the constitution says is still available." },
    { category: "Contributions", title: "Repair drift with new money", description: `Route each contribution to the furthest-underweight ELIGIBLE holding — eligibility being §5.6's restriction, not merely "underweight". USD ${ATLAS_SPEC.monthlyContribution.toLocaleString()} monthly plus a USD ${ATLAS_SPEC.annualJanuaryBoost.toLocaleString()} January lump. Buy whole shares after commission and FX; unused cash carries in Atlas's own DCA bank and is never shown as invested.` },
    { category: "Contributions", title: "A contribution may not vault a sleeve through its hard cap", description: "Eligibility is checked against the weight the sleeve would have AFTER the purchase, not the weight it has now. Checking only the current weight lets a single contribution take a sleeve from comfortably inside its band to above its ceiling in one step — which is a breach the routing itself caused." },
    { category: "Look-through", title: "Measure the concentration underneath the labels", description: `Combine repeated company, country, technology and semiconductor exposure across every fund. Single company watched at ${lookThrough("singleCompany").soft}% and reviewed at ${lookThrough("singleCompany").hard}%; information technology ${lookThrough("digital").soft}/${lookThrough("digital").hard}%; semiconductors ${lookThrough("semiconductor").soft}/${lookThrough("semiconductor").hard}%; United States ${lookThrough("us").soft}/${lookThrough("us").hard}%. Sources are marked stale at ${ATLAS_SPEC.sourceStalenessDays.hard} days and block concentration-led trades from then; a watch fires at ${ATLAS_SPEC.sourceStalenessDays.soft}.` },
    { category: "Crash behaviour", title: "A drawdown is not a sell rule", description: "Continue contributions while personal liquidity is secure. Do not borrow, use margin, or panic sell. Wait 72 hours before any unscheduled discretionary sale unless delay creates legal or operational danger." },
    { category: "Behaviour and liquidity", title: "The external reserve has a floor with two limbs", description: `The greater of SGD ${ATLAS_SPEC.externalReserveFloorSgd.toLocaleString()} and three months of documented household expenses, held at all times OUTSIDE Atlas. The app enforces the fixed limb because it holds no expense figure; the opex limb is the owner's to verify at each Quarterly Review. Falling below the floor is itself an Amber trigger, independent of income.` },
    { category: "Behaviour and liquidity", title: "There is no cash sleeve inside Atlas", description: "Atlas holds no dedicated cash or T-bill position — the external SGD reserve is the shock buffer, and Atlas stays fully invested. Idle cash inside a 2045-horizon accumulation vehicle costs more in foregone compounding than the liquidity risk it offsets. During a drawdown, contributions still route to whichever eligible sleeve is furthest below target; there is no separate buffer to deploy because none is held." },
    { category: "Tax & estate", title: "The zero US-situs weight rests on an owner assumption", description: `A-ESTATE-1 holds IBIT to be non-US-situs: a Delaware statutory grantor trust whose sole asset is bitcoin, so situs follows the underlying, and bitcoin is not stock of a domestic corporation under IRC §2104(a). On that reading the standing US-sited weight is zero and no portfolio value reaches the estate-tax triggers. It is OWNER POLICY — not IRS guidance and not a filed 706-NA position — so the app shows the assumption alongside the zero, and shows what the exposure becomes if it is revoked.` },
    { category: "Amendments", title: "Evidence before change, and thirty days to sit with it", description: `A material change requires a written case, a version increment and a ${GOVERNANCE_PERIODS.coolingOffDays}-day cooling-off, whose only exception is a legal or operational emergency making delay unsafe. v1.2 restores the 30 days that v11.2 had cut to seven: a shorter wait is nimbler, and it is also less of a check on the decision it is meant to slow.` },
    { category: "Amendments", title: "Ninety days between target changes, one redesign a year", description: `No change to a target weight, band or hard cap within ${GOVERNANCE_PERIODS.redesignMoratoriumDays} days of the last such change, and at most ${GOVERNANCE_PERIODS.redesignsPerCalendarYear} full structural redesign per CALENDAR year. Rule-mandated trims, migrations and the bitcoin cycle overlay's own adjustments are exempt — this throttles discretionary redesign, not governance mechanics.` },
    { category: "Amendments", title: "A restrictive correction takes effect on logging", description: "§10.4 separates three kinds of change. A correction of fact is effective when logged. A change to a rule VALUE waits out the cooling-off. An interim safeguard that only restricts is effective on logging, but making it permanent needs the full process. The middle case is the one that matters: relaxing a rule always waits." },
    { category: "Amendments", title: "A known gap, carried forward unresolved", description: "The cooling-off attaches to allocation changes rather than to §10 itself, so a waiting period can in principle be shortened with no waiting period and then used immediately. v11.2 and v11.3 both travelled that path. v1.2 does not close it. The proposed fix, recorded and still unimplemented: require any amendment to §10 to observe the LONGER of the outgoing and incoming period." },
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
  DBMFE: { name: "iMGP DBi Managed Futures Fund R EUR UCITS ETF", role: "The book's low-correlation ballast — a Luxembourg UCITS managed-futures diversifier with a governed floor", color: "#0891b2" },
  IBKR: { name: "Interactive Brokers Group, Inc. (Class A)", role: "A held single-stock position — the broker's own listed shares; no further contributions", color: "#f97316" },
  A35: { name: "ABF Singapore Bond Index Fund", role: "Held and capped at its actual current weight — no bond ballast wanted, not grown or sold", color: "#64748b" },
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
  ...(f.contributionsClosed ? { contributionsClosed: true } : {}),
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
  // Restarted at 1.0 — SBR is still being built and structured to align with how it's
  // actually governed in the app; the prior 10.x numbering implied a maturity/amendment
  // history this constitution doesn't have yet. Same restart Atlas Core made (v11.4 → v1.2,
  // see the "the number went backwards on purpose" rule card below) — a standalone
  // ratification with no amendment history legitimately restarts numbering.
  //
  // v1.1 — A35 (previously retired) is reinstated: the owner never actually sold it, so the
  // mandate now says what the account has always actually held. See the "A35 is reinstated"
  // rule card below.
  //
  // v1.2 — IBKR is closed to new contributions: a one-off issuance the owner holds rather
  // than an ongoing accumulation target. No percentage moved — IBKR keeps its standing
  // 0.95% target, band and (now null) hard cap; only its eligibility as a contribution
  // destination changes. See the "IBKR is held, not contributed to" rule card below.
  //
  // v1.3 — A35's target is rebased and capped: the fund holder does not want a bond ballast,
  // so rather than topping A35 back up toward a stale 5% it was never actually funded to
  // reach, its target is corrected to a live-reconciled 3.58% (what it actually holds today)
  // and pinned there as a hard cap. A35 is not being sold — held indefinitely, the same
  // "held, not funded" treatment IBKR already has. Only the 1.42-point gap this correction
  // actually frees up goes to the growth stack (VWRA/EQAC/SMH/BTC), not to DBMFE — DBMFE is
  // itself a ballast/diversifier, and growing it would work against the instruction rather
  // than serve it. See the "A35 is capped at its current weight, not grown or sold" rule card
  // below. This, v1.2's IBKR closure and v1.1's reinstatement are one continuous redesign
  // carried out over a few days, not three separate structural redesigns each independently
  // invoking the once-per-year rule — see "Redesign moratorium."
  version: "1.3",
  updated: "2026-09",
  motto: "Discipline Over Prediction",
  objective: "Grow medium-term wealth through a simple global portfolio with no required end date. A future spending need must be written down before de-risking begins.",
  targetValue: null,
  currency: SBR_SPEC.currency,
  monthlyContribution: SBR_SPEC.monthlyContribution,
  broker: "IBKR Singapore",
  docPath: "/downloads/silicon-brick-road-constitution-v1.3.html",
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
    { category: "Authority", title: "v1.0 restarted the version number on purpose", description: "The prior 10.x numbering implied an amendment history this constitution doesn't actually have. Restarting at 1.0 reflects that: a standalone ratification with no amendment history legitimately starts its own numbering fresh, rather than carrying forward a version number that overstates how much this document has actually been amended." },
    { category: "Authority", title: "v1.1 — A35 is reinstated, held but closed to new money", description: "v1.0 retired A35 from the mandate on the assumption its role could fold entirely into DBMFE. That assumption was wrong in one respect: the position was never actually sold. v1.1 corrects the document to match reality — A35 is back in Article II at its historical 5% target, but marked contributionsClosed: routing never buys more of it, ever. The 5 percentage points this restores are NOT clawed back from DBMFE alone (v1.0's approach); they are shared proportionally across all six other funds (each scaled by ×0.95), per the owner's explicit instruction. Band and hard cap scale by the same 0.95 factor for every fund it touches, preserving each one's relative tightness rather than its absolute one." },
    { category: "Authority", title: "v1.2 — IBKR is closed to new money, held but not funded", description: "IBKR was admitted as a bounded single-stock satellite because the account was found actually holding it — never a deliberate accumulation strategy. v1.2 makes that explicit: it is a one-off issuance the owner holds, marked contributionsClosed like A35, so routing never buys more of it, ever. Unlike A35's reinstatement, no percentage moves — IBKR's 0.95% target, 0–1.9% band and standing weight are unchanged; only its eligibility as a contribution destination changes. Its hard cap is now null for the same reason A35's is: a cap exists to stop a purchase, and nothing here can purchase this fund again, so a numeric cap could never fire. VWRA, EQAC, SMH, Bitcoin and DBMFE remain the book's five open, funded sleeves." },
    { category: "Authority", title: "v1.3 — A35's target is rebased to what it actually holds, and capped there", description: "The fund holder does not want a bond ballast in this book, full stop. Rather than topping A35 back up toward its stale 5% target — a level it was never actually funded to after contributions stopped in v1.1 — v1.3 corrects that target to match reality: a live-reconciled 3.58% (440 units against total SBR value as of Sep 2026), pinned as both the soft-band ceiling and the hard cap so further price drift upward still surfaces as a review trigger. A35 is not being sold: it remains a governed, contributionsClosed position indefinitely, the same \"held, not funded\" treatment IBKR already has — not an exit, and not a thesis-break finding. Only the gap this correction actually frees — 5% minus 3.58%, i.e. 1.42 points, not the 5% a straight-to-zero exit would have released — goes to the growth stack: VWRA, EQAC, SMH and Bitcoin, scaled up proportionally (×1.0178). Not to DBMFE, which is itself a ballast/diversifier and would have worked against the instruction rather than served it. This correction, v1.2's IBKR closure and v1.1's reinstatement are one continuous redesign effort carried out over a few days — not three separate structural redesigns each independently invoking the once-per-year rule (see \"Redesign moratorium\")." },
    { category: "The Ground Rules", title: "Flexible medium-term growth", description: "SBR has no fixed end date or pre-assigned spending purpose. It remains in growth mode until Dami writes down a genuine use, SGD amount and date." },
    { category: "How to Split Your Money", title: "One broad core, three bounded sleeves, a managed-futures ballast, and two held-only positions", description: "Target VWRA 61.89%, EQAC 9.67%, SMH 4.83%, Bitcoin 4.83% and DBMFE managed futures 14.25% — the five sleeves open to new contributions. IBKR (the broker's own listed stock) 0.95% is held at its standing weight and closed to new contributions. A35 Singapore bonds is held and capped at its actual current weight, 3.58% — not grown, not sold, no bond ballast wanted. Approved funds are identified by immutable instrument identity, not ticker alone." },
    { category: "Keeping Things in Balance", title: "Use contributions before selling", description: "Route each contribution to the furthest-underweight eligible holding that is still open to new money. Soft bands guide new cash; hard caps require a documented correction. Market falls alone never force a sale." },
    { category: "Keeping Things in Balance", title: "The rebalancing rule, written down", description: "If VWRA rises above 67.68% or falls below 58.01% of the portfolio, direct the following monthly contributions toward VWRA (or away from it) until it is back around its 61.89% target. Repair drift with new money, never with panic selling." },
    { category: "Keeping Things in Balance", title: "Bitcoin keeps a minimum conviction floor", description: "Bitcoin holds a 1.93% floor as a minimum conviction position. If it drifts below 1.93%, contributions top it back up; above its cycle-phase hard cap (see below), additions pause. If the conviction ever goes, the right move is a written amendment to remove the sleeve, not quiet neglect." },
    { category: "Regular Investing", title: "Whole shares and the DCA cash bank", description: "Buy whole shares after reserving commission and FX. Unused contribution cash carries forward in SBR's separate SGD bank and is never treated as invested." },
    { category: "What You Actually Own", title: "Look through every fund", description: "Combine repeated exposure across VWRA, EQAC, SMH and DBMFE. A35 is a fixed-income position with no equity look-through; IBKR is a single stock, so its whole weight counts as one company rather than being spread across a sector. Data freshness and concentration limits govern additions to overlapping sleeves." },
    { category: "Portfolio construction", title: "IBKR is a bounded single-stock exception, not a new stock-picking habit", description: "IBKR (the broker's own listed shares) is the first individual company SBR has ever held directly — admitted because the account already held it, not chosen as a new strategy. It is held rather than accumulated (see the next rule card), and it exits only on a genuine thesis-break finding, the same standard every other conviction position is held to — never on a headline or a paper loss alone." },
    { category: "Portfolio construction", title: "IBKR is held, not contributed to", description: "IBKR sits in Article II at a standing 0.95% target, but contribution routing never selects it — a one-off issuance the owner holds, not a level new cash tops up toward. It still counts fully in total value, drift monitoring and look-through; it simply never receives new money, and its hard cap is null since nothing can purchase it to trigger one. Reopening it to contributions needs the same written-case-plus-cooling-off amendment process as any other target change." },
    { category: "Portfolio construction", title: "A35 is capped at its current weight, not grown or sold", description: "A35 (Singapore government bonds) sits in Article II at 3.58% — what it actually holds today, not the stale 5% v1.1 restored — because the fund holder does not want a bond ballast in this book. This is a rebase, not an exit: A35 is not being sold, still counted fully in total value, drift monitoring and look-through, and still never a contribution destination. Its soft-band ceiling and hard cap are both pinned to that same 3.58%, so any further drift upward from price appreciation (nothing can buy more of it) still surfaces as a documented review trigger rather than being silently absorbed. Growing it back toward 5%, or any other target change, needs the same written-case-plus-cooling-off amendment process as any other target change." },
    { category: "Portfolio construction", title: "Bitcoin's hard cap flexes with the halving cycle", description: "The 4.83% target and 3.62\u20136.05% soft band never change. Only the hard cap moves with the cycle: 10% in the post-halving bull window (12\u201324 months after a halving), 8% in normal conditions, and 6% if Bitcoin is down 50% or more from its post-halving cycle high. Where the time-based phase and a real drawdown disagree, the more conservative (lower) cap always applies." },
    { category: "Exit criteria", title: "A conviction position is sold only when its thesis is broken", description: "EQAC, SMH, the Bitcoin sleeve, DBMFE, IBKR and A35 each have a specific, written test for exit \u2014 a paper loss, a headline or short-term underperformance is never sufficient on its own. IBKR's test is a finding of deteriorating business fundamentals or a regulatory action against the broker itself \u2014 never a market-wide brokerage-sector selloff or a single quarter's earnings miss. A35's test is the fund materially changing what it tracks, or a structural or liquidity impairment being identified \u2014 never a change in interest-rate outlook or a period of underperformance alone. Absent a documented thesis-break finding logged before any sale, every position is held or accumulated toward target." },
    { category: "Staying Disciplined", title: "Crash protocol", description: "A sharp correction is accepted risk. Continue contributions if personal liquidity is secure; do not borrow, use margin or panic sell. Wait 72 hours before an unscheduled sale." },
    { category: "Staying Disciplined", title: "A35 is not the emergency reserve", description: "A35 is an in-portfolio bond holding subject to market price and interest-rate risk \u2014 it can fall in value like any other position here, and being closed to new contributions does not make it cash. Dami's external SGD reserve is separate emergency liquidity held outside SBR and is not invested. Never treat A35, DBMFE or Bitcoin as emergency cash." },
    { category: "Future Spending", title: "Define the liability before de-risking", description: "Record the purpose, SGD amount, earliest and latest date, and flexibility after a market fall. Only then should required money transition toward suitable SGD-safe assets. A35 (held and capped at 3.58%) was never this mechanism even at its prior 5% target \u2014 a real declared liability still routes fresh money to suitable SGD-safe assets on its own terms, not by relying on a held bond position for that role." },
    { category: "Changing the Rules", title: "Changes require evidence and cooling-off", description: `Material allocation changes need a written case and a ${GOVERNANCE_PERIODS.coolingOffDays}-day cooling-off period. Recent performance, fear or a persuasive forecast is not sufficient evidence — that has not changed, and it is the part that does the work.` },
    { category: "Changing the Rules", title: "Bands are re-examined every year", description: "The wide VWRA band (58.01\u201367.68%) is a deliberate choice, not an accident. Each annual review re-examines every band against how the portfolio actually behaved; tightening them is a one-line amendment if drift proves troublesome." },
    { category: "Changing the Rules", title: "Redesign moratorium", description: "No change to a target weight, band or hard cap within 90 days of the last such change. No full structural redesign more than once per calendar year without a documented trigger \u2014 a genuine life change, horizon change, liquidity need, risk-tolerance change, or a sustained income change greater than 15% held 12 or more consecutive months. Rule-mandated trims, migrations and the Bitcoin cycle-overlay's own adjustments are exempt from both limits. v1.1's A35 reinstatement, v1.2's IBKR closure and v1.3's A35 rebase are treated as ONE continuous redesign effort \u2014 spaced a few days apart while the fund holder's risk-tolerance change (no bond ballast wanted) was worked through to a final, correct number \u2014 not as three separate structural redesigns each independently starting a new 90-day clock or drawing on the once-per-year allowance. A contributionsClosed status change with no target or band movement (A35 in v1.1, IBKR in v1.2) is not itself a target-weight/band/hard-cap redesign for this rule's purposes \u2014 the fund's standing weight is unchanged; only its eligibility as a contribution destination changes." },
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
