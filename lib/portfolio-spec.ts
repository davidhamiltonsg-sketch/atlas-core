// ─────────────────────────────────────────────────────────────────────────────
// Portfolio Spec — the SINGLE source of every governed rule NUMBER.
//
// Increment 1 of the ground-up migration: one canonical, machine-readable definition
// of each portfolio's rule set. The rest of the codebase derives from this (the DB seed,
// the SBR fund registry) or is pinned to it by scripts/check-spec.ts (the Atlas constants,
// the look-through combined ceiling, the SBR globals). A rule value that lives here cannot
// drift from the engine, the seed, or the served doc, because the contract check fails the
// moment they disagree.
//
// This file holds ONLY numbers and tickers — no prose, colours, or presentation. Those stay
// with the experience layer (constitutions.ts / core-holdings.ts), which compose them with
// the numbers derived from here.
// ─────────────────────────────────────────────────────────────────────────────

import {
  RATIFIED_ATLAS,
  ratifiedSleeve,
  type BitcoinCyclePhaseKey,
  type RatifiedBand,
} from "@/lib/ratified/atlas-v1-3"

export interface ReturnAssumption {
  conservative: number
  base: number
  aggressive: number
}

/**
 * A single-value ceiling, or one that moves with the Bitcoin halving cycle.
 *
 * The v11 spec typed IBIT's cap as a plain `number` and warned in a comment: "never read
 * this field directly for BTC". Six call sites read it directly anyway, each re-implementing
 * `isBitcoinSleeveTicker(t) ? getBitcoinSleeveHardCap() : f.hardCap`. The union says the same
 * thing where the compiler can enforce it, and `atlasHardCapPct` is the one place the
 * overlay is applied.
 */
export type AtlasHardCap =
  | { kind: "fixed"; pct: number | null }
  | { kind: "cycle"; phases: Record<BitcoinCyclePhaseKey, number> }

export interface AtlasFundSpec {
  /** The sleeve key as v1.2 §5.1 names it: VWRA, SMHLN, VFEA, MMLP, IBIT. */
  ticker: string
  /** §5.1 target weight (%). */
  target: number
  /**
   * §5.2 soft band, as an explicit low/high pair.
   *
   * NOT a symmetric ±band. Three of the five sleeves are asymmetric — VFEA is −3/+2, MMLP
   * −1/+2, IBIT −3/+2 — and a single `band: number` cannot represent any of them. v11's
   * `band` field is deleted rather than kept as a derived convenience, because a derived
   * midpoint would silently widen the tight side of every asymmetric sleeve.
   */
  soft: RatifiedBand
  /** §5.2 hard band ceiling — see AtlasHardCap. Read through atlasHardCapPct(). */
  hardCap: AtlasHardCap
  /** §5.2 hard band floor (%). Zero is a real floor (MMLP), never an absence. */
  hardFloor: number | null
  expectedReturn?: ReturnAssumption
  isin?: string
  cusip?: string
  exchange?: string
  /**
   * US-sited for estate purposes under the STANDING reading of §11.
   *
   * Every mandated v1.2 vehicle is false: A-ESTATE-1 holds IBIT to be non-US-situs (a
   * Delaware statutory grantor trust whose sole asset is bitcoin, so situs follows the
   * underlying and bitcoin is not stock of a domestic corporation under IRC §2104(a)).
   * That is owner policy, not IRS guidance — see usSitusIfRevoked.
   */
  usSitus?: boolean
  /**
   * US-sited if A-ESTATE-1 is revoked. IBIT is the entire contingent stack.
   *
   * Modelled separately from `usSitus` because the two answer different questions: what the
   * estate exposure IS today, and what it BECOMES the moment the owner withdraws an
   * assumption they wrote themselves. Collapsing them into one flag would make the
   * revocation path invisible until it was exercised.
   */
  usSitusIfRevoked?: boolean
}

