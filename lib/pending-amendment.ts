// ─────────────────────────────────────────────────────────────────────────────
// Pending constitutional amendment — Atlas Core v11.1 (DRAFT, NOT IN FORCE).
//
// Article VI governs how a constitution changes: written evidence, a version
// increment, a cooling-off period, and a 90-day moratorium on touching any target
// weight, band or hard cap after the last such change. Until every gate is
// satisfied AND the owner ratifies, the previous version governs live contributions.
//
// The cooling-off was 30 days when v11.1 was filed and is 7 days from v11.2 (governance
// meeting, 19 Aug 2026). Each amendment carries the period it was filed under, so a rule
// change never retroactively re-answers a past compliance question.
//
// This module is DATA ONLY — no engine imports it to decide anything, and its one
// import is the governance-period constants. lib/portfolio-spec.ts remains the single
// source of every IN-FORCE number; the numbers below are a proposal being tracked,
// not a rule being enforced. scripts/check-spec.ts asserts that separation directly:
// if a v11.1 figure ever reaches a governed threshold before ratification, the
// contract check fails.
//
// The v11.1 draft's own closing line is the specification this module implements:
//   "No figure in this document changes any threshold, band, floor or cap in the
//    application until ratified under Article VI."
// ─────────────────────────────────────────────────────────────────────────────

/** Ratification state. Flipping this to "ratified" is the ONLY thing that admits the
 *  v11.1 instruments into governed scope (see mergedSleeveAliases / admittedTickers
 *  below). It is not sufficient to move the numbers — that is a spec change, made in
 *  lib/portfolio-spec.ts, under a version increment. */
import { GOVERNANCE_PERIODS } from "@/lib/portfolio-spec"

/** Add whole days to an ISO date, in UTC. Used to DERIVE every governance expiry from its
 *  period, so a date and the rule it implements can never disagree. */
export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

export const AMENDMENT_STATUS: "draft" | "ratified" = "ratified"

/**
 * HOW v11.1 WAS ADOPTED — read this before trusting any compliance surface in the app.
 *
 * v11.1 was ratified on 19 August 2026 by explicit owner instruction, with TWO Article VI
 * preconditions unmet: the 30-day cooling-off (which would have ended 17 September) and
 * the 90-day redesign moratorium (15 November). Adoption was therefore an OVERRIDE of
 * Article VI, not compliance with it.
 *
 * The owner asked for a route through the constitution that would permit this. There is
 * none, and the app must not pretend otherwise:
 *
 *   - The cooling-off has exactly one written exception — "a legal or operational
 *     emergency makes delay unsafe". No such emergency exists. A portfolio sitting above
 *     a cap is remedied by pausing additions, which needs no amendment at all.
 *   - The 90-day limb has NO documented-trigger escape. Article VI's trigger language
 *     ("No full structural redesign more than once per calendar year without a documented
 *     trigger") attaches only to the calendar-year sentence. Reading it into the 90-day
 *     sentence would manufacture a route the document does not grant.
 *   - The one exemption that does reach both limbs — "rule-mandated trims, migrations and
 *     the Bitcoin cycle-overlay's own adjustments" — genuinely covers the VWO -> VFEM and
 *     US-SMH -> UCITS-SMH migrations, the VWRA -> FWRA core switch, and the paused VWRA
 *     additions. It does NOT reach the new DBMF sleeve or the discretionary target cuts,
 *     which are the substance of the amendment.
 *
 * Recording it as an override rather than dressing it as compliance is the point. The
 * owner may set aside their own rules; a governance system that quietly relabels that as
 * conformance is worse than useless, because the next reader cannot tell the difference.
 */
export const RATIFICATION_OVERRIDE = {
  ratifiedOn: "2026-08-19",
  authority: "Owner instruction, recorded 19 August 2026.",
  articleOverridden: "VI",
  gatesUnmetAtAdoption: [
    "30-day cooling-off — would have cleared 17 September 2026.",
    "90-day redesign moratorium — would have cleared 15 November 2026.",
  ],
  compliantRouteAvailable: false,
  note: "No in-constitution route existed. Adoption is an owner override of Article VI, not a finding of compliance with it.",
} as const

