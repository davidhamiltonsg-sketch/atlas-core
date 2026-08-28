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

export interface ReturnAssumption {
  conservative: number
  base: number
  aggressive: number
}

export interface AtlasFundSpec {
  ticker: string
  target: number          // Art. VI target weight (%)
  band: number            // Art. VIII symmetric drift tolerance (± %)
  hardCap: number | null  // Art. VII single-position hard cap (%)
  driftLow?: number       // Art. VIII hard-underweight trigger (%)
  amberHigh?: number      // soft/amber zone upper bound below the cap (%)
  expectedReturn?: ReturnAssumption
  hardFloor?: number | null
  isin?: string
  cusip?: string
  exchange?: string
  /** Permanently US-sited for estate-tax purposes (v11 Art. VII) — no UCITS wrapper exists
   *  for this exposure, so it is a standing, accepted exception rather than a migration item. */
  usSitus?: boolean
}

export interface SbrFundSpec {
  ticker: string
  target: number          // target weight (%)
  rangeLow: number        // comfortable range lower bound (%)
  rangeHigh: number       // comfortable range upper bound (%)
  hardCap: number | null  // hard cap (%)
  floor?: number          // safety floor (A35) (%)
  expectedReturn?: ReturnAssumption
  isin?: string
  cusip?: string
  exchange?: string
}

// ── Article VI governance periods — the waiting rules, as NUMBERS ────────────
//
// These were prose-only until v11.2. "30-day cooling-off" appeared as literal text in the
// registry, the rule cards, the generator and the served documents, plus one hardcoded
// expiry DATE in lib/pending-amendment.ts — six places with no relationship to each other.
// Changing the period meant a text sweep and hoping nothing was missed. They are numbers
// now, contract-checked like every other governed value.
//
// v11.2 (governance meeting, 19 Aug 2026): cooling-off reduced 30 → 7 days, all areas.
// v11.3 (owner instruction, 19 Aug 2026): NO governance waiting period may exceed 7 days —
// "nimble but adequate to reduce emotional decision making". The redesign moratorium falls
// 90 → 7 to comply; the 72-hour sale wait was already inside the ceiling and is unchanged.

/** The ceiling every governance waiting period must respect. Expressed as a rule rather
 *  than applied by hand, so a future period cannot quietly reintroduce a long wait —
 *  scripts/check-spec.ts fails if any value below exceeds it. */
export const MAX_GOVERNANCE_PERIOD_DAYS = 7

export const GOVERNANCE_PERIODS = {
  /** Days between filing written evidence and the earliest permitted adoption. Applies to
   *  both constitutions. Article VI's sole exception is unchanged: a legal or operational
   *  emergency that makes delay unsafe. This is the "sleep on it" period — the one that
   *  actually answers the emotional-decision concern, because it sits between deciding and
   *  acting on THIS change. */
  coolingOffDays: 7,
  /** Minimum days between two changes to a target weight, band or hard cap.
   *
   *  v11.4 splits what the old 90-day moratorium was doing into its two separate jobs.
   *  This one is SPACING and latency: no two redesigns closer than a week, and never a
   *  wait longer than a week. The rate limit moved to redesignsPerRollingYear below.
   *
   *  The 90-day number was never really about spacing — at 90 days it happened to permit
   *  about four redesigns a year, and that annual figure was the control that mattered.
   *  Keeping the rate at four while dropping the wait to seven days is what makes this
   *  nimble without becoming unlimited. */
  redesignMoratoriumDays: 7,
  /** Discretionary redesigns permitted in any ROLLING 12 months.
   *
   *  Four, matching both the old 90-day moratorium's effective rate and the Quarterly
   *  Review cadence this document already runs on — one discretionary redesign per
   *  quarterly review is the natural rhythm.
   *
   *  ROLLING, not calendar. A calendar-year reset permits four in December and four in
   *  January — eight redesigns in eight weeks, which is precisely the burst this control
   *  exists to prevent. The constitution's older "once per calendar year" phrasing for
   *  full structural redesign is left as written; this is a deliberate divergence and is
   *  recorded as one.
   *
   *  NOT a waiting period, so MAX_GOVERNANCE_PERIOD_DAYS does not apply. Exhausting the
   *  budget does not make you wait — it makes you stop until a slot ages out, which can
   *  be far longer than seven days. That is the trade being made knowingly: latency stays
   *  short, frequency is bounded, and the two are no longer the same dial. */
  redesignsPerRollingYear: 4,
  /** Hours to wait before an unscheduled discretionary sale. Behavioural rather than
   *  procedural: it guards the panic sale, not the rule change. Three days, already inside
   *  the 7-day ceiling, so v11.3 leaves it alone. */
  unscheduledSaleCoolingHours: 72,
} as const