export interface SbrFundSpec {
  ticker: string
  target: number          // target weight (%)
  rangeLow: number        // comfortable range lower bound (%)
  rangeHigh: number       // comfortable range upper bound (%)
  hardCap: number | null  // hard cap (%)
  floor?: number          // safety floor (BTC, DBMFE) (%)
  /** Held at its standing target weight but never a contribution destination — see
   *  lib/sbr-engine.ts's route(), which excludes any such fund from every
   *  destination-selection path while still weighing it in NAV, drift and hard-cap
   *  monitoring like any other holding. Currently only A35. */
  contributionsClosed?: boolean
  expectedReturn?: ReturnAssumption
  isin?: string
  cusip?: string
  exchange?: string
  /**
   * The currency the fund's market price is quoted in — the single source for
   * "what currency is this price". DBMFE is the one governed fund quoted in EUR
   * ("R EUR" share class, Euronext Paris); every other SBR fund is quoted in USD
   * except A35 (SGX, SGD). Any code that turns a price into SGD must read this
   * field and convert through lib/fx-cache — never assume a price is already SGD.
   * Added after the 16 Nov 2026 incident where DBMFE's €132.76 quote was treated
   * as S$132.76, understating its value by the EUR/SGD factor and routing the
   * month's cash to an already-overweight sleeve.
   */
  currency?: "USD" | "EUR" | "SGD"
}

// ── §10 governance periods — the waiting rules, as NUMBERS ──────────────────
//
// Every value here is READ FROM the ratified document (lib/ratified/atlas-v1-3.ts), not
// transcribed. These were prose-only until v11.2, appearing as literal text in the registry,
// the rule cards, the generator and the served documents — six places with no relationship
// to each other, where changing the period meant a text sweep and hoping nothing was missed.
//
// v1.2 RESTORES the long periods v11.2–v11.4 had shortened. That is a reversal, not a drift:
// v11.2 cut cooling-off 30 → 7, v11.3 capped every waiting period at 7 days, and v11.4
// replaced the 90-day moratorium with a 7-day spacing rule plus a four-per-rolling-year
// budget. v1.2 is a standalone ratification with no amendment history to carry forward, and
// it sets 30-day cooling-off, a 90-day target-weight moratorium, and ONE full redesign per
// CALENDAR year.
//
// MAX_GOVERNANCE_PERIOD_DAYS is deleted. It was v11.3's ceiling ("no governance waiting
// period may exceed 7 days"), and under v1.2 both the cooling-off and the moratorium exceed
// it by design. Keeping it would have meant either a ceiling that every period violates or
// silently raising it to 90, which would assert a rule v1.2 does not contain.
//
// The rolling-year redesign BUDGET is also gone. v11.4 chose a rolling window deliberately,
// because a calendar reset permits N redesigns in December and N more in January. v1.2 says
// calendar year, and at a budget of ONE the burst it guards against is two redesigns eight
// weeks apart — materially different from v11.4's eight. The document's reading governs.

export const GOVERNANCE_PERIODS = {
  /** Days between filing written evidence and the earliest permitted adoption. §10's sole
   *  exception is unchanged: a legal or operational emergency that makes delay unsafe. */
  coolingOffDays: RATIFIED_ATLAS.governance.coolingOffDays,
  /** Minimum days between two changes to a target weight, band or hard cap (§10). */
  redesignMoratoriumDays: RATIFIED_ATLAS.governance.targetWeightMoratoriumDays,
  /** Full structural redesigns permitted per CALENDAR year. One, under v1.2. */
  redesignsPerCalendarYear: RATIFIED_ATLAS.governance.redesignsPerCalendarYear,
  /** Hours to wait before an unscheduled discretionary sale. Behavioural rather than
   *  procedural: it guards the panic sale, not the rule change. */
  unscheduledSaleCoolingHours: RATIFIED_ATLAS.governance.unscheduledSaleCoolingHours,
} as const

// ── Atlas Core (David · USD · to 2045) ───────────────────────────────────────
//
// Constitution v1.2, ratified 1 September 2026. A standalone document, not an amendment to
// the v11.x lineage — its own ratification note says "This is the first version; there is no
// prior amendment history to carry forward."
//
// EVERY NUMBER BELOW IS READ FROM THE RATIFIED DOCUMENT. What remains in this file is the
// part the document does not carry: instrument identifiers, the estate-situs reading, and the
// forecast cone. Each is annotated where it appears.
//
// What changed from v11.4, in one place, because it is a large reset:
//   VWRA   57.4 ±2.4 (55/70), migrating to FWRA   →  66, soft 61–71, hard 58–75. No FWRA.
//   SMH    10 ±2 (8/18)                           →  SMHLN 8, soft 6–10, hard 5–12
//   VFEM   12 ±3 (6/18), IE00B3VVMM84             →  VFEA 14, soft 11–16, hard 8–18,
//                                                    IE00BK5BR733 — a DIFFERENT fund
//   BTC    5.6 ±1.5 (2/8), cycle 10/8/6           →  IBIT 8, soft 5–10, floor 3,
//                                                    cycle 12/10/8
//   MMLP   retired at target 0                    →  restored: 4, soft 3–6, hard 0–8
//   V      5, cap 6                               →  REMOVED
//   DBMF   10 ±2.5 (5/15)                         →  REMOVED
// Neither Visa nor DBMF is held, so their removal strands nothing.