export interface ProposedFund {
  ticker: string
  name: string
  target: number
  band: number              // symmetric ± soft tolerance, clipped to the hard bounds (BAND_RESOLUTION_RULE)
  hardFloor: number | null
  hardCap: number | null
  isin?: string
  cusip?: string
  exchange?: string
  job: string
  /** Set where a row's soft band escapes its own hard floor/cap. scripts/check-spec.ts
   *  requires this note to exist wherever the geometry is inconsistent, so a future edit
   *  cannot reintroduce the contradiction silently. Empty today — see `resolvedDefect`. */
  draftingDefect?: string
  /** A defect the owner has since directed be resolved, kept as a record of what the
   *  draft originally said and what was changed. Article VI wants amendments traceable;
   *  deleting the note would make the band look like it was always written this way. */
  resolvedDefect?: string
}

/**
 * How the two band defects in the filed draft were resolved (owner-directed, 19 Aug 2026).
 *
 * The draft carried v11.0's band WIDTHS onto v11.1's lower targets without re-deriving
 * them, so FWRA's ±5 and SMH's ±3 both ran below their own unchanged hard floors. Two
 * repairs were available: widen the hard bounds to admit the band, or clip the band to
 * fit inside the bounds. Clipping was chosen, on three grounds:
 *
 *   1. It is the construction every OTHER row in the in-force constitution already uses —
 *      v11.0 has no soft band that escapes its hard bounds, and Visa's soft top sitting
 *      exactly ON its cap is the ratified precedent for touching-but-not-crossing.
 *   2. It changes no hard bound. Lowering FWRA's floor from 55 to 52.4 would weaken the
 *      core's protection at exactly the moment the amendment introduces a new 10% sleeve —
 *      the conservative direction is tighter control, not looser.
 *   3. A hard floor already outranks a soft band in the Article I decision hierarchy, so
 *      the drafted band's bottom 2.6pp was unreachable in practice anyway. Clipping makes
 *      the written rule say what the engine would have done regardless.
 *
 * Never widen: where the drafted band already fits inside its hard bounds it stands as
 * written. Only FWRA (±5 → ±2.4) and SMH (±3 → ±2) moved.
 */
export const BAND_RESOLUTION_RULE =
  "Clip each soft band to the widest symmetric band fitting inside its own hard floor and cap; touching a bound is permitted (the ratified Visa precedent), crossing it is not. Never widen a band that already fits."

/** The v11.1 proposed rule set. Shaped like ATLAS_SPEC so a ratification is a
 *  mechanical transcription rather than a re-interpretation. NOT read by any engine. */