// ── Atlas Core (David · USD · to 2045) ───────────────────────────────────────
export const ATLAS_SPEC = {
  id: "atlas-core",
  currency: "USD",
  monthlyContribution: 3000,
  annualJanuaryBoost: 20000,
  horizonYear: 2045,
  forecastBenchmarksAsOf: "Jun 2026",
  // v11.1 — ADOPTED 19 Aug 2026 by explicit owner override of Article VI. Neither the
  // 30-day cooling-off (17 Sep) nor the 90-day redesign moratorium (15 Nov) had run; the
  // owner directed adoption regardless. lib/pending-amendment.ts carries the override
  // record and the unmet gates verbatim, so the app never represents this as compliant.
  //
  // MMLP retired; the managed-futures sleeve (DBMF) admitted; the semiconductor satellite
  // trimmed; the core migrating VWRA -> FWRA by accumulation.
  //
  // The core sleeve stays KEYED ON VWRA deliberately. FWRA aliases into it, so the two
  // aggregate as one sleeve for targets, bands and ceilings exactly as Article III
  // requires, while the held VWRA rows keep their own storage, cost basis and history.
  // New money routes to FWRA through the accumulation pair in lib/constants.ts — the same
  // mechanism BTC -> IBIT already uses. Re-keying the row to FWRA would have orphaned the
  // live VWRA holding, which Article VII says is explicitly NOT legacy.
  funds: [
    { ticker: "VWRA", target: 57.4, band: 2.4, hardFloor: 55, hardCap: 70, driftLow: 55, isin: "IE00BK5BQT80", exchange: "LSE", expectedReturn: { conservative: 0.05, base: 0.085, aggressive: 0.12 } },
    { ticker: "SMH", target: 10, band: 2, hardFloor: 8, hardCap: 18, driftLow: 8, isin: "IE00BMC38736", exchange: "LSE", expectedReturn: { conservative: 0.04, base: 0.115, aggressive: 0.18 } },
    // VFEM is the Irish-domiciled successor to legacy VWO (same Vanguard FTSE EM index
    // family) — a permanent EM satellite, not a migration remnant (Art. VII). Trimmed 0.1
    // by v11.1 to place SMH + VFEM at exactly the 22% combined soft ceiling.
    { ticker: "VFEM", target: 12, band: 3, hardFloor: 6, hardCap: 18, driftLow: 6, isin: "IE00B3VVMM84", exchange: "LSE", expectedReturn: { conservative: 0.02, base: 0.09, aggressive: 0.14 } },
    // hardCap here is the "normal"-phase baseline only — Article II's halving-cycle overlay
    // (lib/bitcoin-cycle.ts) live-overrides it to 10 (post-halving bull) or 6 (bear) at every
    // governance and routing call site; never read this field directly for BTC.
    { ticker: "BTC", target: 5.6, band: 1.5, hardFloor: 2, hardCap: 8, driftLow: 2, cusip: "46438F101", exchange: "NASDAQ", usSitus: true, expectedReturn: { conservative: -0.10, base: 0.12, aggressive: 0.25 } },
    // Visa — the first (and only) direct single-stock position. The proposal's row (soft
    // band 4-6 with a hard cap AT the 5 target) is internally contradictory — a soft band
    // cannot extend above the hard cap, and at-cap-equals-breach boundary semantics would
    // flag a permanent breach at target. Implemented as the coherent reading: hard review
    // at 6 (the soft-band top); contribution-first routing already never BUYS V above its
    // 5 target, which is the "no size drift" the rule is actually after. Ratified on this
    // reading with v11.0 (adopted 17 Aug 2026): the cap is 6, deliberately above the 5 target.
    { ticker: "V", target: 5, band: 1, hardFloor: null, hardCap: 6, cusip: "92826C839", exchange: "NYSE", usSitus: true, expectedReturn: { conservative: 0.03, base: 0.10, aggressive: 0.14 } },
    // The managed-futures diversifier — the only sleeve in the book that is not equity beta,
    // and the successor to the retired MMLP role. The 5% FLOOR exists because letting it
    // drift toward zero would quietly undo the amendment. The 15% cap bounds the WRAPPER
    // (live since Mar 2025, ~$117m, swap-based), not the strategy. Held on ONE measurable
    // property: low correlation to the equity core sustained through drawdowns. Sold only
    // on a written Article II.I finding that the property has failed — never on
    // underperformance, which is expected and is the price of the insurance.
    //
    // Liquidity is the live constraint, not size: the LSE line (DBMG) averages ~$317k a day
    // and the Paris line (DBMF) ~$491k. Work orders with a limit; never at market.
    { ticker: "DBMF", target: 10, band: 2.5, hardFloor: 5, hardCap: 15, driftLow: 5, isin: "LU2951555585", exchange: "LSE", expectedReturn: { conservative: 0.00, base: 0.06, aggressive: 0.10 } },
    // MMLP — RETIRED by v11.1, but deliberately RETAINED here at a 0% target rather than
    // deleted. `governed` in lib/next-best-move.ts derives from this array, and a held row
    // outside it is classified as a legacy migration item — a branch that returns early
    // with no contribution destination at all. Deleting MMLP would therefore have frozen
    // contribution routing outright for as long as a single residual unit was held.
    //
    // At target 0 it is governed, never a buy target (routing requires target > 0), and
    // stays visible at its original cost basis exactly as Article VII requires. Its 8% cap
    // survives so a retired sleeve cannot quietly grow. Delete this row only once the
    // position is confirmed closed and settled.
    { ticker: "MMLP", target: 0, band: 0, hardFloor: null, hardCap: 8, isin: "IE00BKPTXQ89", exchange: "LSE", expectedReturn: { conservative: 0.01, base: 0.07, aggressive: 0.11 } },
  ] as AtlasFundSpec[],
  // v11: the combined ceiling governs SMH + VFEM (measured 0.74 correlated on synchronized
  // weekly closes — the highest satellite pair in the book). v11.1 places them at exactly
  // 22.0 combined, ON the soft ceiling: additions to either pause at the hard cap, and
  // neither is ever sold to force compliance.
  combinedTech: { tickers: ["SMH", "VFEM"], soft: 22, hard: 30 },
  // §4 look-through sector caps (soft, hard).
  // v11 Article IV governs exactly four measures (company, IT, semis, US) plus the
  // unclassified/staleness gates. The former "ai" cap had no constitutional basis and
  // duplicated the IT thresholds — retired; the underlying data column remains available.
  lookThroughSectors: {
    semiconductor: { soft: 25, hard: 30 },
    digital:       { soft: 45, hard: 50 },
    us:            { soft: 70, hard: 75 },
  },
} as const