/** Instrument identifiers. The document names the vehicles in prose (§5.1); these are the
 *  machine identifiers the broker feed matches on, and they are the only fund-level values
 *  in this file that are not read from the ratified block. */
const ATLAS_INSTRUMENTS: Record<string, Pick<AtlasFundSpec, "isin" | "cusip" | "exchange" | "usSitus" | "usSitusIfRevoked">> = {
  VWRA:  { isin: "IE00BK5BQT80", exchange: "LSE", usSitus: false },
  SMHLN: { isin: "IE00BMC38736", exchange: "LSE", usSitus: false },
  VFEA:  { isin: "IE00BK5BR733", exchange: "LSE", usSitus: false },
  MMLP:  { isin: "IE00BKPTXQ89", exchange: "LSE", usSitus: false },
  // A-ESTATE-1: non-US-situs as owner policy, US-sited if that assumption is revoked.
  IBIT:  { cusip: "46438F101", exchange: "NASDAQ", usSitus: false, usSitusIfRevoked: true },
}

/**
 * Forecast return cone.
 *
 * The BASE case is derived, not assumed. §9's `return_contribution_pts` gives each sleeve's
 * contribution to the portfolio's expected return in percentage points (VWRA 4.63, SMHLN
 * 0.77, VFEA 1.12, MMLP 0.26, IBIT 0.98 — summing to the ratified 7.76%). Dividing by the
 * sleeve's target weight recovers the per-asset expectation the document was built on.
 *
 * The CONE — conservative and aggressive — is NOT in the document, which states a single
 * expected return per sleeve and models dispersion through the correlation matrix instead.
 * So the cone stays an app assumption, and the honest way to carry it across a rule change is
 * to preserve the WIDTH the app was already calibrated to while re-centring it on the
 * ratified expectation. The offsets below are v11.4's own spreads about its own base, carried
 * onto the new base; the sleeve each was carried from is named.
 *
 * This is a modelling choice, not a ratified rule, and it is the one place in this file where
 * a number is neither read from the document nor an instrument identifier.
 */
const FORECAST_CONE_OFFSETS: Record<string, { down: number; up: number; carriedFrom: string }> = {
  VWRA:  { down: 3.5,  up: 3.5,  carriedFrom: "v11.4 VWRA 5.0 / 8.5 / 12.0" },
  SMHLN: { down: 7.5,  up: 6.5,  carriedFrom: "v11.4 SMH 4.0 / 11.5 / 18.0" },
  VFEA:  { down: 7.0,  up: 5.0,  carriedFrom: "v11.4 VFEM 2.0 / 9.0 / 14.0" },
  MMLP:  { down: 6.0,  up: 4.0,  carriedFrom: "v11.4 MMLP 1.0 / 7.0 / 11.0" },
  IBIT:  { down: 22.0, up: 13.0, carriedFrom: "v11.4 BTC -10.0 / 12.0 / 25.0" },
}

/** Per-sleeve base expectation, recovered from §9's return contributions. Returns a DECIMAL
 *  rate (0.0702), matching what the forecast engine consumes. */
function ratifiedExpectedReturn(ticker: string): ReturnAssumption | undefined {
  const contribution = RATIFIED_ATLAS.returnContributionPts[ticker]
  const sleeve = ratifiedSleeve(ticker)
  const cone = FORECAST_CONE_OFFSETS[ticker]
  if (contribution === undefined || !sleeve || !cone || sleeve.target === 0) return undefined
  const base = (contribution / sleeve.target) * 100
  const round2 = (x: number) => Math.round(x * 100) / 100
  return {
    conservative: round2(base - cone.down) / 100,
    base: round2(base) / 100,
    aggressive: round2(base + cone.up) / 100,
  }
}

const ATLAS_FUNDS: AtlasFundSpec[] = RATIFIED_ATLAS.sleeves.map((sleeve) => ({
  ticker: sleeve.ticker,
  target: sleeve.target,
  soft: sleeve.soft,
  hardCap: sleeve.hardCap,
  hardFloor: sleeve.hardFloor,
  ...ATLAS_INSTRUMENTS[sleeve.ticker],
  ...(ratifiedExpectedReturn(sleeve.ticker) ? { expectedReturn: ratifiedExpectedReturn(sleeve.ticker) } : {}),
}))