export const ATLAS_SPEC_V11_1 = {
  version: "11.1",
  supersedes: "11.0",
  funds: [
    {
      ticker: "FWRA", name: "Invesco FTSE All-World UCITS ETF Acc",
      target: 57.4, band: 2.4, hardFloor: 55, hardCap: 70,
      isin: "IE000716YHJ7", exchange: "LSE",
      job: "The broad global equity core. Governed as ONE sleeve with the legacy VWRA line (IE00BK5BQT80) — same FTSE All-World index, different instrument.",
      resolvedDefect: "Band tightened from the drafted ±5 to ±2.4 (soft 55.0–59.8) on the owner's direction, 19 Aug 2026. The drafted band ran 2.6pp below the 55% hard floor, so the sleeve could have sat inside its comfortable band while breaching a hard floor. Resolved by clipping the band, not by lowering the floor — see BAND_RESOLUTION_RULE.",
    },
    {
      ticker: "SMH", name: "VanEck Semiconductor UCITS ETF",
      target: 10, band: 2, hardFloor: 8, hardCap: 18,
      isin: "IE00BMC38736", exchange: "LSE",
      job: "Secular semiconductor tilt, reduced from 13.1%.",
      resolvedDefect: "Band tightened from the drafted ±3 to ±2 (soft 8.0–12.0) on the owner's direction, 19 Aug 2026. v11.0's 13.1 target kept the ±3 band clear of the 8% floor; carrying that band onto a 10 target ran it 1.0pp below the floor.",
    },
    {
      ticker: "VFEM", name: "Vanguard FTSE Emerging Markets UCITS ETF (USD Dist)",
      target: 12, band: 3, hardFloor: 6, hardCap: 18,
      isin: "IE00B3VVMM84", exchange: "LSE",
      job: "Dedicated emerging-market growth beyond the core's cap weighting. Trimmed 0.1 to place SMH + VFEM exactly on the 22% combined soft ceiling.",
    },
    {
      ticker: "BTC", name: "Bitcoin sleeve — IBIT",
      target: 5.6, band: 1.5, hardFloor: 2, hardCap: 8,
      cusip: "46438F101", exchange: "NASDAQ",
      job: "Unchanged. The hard cap shown is the normal-phase baseline only; Article II's halving-cycle overlay live-overrides it to 6 or 10.",
    },
    {
      ticker: "V", name: "Visa Inc. Class A",
      target: 5, band: 1, hardFloor: null, hardCap: 6,
      cusip: "92826C839", exchange: "NYSE",
      job: "Held, not raised. The single bounded stock exception; never bought above target.",
    },
    {
      ticker: "DBMF", name: "iMGP DBi Managed Futures UCITS ETF (USD)",
      target: 10, band: 2.5, hardFloor: 5, hardCap: 15,
      isin: "LU2951555585", exchange: "LSE",
      job: "Managed-futures diversifier — the only sleeve in the book that is not equity beta. The 15% cap bounds the WRAPPER (live since Mar 2025, ~EUR 105m, swap-based), not the strategy.",
    },
  ] as ProposedFund[],
  combinedTech: { tickers: ["SMH", "VFEM"], soft: 22, hard: 30 },
  lookThroughSectors: {
    semiconductor: { soft: 25, hard: 30 },
    digital: { soft: 45, hard: 50 },
    us: { soft: 70, hard: 75 },
  },
} as const

/** Target-weight deltas, v11.0 → v11.1. `fromTicker` is the sleeve as it exists TODAY
 *  (null where the sleeve is new), `ticker` the sleeve as v11.1 would name it. Keeping
 *  the two separate is what lets scripts/check-spec.ts pin every `from` value against
 *  the live ATLAS_SPEC — so this table cannot describe a v11.0 that is not the one
 *  actually governing, and the core switch is not silently modelled as a rename. */
export const V11_1_TARGET_DELTAS = [
  { sleeve: "VWRA → FWRA", ticker: "FWRA", fromTicker: "VWRA", from: 60.2, to: 57.4, reason: "Same FTSE All-World index at 0.15% rather than 0.22%. New contributions only — the existing line is not sold." },
  { sleeve: "SMH", ticker: "SMH", fromTicker: "SMH", from: 13.1, to: 10, reason: "Worst return-per-unit-risk in the book, and the live holding is the US-listed line carrying estate exposure." },
  { sleeve: "VFEM", ticker: "VFEM", fromTicker: "VFEM", from: 12.1, to: 12, reason: "Places SMH + VFEM exactly on the 22% combined soft ceiling." },
  { sleeve: "MMLP", ticker: "MMLP", fromTicker: "MMLP", from: 4, to: 0, reason: "Retired. Fell 48.6% through COVID against the core's 24.3% — it amplified the drawdown it was admitted to offset." },
  { sleeve: "Bitcoin (IBIT)", ticker: "BTC", fromTicker: "BTC", from: 5.6, to: 5.6, reason: "Unchanged. Halving-cycle cap overlay unchanged." },
  { sleeve: "Visa", ticker: "V", fromTicker: "V", from: 5, to: 5, reason: "Held, not raised — 6% was rejected on look-through and estate-runway grounds." },
  { sleeve: "Trend (DBMF)", ticker: "DBMF", fromTicker: null, from: 0, to: 10, reason: "New. Managed-futures diversifier — the only sleeve in the book that is not equity beta." },
] as const