// ── Silicon Brick Road (Dami · SGD · flexible medium-term growth) ────────────
export const SBR_SPEC = {
  id: "silicon-brick-road",
  currency: "SGD",
  monthlyContribution: 1000,
  targetValue: 0,
  hasFixedTarget: false,
  planningHorizonMonths: 120,
  forecastBenchmarksAsOf: "Jun 2026",
  funds: [
    { ticker: "VWRA", target: 65, rangeLow: 60, rangeHigh: 70, hardCap: 75, isin: "IE00BK5BQT80", exchange: "LSE", expectedReturn: { conservative: 0.05, base: 0.085, aggressive: 0.12 } },
    { ticker: "EQAC", target: 10, rangeLow: 7.5, rangeHigh: 12.5, hardCap: 15, isin: "IE00BFZXGZ54", exchange: "LSE", expectedReturn: { conservative: 0.05, base: 0.105, aggressive: 0.15 } },
    { ticker: "SMH", target: 5, rangeLow: 3.75, rangeHigh: 6.25, hardCap: 10, isin: "IE00BMC38736", exchange: "LSE", expectedReturn: { conservative: 0.04, base: 0.115, aggressive: 0.18 } },
    // hardCap here is the "normal"-phase baseline only — Article II's halving-cycle overlay
    // (lib/bitcoin-cycle.ts) live-overrides it to 10 (post-halving bull) or 6 (bear) at every
    // governance and routing call site; never read this field directly for BTC.
    { ticker: "BTC", target: 5, rangeLow: 3.75, rangeHigh: 6.25, floor: 2, hardCap: 8, cusip: "46438F101", exchange: "NASDAQ", expectedReturn: { conservative: -0.10, base: 0.12, aggressive: 0.25 } },
    { ticker: "DBMFE", target: 10, rangeLow: 7.5, rangeHigh: 12.5, floor: 5, hardCap: 15, isin: "LU2951555403", exchange: "EURONEXT PARIS", expectedReturn: { conservative: 0.00, base: 0.06, aggressive: 0.10 } },
    { ticker: "A35", target: 5, rangeLow: 3.75, rangeHigh: 6.25, hardCap: 10, isin: "SG1S08926457", exchange: "SGX", expectedReturn: { conservative: 0.02, base: 0.03, aggressive: 0.04 } },
  ] as SbrFundSpec[],
  combined: { tickers: ["EQAC", "SMH"], warning: 18.75, hard: 25, resume: 18.75 },
  totalEquityMaxPct: 90,
  drawdownTriggerPct: 30,
  skipAtHighPct: 0,
  phases: [{ key: "GROWTH", min: 0, max: null }],
} as const

// Single flexible-growth rule set retained behind the phase-shaped compatibility type.
export const SBR_PHASE_CAPS = {
  GROWTH: { smhHard: 10, combinedHard: 25, combinedWarning: 18.75, combinedResume: 18.75 },
} as const
export type SbrPhaseKey = keyof typeof SBR_PHASE_CAPS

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