export const ATLAS_SPEC = {
  id: "atlas-core",
  /** Document identity, carried so every surface derives its label instead of typing it. */
  version: RATIFIED_ATLAS.version,
  ratified: RATIFIED_ATLAS.ratified,
  contentHash: RATIFIED_ATLAS.contentHash,
  currency: "USD",
  monthlyContribution: RATIFIED_ATLAS.contributions.monthly,
  annualJanuaryBoost: RATIFIED_ATLAS.contributions.annualLump,
  horizonYear: 2045,
  forecastBenchmarksAsOf: "Aug 2026",
  funds: ATLAS_FUNDS,
  /** §5.5 — the pair carries a measured 0.71 correlation, the highest in the book. `soft` is
   *  the document's WATCH line (24), not its combined target (22): the two members sum to
   *  exactly 22 by construction, so treating the target as a soft ceiling would put the book
   *  permanently on its own warning line. */
  combinedTech: {
    tickers: [...RATIFIED_ATLAS.combined.tickers] as string[],
    target: RATIFIED_ATLAS.combined.target,
    soft: RATIFIED_ATLAS.combined.watch,
    hard: RATIFIED_ATLAS.combined.hard,
  },
  /** §6 look-through concentration watches. The document says watch / hard_review; the app
   *  has said soft / hard since before this document existed. Same numbers, app's names. */
  lookThroughSectors: {
    semiconductor: RATIFIED_ATLAS.lookThrough.semiconductor,
    digital:       RATIFIED_ATLAS.lookThrough.digital,
    us:            RATIFIED_ATLAS.lookThrough.us,
  },
  singleCompany: RATIFIED_ATLAS.lookThrough.singleCompany,
  sourceStalenessDays: RATIFIED_ATLAS.lookThrough.sourceStalenessDays,
  /** §10's fixed limb of the external-reserve floor. The opex limb needs a figure the app
   *  does not hold — see OPERATING_ASSUMPTIONS.externalReserveRule. */
  externalReserveFloorSgd: RATIFIED_ATLAS.governance.externalReserveFloorSgd,
  bitcoinCycleCaps: RATIFIED_ATLAS.bitcoinCycleCaps,
} as const

/**
 * The hard cap in force for a sleeve, given the live Bitcoin cycle phase.
 *
 * The ONE place the §5.3 overlay is applied. Every caller must supply the phase, because
 * there is no reading of IBIT's cap that does not depend on it — which is exactly what the
 * v11 code's "never read this field directly" comment was asking for and could not enforce.
 */
export function atlasHardCapPct(fund: AtlasFundSpec, phase: BitcoinCyclePhaseKey): number | null {
  return fund.hardCap.kind === "fixed" ? fund.hardCap.pct : fund.hardCap.phases[phase]
}

/**
 * The cap to STORE where no cycle phase is available — DB seed rows, the static registry
 * table, the served constitution document.
 *
 * The normal-phase value, which is exactly what v11 stored and what every one of those
 * surfaces already re-resolves at render through the overlay. Named separately from
 * atlasHardCapPct so the two uses are distinguishable in a code search: one is "the rule
 * right now", the other is "the baseline written into a row". A caller that renders a
 * verdict must use atlasHardCapPct with a live phase, never this.
 */
export function atlasStoredHardCapPct(fund: AtlasFundSpec): number | null {
  return atlasHardCapPct(fund, "normal")
}

/**
 * The single ± number to store where a schema has one column for a band.
 *
 * `Holding.toleranceBand` predates asymmetric bands and cannot hold one. Three of the five
 * v1.2 sleeves ARE asymmetric (VFEA −3/+2, MMLP −1/+2, IBIT −3/+2), so a stored ± is a
 * PROJECTION, and the only safe projection is the TIGHTER side: a band that is too narrow
 * raises an alert early, while one that is too wide stays silent through a real breach.
 *
 * Every surface that renders a band should read `fund.soft` directly and show both edges.
 * This exists for the storage column, not for display.
 */
export function atlasStoredToleranceBand(fund: AtlasFundSpec): number {
  return Math.min(fund.target - fund.soft.low, fund.soft.high - fund.target)
}

/**
 * The soft band in force, clamped to the live hard cap.
 *
 * §5.3 fixes IBIT's soft band at 5–10% while flexing its cap 12 / 10 / 8, so in a bear phase
 * the soft TOP sits two points ABOVE the hard cap — a sleeve could read as "inside its
 * comfortable band" while breaching a hard ceiling. Clamping only ever restricts, so §10.4
 * permits it on logging; rendering the unclamped band would be the actual rule change.
 */