/** Measured effect of the whole amendment. 378 weekly observations, synchronized
 *  closes, May 2019 – Aug 2026. Expected return is house view, never sampled. */
export const V11_1_MEASURED_EFFECT = [
  { measure: "Expected return (house view)", from: "9.16%", to: "8.88%", change: -0.28, betterIs: "higher" },
  { measure: "Volatility", from: "18.89%", to: "17.16%", change: -1.73, betterIs: "lower" },
  { measure: "Maximum drawdown", from: "−33.1%", to: "−29.9%", change: 3.2, betterIs: "higher" },
  { measure: "CVaR 95 (weekly)", from: "−6.04%", to: "−5.52%", change: 0.52, betterIs: "higher" },
  { measure: "Sharpe (rf 4%)", from: "0.273", to: "0.284", change: 0.011, betterIs: "higher" },
  { measure: "Diversification ratio", from: "1.20", to: "1.24", change: 0.04, betterIs: "higher" },
] as const

/** Projected look-through, against the caps the engine already enforces. Every
 *  governed measure falls — diverting 10% into a non-equity sleeve dilutes all of them. */
export const V11_1_LOOK_THROUGH = [
  { measure: "US market", from: 54.97, to: 47.76, watch: 70, hard: 75 },
  { measure: "Technology", from: 35.82, to: 32.03, watch: 45, hard: 50 },
  { measure: "Semiconductor", from: 20.45, to: 17.06, watch: 25, hard: 30 },
  { measure: "Visa (direct + inside the core)", from: 5.33, to: 5.32, watch: 7, hard: 9 },
  { measure: "Nvidia", from: 5.32, to: 4.6, watch: 7, hard: 9 },
] as const

/** Article II.I exit criteria for the trend sleeve — the written finding that would
 *  permit a sale. Underperformance is explicitly NOT one of them. */
export const V11_1_TREND_EXIT_CRITERIA = [
  { kind: "Correlation failure", test: "Rolling three-year correlation to the core above 0.50, or above 0.60 measured on weeks the core fell, sustained across two consecutive Annual Reviews." },
  { kind: "Wrapper failure", test: "Swap counterparty concentration, tracking divergence from the US-listed sibling beyond 300bp annualised, or fund assets below EUR 50m." },
  { kind: "Strategy failure", test: "The manager abandons the replication approach, or the underlying CTA index is discontinued." },
] as const

export const V11_1_NOT_AN_EXIT_TRIGGER =
  "A prolonged equity melt-up in which trend lags badly. That regime is documented and is the known cost of holding the sleeve — encountering it is the plan working as tested."

/** Article X — what this draft does not resolve. */
export const V11_1_OUTSTANDING = [
  "UCITS trend-line liquidity — now measured, and thin. Broker instrument data gives the LSE line (DBMG) a 90-day average of ~$317k a day and the Paris line (DBMF) ~$491k, against fund assets of $116.7m. The US sibling trades ~$41.3m daily. A 10% sleeve is roughly $12k at today's book, so size is not the constraint; the spread is. Work any order with a limit and never at market.",
  "The two listings' quoted prices do not reconcile on last close (DBMG 9,783 minor units vs DBMF EUR 132.23). Confirm the quote convention and currency of whichever line is used BEFORE an order is placed — a limit set on a misread convention is the one error that cannot be undone.",
  "Model dependence: the result rests on trend's measured 0.17 correlation persisting. Managed-futures correlations are regime-dependent.",
  "Vehicle maturity: eighteen months live, EUR 105m, swap-based, against a US sibling with seven years and thirty times the assets. The 15% cap is the control, not a solution.",
  "Article VI moratorium: 15 November 2026 on the plain reading. CORRECTED — a documented trigger does NOT displace it. Article VI's trigger language attaches only to the once-per-calendar-year limb; the 90-day limb carries no trigger escape, only the exemption for rule-mandated trims, migrations and cycle-overlay adjustments. An earlier version of this draft said otherwise and overstated the available route.",
  "Carried from v11.0: the US estate and Australian residency adviser conversations, VFEM share class confirmation, and migration of the live SMH holding to its UCITS line.",
] as const

// ── Article VI gates ─────────────────────────────────────────────────────────
// Two INDEPENDENT limbs, both of which must clear before the owner's ratification
// can take effect. The cooling-off runs from the written evidence; the moratorium
// runs from the last change to any target, band or cap — which was v11.0 itself.
// The exemption for "rule-mandated trims, migrations and cycle-overlay adjustments"
// does NOT reach here: these are discretionary target changes.

export const V11_1_AMENDMENT = {
  version: "11.1",
  supersedes: "11.0",
  title: "Retire the midstream sleeve, admit a managed-futures diversifier, trim the semiconductor satellite, hold Visa",
  /** Date the written evidence was filed — the date the 30-day cooling-off runs from.
   *  The 19 Aug band correction does not restart it: clipping a band to its own hard
   *  bound removes a contradiction, it does not propose a new rule for the owner to
   *  cool off from. Both clipped bands are strictly tighter than the ones filed. */
  evidenceFiledOn: "2026-08-18",
  /** Corrections applied to the filed draft, with the date and what moved. */
  corrections: [
    { on: "2026-08-19", what: "FWRA soft band ±5 → ±2.4 and SMH ±3 → ±2, clipping both inside their own unchanged hard floors. Owner-directed. No hard bound, target or cap changed." },
  ] as ReadonlyArray<{ on: string; what: string }>,
  /** The cooling-off period THIS amendment was filed under, in days.
   *
   *  Deliberately carried on the amendment rather than read from GOVERNANCE_PERIODS. v11.2
   *  later cut the cooling-off to 7 days, and an amendment must be judged against the rule
   *  in force when it was filed — otherwise every past compliance question silently
   *  re-answers itself the moment the rule changes, and the v11.1 override would shrink
   *  from "27 days early" to "6 days early" without anyone deciding that it should.
   *  Amendments filed after 19 Aug 2026 take GOVERNANCE_PERIODS.coolingOffDays. */
  coolingOffDays: 30,
  /** Article VI cooling-off expiry: evidenceFiledOn + coolingOffDays. Derived, so it cannot
   *  drift from the period it claims to implement. */
  coolingOffEndsOn: addDays("2026-08-18", 30),
  /** The last change to any target, band or cap: v11.0's adoption. */
  lastRuleChangeOn: "2026-08-17",
  /** The redesign moratorium THIS amendment was filed under, in days.
   *
   *  Pinned for the same reason as coolingOffDays. v11.3 cut the moratorium 90 → 7 on the
   *  owner's 7-day ceiling; if this tracked the live constant, v11.1's moratorium expiry
   *  would move from 15 November back to 24 August and its adoption would restate itself
   *  from "88 days early" to "5 days early" — the override quietly shrinking because a
   *  later instruction changed a number. Amendments filed after 19 Aug 2026 take
   *  GOVERNANCE_PERIODS.redesignMoratoriumDays. */
  moratoriumDays: 90,
  /** Article VI redesign moratorium expiry: lastRuleChangeOn + moratoriumDays. */
  moratoriumEndsOn: addDays("2026-08-17", 90),
  /** A documented trigger recorded against this amendment, if any. It does NOT clear the
   *  90-day limb — see the moratorium gate. Article VI's trigger language attaches only to
   *  the once-per-calendar-year limb ("No full structural redesign more than once per
   *  calendar year without a documented trigger"). The 90-day sentence carries no trigger
   *  escape at all. Kept as a record, never as a key. */
  documentedTrigger: null as string | null,
  /** Set only by the owner, on ratification. Adopted 19 Aug 2026 with two gates unmet —
   *  see RATIFICATION_OVERRIDE for what was overridden and why no compliant route existed. */
  ratifiedOn: "2026-08-19" as string | null,
  docPath: "/downloads/atlas-core-constitution-v11.1-draft.html",
} as const