export function atlasSoftBand(fund: AtlasFundSpec, phase: BitcoinCyclePhaseKey): RatifiedBand {
  const cap = atlasHardCapPct(fund, phase)
  if (cap === null || fund.soft.high <= cap) return fund.soft
  return { low: Math.min(fund.soft.low, cap), high: cap }
}

// ── Silicon Brick Road (Dami · SGD · flexible medium-term growth) ────────────
export const SBR_SPEC = {
  id: "silicon-brick-road",
  currency: "SGD",
  monthlyContribution: 1000,
  targetValue: 0,
  hasFixedTarget: false,
  planningHorizonMonths: 120,
  forecastBenchmarksAsOf: "Jun 2026",
  // v1.1 reinstated A35 (ABF Singapore Bond Index Fund) at its historical 5% target, held but
  // contributionsClosed. v1.3 corrects that target on the fund holder's explicit instruction
  // (no bond ballast wanted): rather than topping A35 back up toward a stale 5% it was never
  // actually funded to reach after contributions stopped, its target is REBASED to what it
  // actually holds today (a live-reconciled 3.58% as of Sep 2026 — 440 units at its Sep 2026
  // SGX price against total SBR value) and CAPPED there. A35 is not being sold — it stays a
  // governed position indefinitely, still contributionsClosed, now with its hard cap AND
  // soft-band ceiling set to that same figure so any further drift upward (price
  // appreciation, since nothing can buy more of it) triggers a real review rather than being
  // silently absorbed. This is the same "held, not funded" treatment IBKR already has, not an
  // exit. The gap this correction actually frees up — 5% minus 3.58%, i.e. 1.42 points, NOT
  // the full 5% a straight-to-zero exit would have released — goes ONLY to the growth stack
  // (VWRA/EQAC/SMH/BTC), scaled up proportionally by the same ×1.0178 factor. DBMFE and IBKR
  // are deliberately held flat: DBMFE is itself a ballast/diversifier (its whole reason for
  // existing is the same uncorrelated-downside role A35 played, just via managed futures
  // instead of bonds), and growing it would work against the "no more ballast" instruction
  // rather than serve it; IBKR was already contributionsClosed in v1.2 for an unrelated
  // reason (a one-off issuance, not a target level). Band/floor/hard cap on the four growth
  // funds scale by the same factor, preserving each fund's relative tightness. This whole
  // sequence — v1.1's reinstatement, v1.2's IBKR closure, this correction — is one continuous
  // redesign carried out over a few days, not a series of independent structural redesigns
  // each separately invoking the once-per-year rule; see the "Redesign moratorium" rule card.
  funds: [
    { ticker: "VWRA", target: 61.89, currency: "USD", rangeLow: 58.01, rangeHigh: 67.68, hardCap: 72.52, isin: "IE00BK5BQT80", exchange: "LSE", expectedReturn: { conservative: 0.05, base: 0.085, aggressive: 0.12 } },
    { ticker: "EQAC", target: 9.67, currency: "USD", rangeLow: 7.26, rangeHigh: 12.09, hardCap: 14.50, isin: "IE00BFZXGZ54", exchange: "LSE", expectedReturn: { conservative: 0.05, base: 0.105, aggressive: 0.15 } },
    { ticker: "SMH", target: 4.83, currency: "USD", rangeLow: 3.62, rangeHigh: 6.05, hardCap: 9.67, isin: "IE00BMC38736", exchange: "LSE", expectedReturn: { conservative: 0.04, base: 0.115, aggressive: 0.18 } },
    // hardCap here is the "normal"-phase baseline only — Article II's halving-cycle overlay
    // (lib/bitcoin-cycle.ts) live-overrides it to 10 (post-halving bull) or 6 (bear) at every
    // governance and routing call site; never read this field directly for BTC.
    // hardCap stays the unscaled policy baseline (8) rather than scaled — per the comment
    // above, it's never read directly for BTC anyway, and a scaled number next to the cycle
    // overlay's own fixed 10/8/6 table would read as a typo rather than the decorative
    // fallback it is.
    { ticker: "BTC", target: 4.83, currency: "USD", rangeLow: 3.62, rangeHigh: 6.05, floor: 1.93, hardCap: 8, cusip: "46438F101", exchange: "NASDAQ", expectedReturn: { conservative: -0.10, base: 0.12, aggressive: 0.25 } },
    // Held flat through the v1.1 A35 reinstatement, v1.2's IBKR closure and this A35 rebase —
    // deliberately never scaled at any step (see the file-level comment above for why), so
    // its own target/band/hard cap are still its original, un-rescaled numbers.
    { ticker: "DBMFE", target: 14.25, currency: "EUR", rangeLow: 10.69, rangeHigh: 17.81, floor: 7.13, hardCap: 21.38, isin: "LU2951555403", exchange: "EURONEXT PARIS", expectedReturn: { conservative: 0.00, base: 0.06, aggressive: 0.10 } },
    // Admitted once the account was found actually holding it (a small IBKR Flex-confirmed
    // position, not a deliberate allocation): the broker's own listed stock, distinct from
    // "IBKR" the broker itself referenced elsewhere in this file. A one-off issuance the
    // owner holds rather than an ongoing accumulation target — contributionsClosed: true,
    // the same treatment A35 now has below: routing never buys more of it, ever, while it
    // still counts fully in NAV and drift like any other holding. hardCap is null since
    // nothing can ever purchase this fund again to trigger one (unlike A35 below, its actual
    // held weight sits well inside its target already, so a price-drift review trigger isn't
    // needed here the way it is for A35). No percentage was displaced by this closure — the
    // target stays exactly where it was, held rather than funded.
    { ticker: "IBKR", target: 0.95, currency: "USD", rangeLow: 0, rangeHigh: 1.9, hardCap: null, contributionsClosed: true, cusip: "45841N107", exchange: "NASDAQ", expectedReturn: { conservative: -0.15, base: 0.07, aggressive: 0.20 } },
    // v1.3: target REBASED from its stale 5% to 3.58% — a live reconciliation of what the
    // account actually holds (440 units, Sep 2026), not a step toward zero. A35 is not being
    // sold; it is held, contributionsClosed, indefinitely, the same "held, not funded"
    // treatment as IBKR above. rangeHigh is pinned to target (so sitting at 3.58% reads as
    // on-target, not a watch) and hardCap gets only a slim 0.02pp of headroom above that
    // (3.60, not 3.58) — evaluateFundLimits' hard-cap check is inclusive (>=), so a hard cap
    // exactly equal to target would misread today's own reconciliation as an immediate
    // breach. The slim headroom keeps this functioning as a real cap — routing already can't
    // buy more of it, and price appreciation past ~3.60% still surfaces as a review-worthy
    // signal — without falsely flagging the day-one starting point itself. Re-verify this
    // figure at the next reconciliation — SBR is manual-snapshot-only, so it moves only when
    // a real snapshot is entered.
    { ticker: "A35", target: 3.58, currency: "SGD", rangeLow: 0, rangeHigh: 3.58, hardCap: 3.60, contributionsClosed: true, isin: "SG1S08926457", exchange: "SGX", expectedReturn: { conservative: 0.02, base: 0.03, aggressive: 0.04 } },
  ] as SbrFundSpec[],
  // Derived the same way as Atlas's own combinedTech rule: each fund's own hard cap summed
  // (EQAC 14.50 + SMH 9.67 = 24.17 hard) and soft-band tops summed (12.09 + 6.05 = 18.14) —
  // re-derived from this rebase's growth-stack rescale above, not left at the v1.2 pair.
  combined: { tickers: ["EQAC", "SMH"], warning: 18.14, hard: 24.17, resume: 18.14 },
  totalEquityMaxPct: 90,
  drawdownTriggerPct: 30,
  skipAtHighPct: 0,
  phases: [{ key: "GROWTH", min: 0, max: null }],
} as const

// Both portfolios buy whole exchange-traded units. Cash that cannot fund the next
// whole unit after FX and commission remains in the portfolio-specific DCA bank.
/** The reporting currency for a constitution — the single source for "USD base vs SGD".
 *  Toward the money-boundary pillar: callers should use this instead of `isSbr ? "SGD" : "USD"`. */
export function reportingCurrencyForConstitution(id: string): "USD" | "SGD" {
  return id === SBR_SPEC.id ? SBR_SPEC.currency : ATLAS_SPEC.currency
}

/** Look up a fund spec by ticker. */
export function atlasFund(ticker: string): AtlasFundSpec | undefined {
  return ATLAS_SPEC.funds.find((f) => f.ticker === ticker)
}
export function sbrFund(ticker: string): SbrFundSpec | undefined {
  return SBR_SPEC.funds.find((f) => f.ticker === ticker)
}