export interface AmendmentGate {
  id: "cooling-off" | "moratorium" | "ratification" | "drafting"
  label: string
  met: boolean
  detail: string
  /** The date this gate clears on its own, where one exists. Gates without a clock
   *  (a drafting defect, the owner's ratification) have none — they clear by an act. */
  clearsOn?: string
}

export interface AmendmentState {
  version: string
  status: "draft" | "ratified"
  gates: AmendmentGate[]
  /** True only when every gate is met. Nothing in the app acts on the amendment otherwise. */
  adoptable: boolean
  /** The gate that clears LAST among those still unmet — the constraint that actually
   *  binds the adoption date, which is rarely the first one in the list. Null when
   *  adoptable. Dated gates outrank undated ones: a clock that has not run is a harder
   *  constraint to describe than an act the owner can perform at any time. */
  blockedBy: string | null
  /** Every unmet gate, so a caller never has to imply the others are satisfied. */
  unmet: string[]
  /** TRUE when the amendment is in force while Article VI preconditions are still unmet —
   *  i.e. adopted by owner override rather than by satisfying the rules. Any surface that
   *  reports v11.1 as governing MUST also report this, or it misrepresents how it got there. */
  adoptedWithOverride: boolean
}

const DAY_MS = 86_400_000
function daysUntil(iso: string, today: Date): number {
  return Math.ceil((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) / DAY_MS)
}
/** Long-form date, used everywhere the amendment is described so a governance date never
 *  appears as a bare ISO string next to a spelled-out one. */
export function amendmentDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
}
const fmt = amendmentDate

/** Evaluates every Article VI precondition against a date. Pure — the caller supplies
 *  `today` so this is testable and so no server/client clock split can change a verdict. */
export function amendmentState(today: Date): AmendmentState {
  const a = V11_1_AMENDMENT
  const coolDays = daysUntil(a.coolingOffEndsOn, today)
  const morDays = daysUntil(a.moratoriumEndsOn, today)
  const defects = ATLAS_SPEC_V11_1.funds.filter((f) => f.draftingDefect)
  const resolved = ATLAS_SPEC_V11_1.funds.filter((f) => f.resolvedDefect).map((f) => f.resolvedDefect!)

  const gates: AmendmentGate[] = [
    {
      id: "cooling-off",
      // Labelled with the period THIS amendment was filed under, not the current one. On
      // 19 Aug 2026 the override was 29 days early against a 30-day rule; relabelling it
      // "7-day" after v11.2 would quietly restate the record as a 6-day overshoot.
      label: `${a.coolingOffDays}-day cooling-off`,
      met: coolDays <= 0,
      clearsOn: a.coolingOffEndsOn,
      detail: coolDays <= 0
        ? `Cleared ${fmt(a.coolingOffEndsOn)}, counted from the written evidence filed ${fmt(a.evidenceFiledOn)}.`
        : `Ends ${fmt(a.coolingOffEndsOn)} — ${coolDays} day${coolDays === 1 ? "" : "s"} to run, counted from the written evidence filed ${fmt(a.evidenceFiledOn)}.`,
    },
    {
      id: "moratorium",
      // Labelled with the period THIS amendment was filed under, matching the cooling-off
      // gate. v11.3 cut the live moratorium to 7 days; relabelling here would restate the
      // v11.1 override as a 5-day overshoot rather than the 88-day one it was.
      label: `${a.moratoriumDays}-day redesign moratorium`,
      // A documented trigger deliberately does NOT appear in this condition. On the plain
      // text only the calendar-year limb has that escape; reading it into the 90-day limb
      // would manufacture a route the constitution does not grant. The only exemption that
      // reaches here is for rule-mandated trims, migrations and cycle-overlay adjustments —
      // which covers several v11.1 items individually, but not the amendment as a whole.
      met: morDays <= 0,
      clearsOn: a.moratoriumEndsOn,
      detail: a.documentedTrigger
        ? `A documented trigger is recorded (${a.documentedTrigger}) but does not reach this limb — Article VI grants that escape only to the once-per-calendar-year redesign limb. The 90-day clock still runs to ${fmt(a.moratoriumEndsOn)}.`
        : morDays <= 0
          ? `Cleared ${fmt(a.moratoriumEndsOn)}, counted from v11.0's change to every target on ${fmt(a.lastRuleChangeOn)}.`
          : `Ends ${fmt(a.moratoriumEndsOn)} — ${morDays} day${morDays === 1 ? "" : "s"} to run, counted from v11.0's change to every target on ${fmt(a.lastRuleChangeOn)}. These are discretionary target changes, so no rule-mandated exemption applies.`,
    },
    {
      id: "drafting",
      label: "Internally consistent bands",
      met: defects.length === 0,
      detail: defects.length === 0
        ? `Every soft band sits inside its own hard floor and cap.${resolved.length ? ` Reached by clipping ${resolved.length} band${resolved.length === 1 ? "" : "s"} (FWRA ±2.4, SMH ±2) — see the corrections below; no hard bound moved.` : ""}`
        : `${defects.map((f) => f.ticker).join(" and ")} ${defects.length === 1 ? "has a soft band that escapes its" : "have soft bands that escape their"} own hard floor. The document controls, so this is the owner's to resolve — the app will not pick a reading.`,
    },
    {
      id: "ratification",
      label: "Owner ratification",
      met: a.ratifiedOn !== null,
      detail: a.ratifiedOn ? `Ratified ${fmt(a.ratifiedOn)}.` : "Not ratified. v11.0 continues to govern every live contribution.",
    },
  ]

  // The constraint that BINDS is the one clearing last, not the one listed first. Naming
  // the first unmet gate would have this page report the cooling-off as the blocker while
  // the moratorium runs two months longer — technically true, practically misleading.
  const unmet = gates.filter((g) => !g.met)
  const dated = unmet.filter((g) => g.clearsOn)
  const binding = dated.length
    ? dated.reduce((a2, b) => (a2.clearsOn! >= b.clearsOn! ? a2 : b))
    : unmet[0]

  return {
    version: a.version,
    status: AMENDMENT_STATUS,
    gates,
    adoptable: unmet.length === 0,
    blockedBy: binding?.label ?? null,
    unmet: unmet.map((g) => g.label),
    // "In force" and "was allowed to be in force" are different questions, and after an
    // override they have different answers. Keeping them as separate fields is what stops
    // a caller collapsing the two and reporting the adoption as clean.
    adoptedWithOverride: AMENDMENT_STATUS === "ratified" && unmet.some((g) => g.id !== "ratification"),
  }
}

// ── What ratification would admit ────────────────────────────────────────────
// Declared here so the transition is a reviewable diff rather than a scramble, and so
// the identity/governance boundary stays explicit: an instrument's IDENTITY (what it
// is, where it is domiciled, what it holds) is a fact and is recognised immediately;
// its GOVERNED STATUS is a rule and waits for Article VI.

/** Governance grouping that ratification would add. FWRA and VWRA track the same FTSE
 *  All-World index through different instruments with different ISINs — never conflated
 *  for storage or cost basis, aggregated as one core sleeve for targets and bands,
 *  exactly as SMGB already folds into SMH. */
export const V11_1_SLEEVE_ALIASES: Record<string, string> = { FWRA: "VWRA" }

/** Tickers ratification would admit to the governed universe. */
export const V11_1_ADMITTED_TICKERS = ["FWRA", "DBMF"] as const

/** Non-US-sited as a matter of fact, not of ratification: FWRA is Irish-domiciled
 *  (IE000716YHJ7) and DBMF Luxembourg-domiciled (LU2951555585). Neither carries US
 *  estate surface, whether or not the amendment is ever adopted. */
export const V11_1_UCITS_TICKERS = ["FWRA", "DBMF"] as const

/** Applied by lib/instrument-identity.ts and lib/approved-alternatives.ts. Returns the
 *  additions only once the amendment is in force, so a live holding cannot be routed
 *  on unratified numbers. */
export function amendmentAdditionsInForce(): boolean {
  return AMENDMENT_STATUS === "ratified" && V11_1_AMENDMENT.ratifiedOn !== null
}
