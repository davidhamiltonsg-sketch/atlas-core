// ─────────────────────────────────────────────────────────────────────────────
// Atlas Core Constitution v1.3 — the ratified rules, read from the document itself.
//
// constitution/atlas-core-v1.3.json is the #atlas-core-state block exactly as ratified, and
// lib/ratified/integrity.ts proves (at build time, via scripts/check-integrity.ts) that it
// still hashes to the value the Principal signed. This module is the second half of that
// bargain: having proved the document is intact, READ THE RULES FROM IT rather than
// transcribing them into TypeScript by hand.
//
// Transcription is the failure this exists to remove. Every previous constitution was copied
// into lib/portfolio-spec.ts by a person reading a table, and scripts/check-spec.ts then
// pinned the copies to each other — which catches a value drifting between two places in the
// app, but cannot catch the original transcription being wrong. Here there is no copy: a
// target that disagrees with the document is not a number this module can produce.
//
// UNITS. The document states weights as FRACTIONS (0.66). The app has expressed allocations
// as WHOLE-NUMBER PERCENT (66) since its first commit, across roughly forty call sites that
// compare against an actualPct on a 0–100 scale. Converting here — once, at the boundary,
// with the rounding made explicit — is the smaller change and keeps the unit question in one
// place. `pct()` below is the only multiplication by 100 in the derivation.
//
// This module does NOT decide policy. It does not clamp IBIT's soft band to its cycle cap, it
// does not resolve §5.6, and it does not know which vehicles are actually held. Those are
// judgements, and they live where they can be argued with. This file only answers: what does
// the ratified document say?
// ─────────────────────────────────────────────────────────────────────────────

import doc from "@/constitution/atlas-core-v1.3.json"

/**
 * Fraction → whole-number percent.
 *
 * `0.66 * 100` is 66.00000000000001 in IEEE-754, and that value reaches a rendered "66.0%"
 * unharmed but fails a strict equality check against 66 — which is precisely the kind of
 * false alarm that trains people to ignore contract checks. Six decimal places is far finer
 * than any rule in the document (the narrowest is 0.0018 = 0.18%) and far coarser than the
 * representation error being cancelled.
 */
function pct(fraction: number): number {
  return Math.round(fraction * 1e8) / 1e6
}

/** A ratified soft band. Asymmetric in three of five sleeves, so never a single ±number. */
export interface RatifiedBand {
  /** Whole-number percent. */
  low: number
  /** Whole-number percent. */
  high: number
}

export type RatifiedHardCap =
  /** A fixed ceiling, or none at all. */
  | { kind: "fixed"; pct: number | null }
  /**
   * A ceiling that moves with the Bitcoin halving cycle (§5.3). Deliberately NOT a number:
   * a plain `hardCap` for IBIT would be read as authoritative by call sites that have no
   * idea a phase exists, which is the mistake the v11 code carried in a comment
   * ("never read this field directly for BTC") rather than in the type.
   */
  | { kind: "cycle"; phases: Record<BitcoinCyclePhaseKey, number> }

export type BitcoinCyclePhaseKey = "post_halving_bull" | "normal" | "bear_risk_off"

export interface RatifiedSleeve {
  /** The sleeve key as the document names it: VWRA, SMHLN, VFEA, MMLP, IBIT. */
  ticker: string
  /** Whole-number percent. */
  target: number
  soft: RatifiedBand
  hardCap: RatifiedHardCap
  /** Whole-number percent, or null where the document sets no floor. */
  hardFloor: number | null
}

// ── shape guards ─────────────────────────────────────────────────────────────
//
// These throw. That is a departure from verifyIntegrity(), which deliberately returns a
// value so a bad document cannot 500 the login page — but the situations are not the same.
// verifyIntegrity answers a question the app can act on ("refuse to show targets"); this
// module IS the targets. There is no degraded mode where the app renders a portfolio with
// no rule numbers in it, and inventing a fallback set would mean shipping numbers nobody
// ratified. A malformed document here is caught by `npm run check:integrity` (which gates
// `build`) and by __tests__/ratified-derivation.test.ts long before a deploy.

function fail(path: string, saw: unknown): never {
  throw new Error(
    `Ratified constitution v${doc.document_version} is malformed at ${path} (saw ${JSON.stringify(saw)}). ` +
      `The document is the source of every rule number; refusing to derive a spec from it.`,
  )
}

function num(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(path, value)
  return value
}

function band(value: unknown, path: string): RatifiedBand {
  if (!Array.isArray(value) || value.length !== 2) fail(path, value)
  const low = pct(num(value[0], `${path}[0]`))
  const high = pct(num(value[1], `${path}[1]`))
  if (low > high) fail(path, value)
  return { low, high }
}

// ── the sleeves (§5.1–§5.4) ──────────────────────────────────────────────────

/**
 * Order matters and is the document's own. `Object.keys` on the parsed JSON preserves
 * insertion order for string keys, and the document lists the book core-first — the same
 * order every table in the app renders. Sorting it alphabetically here would silently
 * reorder every fund table in the app for no reason anyone could later reconstruct.
 */
const TARGET_KEYS = Object.keys(doc.targets)

export const BITCOIN_CYCLE_CAPS: Record<BitcoinCyclePhaseKey, number> = {
  post_halving_bull: pct(num(doc.bitcoin_cycle_caps.post_halving_bull.hard_cap, "bitcoin_cycle_caps.post_halving_bull.hard_cap")),
  normal: pct(num(doc.bitcoin_cycle_caps.normal.hard_cap, "bitcoin_cycle_caps.normal.hard_cap")),
  bear_risk_off: pct(num(doc.bitcoin_cycle_caps.bear_risk_off.hard_cap, "bitcoin_cycle_caps.bear_risk_off.hard_cap")),
}

export const RATIFIED_SLEEVES: RatifiedSleeve[] = TARGET_KEYS.map((ticker) => {
  const raw = (doc.targets as Record<string, Record<string, unknown>>)[ticker]
  const soft = band(raw.soft_band, `targets.${ticker}.soft_band`)

  // Two shapes appear in the document, and the difference is meaningful rather than
  // stylistic: four sleeves carry `hard: [floor, cap]`, and IBIT carries `hard_floor` plus a
  // `hard_cap` that is the STRING "cycle-dependent, see bitcoin_cycle_caps". Reading that
  // string as a number is exactly the bug the union type exists to make unrepresentable.
  if (Array.isArray(raw.hard)) {
    const hard = band(raw.hard, `targets.${ticker}.hard`)
    return {
      ticker,
      target: pct(num(raw.target, `targets.${ticker}.target`)),
      soft,
      // A zero floor is a floor (MMLP's hard band opens at 0.0), so this is a value check,
      // not a truthiness check.
      hardFloor: hard.low,
      hardCap: { kind: "fixed", pct: hard.high },
    }
  }

  if (typeof raw.hard_cap === "string" && raw.hard_cap.includes("bitcoin_cycle_caps")) {
    return {
      ticker,
      target: pct(num(raw.target, `targets.${ticker}.target`)),
      soft,
      hardFloor: pct(num(raw.hard_floor, `targets.${ticker}.hard_floor`)),
      hardCap: { kind: "cycle", phases: BITCOIN_CYCLE_CAPS },
    }
  }

  return fail(`targets.${ticker}`, raw)
})

/**
 * The ceiling in force for a sleeve, given the live Bitcoin cycle phase.
 *
 * Every caller must supply the phase. That is the point of the union: there is no reading of
 * IBIT's cap that does not depend on the phase, so there is no signature that lets a caller
 * forget to ask. Callers that genuinely have no phase (a seed row, a static table) should
 * store the fixed caps and resolve IBIT at render, exactly as the app already does.
 */
export function ratifiedHardCapPct(sleeve: RatifiedSleeve, phase: BitcoinCyclePhaseKey): number | null {
  return sleeve.hardCap.kind === "fixed" ? sleeve.hardCap.pct : sleeve.hardCap.phases[phase]
}

/**
 * §5.3's soft band is fixed at 5–10% while the hard cap flexes 12 / 10 / 8 by phase, so in
 * `bear_risk_off` the soft TOP (10%) sits two points ABOVE the hard cap (8%) — a sleeve
 * could sit "inside its comfortable band" while breaching a hard ceiling.
 *
 * This clamps the soft top to the live cap. It is a CLAMP, not a rule change: it only ever
 * restricts, never relaxes, so §10.4 permits it on logging. Rendering the unclamped band in
 * a bear phase would be the change — it would show a permitted zone the document forbids.
 */
export function ratifiedSoftBand(sleeve: RatifiedSleeve, phase: BitcoinCyclePhaseKey): RatifiedBand {
  const cap = ratifiedHardCapPct(sleeve, phase)
  if (cap === null || sleeve.soft.high <= cap) return sleeve.soft
  return { low: Math.min(sleeve.soft.low, cap), high: cap }
}

// ── combined ceilings (§5.5) ─────────────────────────────────────────────────

export const RATIFIED_COMBINED = {
  tickers: ["SMHLN", "VFEA"] as const,
  target: pct(num(doc.combined_ceilings.SMHLN_plus_VFEA.target, "combined_ceilings.SMHLN_plus_VFEA.target")),
  watch: pct(num(doc.combined_ceilings.SMHLN_plus_VFEA.watch, "combined_ceilings.SMHLN_plus_VFEA.watch")),
  hard: pct(num(doc.combined_ceilings.SMHLN_plus_VFEA.hard_cap, "combined_ceilings.SMHLN_plus_VFEA.hard_cap")),
} as const

// ── look-through watches (§6) ────────────────────────────────────────────────
//
// The document calls the lower line "watch" and the upper "hard_review". The app has called
// them "soft" and "hard" since before this document existed; the names are kept as the app's
// so ~40 call sites do not churn, and the mapping is stated here once.

const watches = doc.concentration_watches

export const RATIFIED_LOOKTHROUGH = {
  singleCompany: { soft: pct(num(watches.single_company_pct.watch, "single_company_pct.watch")), hard: pct(num(watches.single_company_pct.hard_review, "single_company_pct.hard_review")) },
  digital: { soft: pct(num(watches.information_technology_pct.watch, "information_technology_pct.watch")), hard: pct(num(watches.information_technology_pct.hard_review, "information_technology_pct.hard_review")) },
  semiconductor: { soft: pct(num(watches.semiconductors_pct.watch, "semiconductors_pct.watch")), hard: pct(num(watches.semiconductors_pct.hard_review, "semiconductors_pct.hard_review")) },
  us: { soft: pct(num(watches.united_states_pct.watch, "united_states_pct.watch")), hard: pct(num(watches.united_states_pct.hard_review, "united_states_pct.hard_review")) },
  /** Already in DAYS in the document — not a fraction, so not run through pct(). */
  sourceStalenessDays: {
    soft: num(watches.source_staleness_days.watch, "source_staleness_days.watch"),
    hard: num(watches.source_staleness_days.hard_review, "source_staleness_days.hard_review"),
  },
} as const

// ── contributions (§7) ───────────────────────────────────────────────────────

export const RATIFIED_CONTRIBUTIONS = {
  currency: doc.contributions.currency,
  monthly: num(doc.contributions.monthly, "contributions.monthly"),
  annualLump: num(doc.contributions.annual_lump, "contributions.annual_lump"),
  annualTotal: num(doc.contributions.annual_total, "contributions.annual_total"),
  routingRule: doc.contributions.routing_rule,
  startingCapitalUsd: num(doc.contributions.starting_capital, "contributions.starting_capital"),
} as const

// ── risk and return measurements (§9) ────────────────────────────────────────
//
// Measured, not assumed: §9's source line is "IBKR real daily price history, 372 overlapping
// trading days ending 2026-08-28". lib/gbm-engine.ts currently carries hand-written
// volatility and correlation guesses with no spec link; these are the ratified replacements.

export const RATIFIED_RISK = {
  expectedReturn: num(doc.risk_metrics.expected_return, "risk_metrics.expected_return"),
  volCalm: num(doc.risk_metrics.vol_calm, "risk_metrics.vol_calm"),
  volCorrFloored: num(doc.risk_metrics.vol_corr_floored_075, "risk_metrics.vol_corr_floored_075"),
  hhiTargetWeights: num(doc.risk_metrics.hhi_target_weights, "risk_metrics.hhi_target_weights"),
  var95Normal1y: num(doc.risk_metrics.var95_normal_1y, "risk_metrics.var95_normal_1y"),
  cvar95Normal1y: num(doc.risk_metrics.cvar95_normal_1y, "risk_metrics.cvar95_normal_1y"),
  blendedTer: num(doc.risk_metrics.blended_ter, "risk_metrics.blended_ter"),
  source: doc.risk_metrics.source,
} as const

export const RATIFIED_CORRELATION = {
  assets: doc.correlation_matrix.assets as readonly string[],
  /** Annualised, as DECIMALS (0.1629), matching how the forecast engine consumes vol. */
  annualisedVol: doc.correlation_matrix.annualized_vol as readonly number[],
  matrix: doc.correlation_matrix.matrix as readonly (readonly number[])[],
} as const

/**
 * Each sleeve's contribution to the portfolio's expected return, in PERCENTAGE POINTS.
 *
 * Sums to RATIFIED_RISK.expectedReturn * 100 by construction, which is what makes it usable
 * to recover a per-sleeve expectation: contribution / target weight. Asserted in the tests.
 */
export const RATIFIED_RETURN_CONTRIBUTION_PTS: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(doc.return_contribution_pts).map(([k, v]) => [k, num(v, `return_contribution_pts.${k}`)]),
)

/** Each sleeve's share of portfolio VARIANCE. Presentation only — computed nowhere in the app. */
export const RATIFIED_VARIANCE_CONTRIBUTION: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(doc.variance_contribution).map(([k, v]) => [k, num(v, `variance_contribution.${k}`)]),
)

export const RATIFIED_STRESS_SCENARIOS = Object.entries(doc.stress_scenarios).map(([key, v]) => ({
  key,
  value: num((v as { value: unknown }).value, `stress_scenarios.${key}.value`),
  method: (v as { method: string }).method,
}))

// ── governance (§10) ─────────────────────────────────────────────────────────

/**
 * The cooling-off period is the one rule the document states only inside strings:
 * `amendment_requires` carries "cooling_off_30_days_except_emergency" and
 * `amendment_effectiveness.rule_value_change` carries "effective_after_30d_cooling_off".
 * There is no bare integer for it anywhere in the block.
 *
 * So it is PARSED, from both, and the two must agree. That is worth more than a hand-copied
 * 30: a document that says 30 in one place and 45 in the other is a real editing error, and
 * this is the only check in the codebase positioned to see it.
 */
function coolingOffDays(): number {
  const fromRequires = doc.governance.amendment_requires
    .map((r) => /^cooling_off_(\d+)_days/.exec(r)?.[1])
    .find((m): m is string => m !== undefined)
  const fromEffectiveness = /effective_after_(\d+)d_cooling_off/.exec(doc.governance.amendment_effectiveness.rule_value_change)?.[1]

  if (!fromRequires || !fromEffectiveness) {
    fail("governance cooling-off period", { fromRequires, fromEffectiveness })
  }
  if (fromRequires !== fromEffectiveness) {
    fail("governance cooling-off period (the two statements disagree)", { fromRequires, fromEffectiveness })
  }
  return Number(fromRequires)
}

export const RATIFIED_GOVERNANCE = {
  coolingOffDays: coolingOffDays(),
  targetWeightMoratoriumDays: num(doc.governance.target_weight_moratorium_days, "governance.target_weight_moratorium_days"),
  /** CALENDAR year, as the document says — not the rolling window v11.4 used. */
  redesignsPerCalendarYear: num(doc.governance.redesign_cap_per_calendar_year, "governance.redesign_cap_per_calendar_year"),
  unscheduledSaleCoolingHours: num(doc.governance.discretionary_sale_cooling_off_hours, "governance.discretionary_sale_cooling_off_hours"),
  externalReserveFloorSgd: num(doc.governance.external_reserve_floor_sgd, "governance.external_reserve_floor_sgd"),
  closeByFactsDeadline: doc.governance.close_by_facts_deadline,
} as const

// ── estate (§11) ─────────────────────────────────────────────────────────────

export const RATIFIED_ESTATE = {
  assumptionId: doc.estate.assumption_id,
  /**
   * ZERO under A-ESTATE-1, which holds IBIT to be non-US-situs. This is a live divergence
   * from v11, where the Bitcoin sleeve and Visa were both treated as permanently US-sited.
   *
   * Consumers that DIVIDE by this weight (US_SITUS_PORTFOLIO_TRIGGERS in lib/constants.ts
   * converts a USD trigger into a portfolio-value equivalent) must handle zero: at a zero
   * standing weight there is no portfolio value at which the trigger is reached, and the
   * honest answer is "not applicable", not Infinity.
   */
  standingUsSitusWeightPct: pct(num(doc.estate.standing_us_situs_if_holds, "estate.standing_us_situs_if_holds")),
  contingentStackIfRevoked: doc.estate.contingent_us_situs_stack_if_revoked as readonly string[],
  watchIbitValueUsd: num(doc.estate.watch_ibit_value_usd, "estate.watch_ibit_value_usd"),
  reviewIbitValueUsd: num(doc.estate.review_ibit_value_usd, "estate.review_ibit_value_usd"),
  watchAtPortfolioUsd: num(doc.estate.watch_at_portfolio_usd, "estate.watch_at_portfolio_usd"),
  reviewAtPortfolioUsd: num(doc.estate.review_at_portfolio_usd, "estate.review_at_portfolio_usd"),
} as const

// ── §5.6 — the divergence between the mandated book and the held book ────────

export interface RatifiedDivergence {
  sleeve: string
  mandated: string
  held: string
  valueUsd: number
  status: string
}

/** The raw shape of one `implementation_state.divergences` entry. Typed explicitly because the
 *  array is empty as of v1.3 — TypeScript infers `never[]` from an empty JSON literal, and a
 *  future divergence re-populating it should not have to fight that inference again. */
interface RawDivergence {
  sleeve: string
  mandated: string
  held: string | null
  value_usd: number
  status: string
}

export const RATIFIED_IMPLEMENTATION = {
  asOf: doc.implementation_state.as_of,
  nlvUsd: num(doc.implementation_state.nlv_usd, "implementation_state.nlv_usd"),
  divergences: (doc.implementation_state.divergences as RawDivergence[]).map((d, i) => ({
    sleeve: d.sleeve,
    mandated: d.mandated,
    held: d.held,
    valueUsd: num(d.value_usd, `implementation_state.divergences[${i}].value_usd`),
    status: d.status,
  })) as RatifiedDivergence[],
  contributionEligibleSleeves: doc.implementation_state.interim_rules.contribution_eligible_sleeves as readonly string[],
  verdictsProvisional: doc.implementation_state.interim_rules.verdicts_via_vehicle_mapping === "provisional",
  decisionDeadline: doc.implementation_state.resolution.decision_deadline,
  overdueConsequence: doc.implementation_state.resolution.overdue_consequence,
  /**
   * §5.6 resolved (v1.3): true once the Principal has logged a written decision for the
   * migrate-vs-amend question, ahead of or at `decisionDeadline`. Read directly rather than
   * derived from `divergences.length === 0`, because an empty disclosure table and a *resolved*
   * disclosure table are different claims — the first is silent, the second says why.
   */
  resolved: doc.implementation_state.resolution.resolved === true,
  resolvedDate: (doc.implementation_state.resolution as { resolved_date?: string }).resolved_date ?? null,
  decidedPath: (doc.implementation_state.resolution as { decided_path?: string }).decided_path ?? null,
} as const

// ── document identity ────────────────────────────────────────────────────────

export const RATIFIED_ATLAS = {
  version: doc.document_version,
  ratified: doc.ratified,
  contentHash: doc.integrity_check.content_hash,
  sleeves: RATIFIED_SLEEVES,
  combined: RATIFIED_COMBINED,
  lookThrough: RATIFIED_LOOKTHROUGH,
  contributions: RATIFIED_CONTRIBUTIONS,
  governance: RATIFIED_GOVERNANCE,
  estate: RATIFIED_ESTATE,
  bitcoinCycleCaps: BITCOIN_CYCLE_CAPS,
  implementation: RATIFIED_IMPLEMENTATION,
  risk: RATIFIED_RISK,
  correlation: RATIFIED_CORRELATION,
  returnContributionPts: RATIFIED_RETURN_CONTRIBUTION_PTS,
  varianceContribution: RATIFIED_VARIANCE_CONTRIBUTION,
  stressScenarios: RATIFIED_STRESS_SCENARIOS,
} as const

export function ratifiedSleeve(ticker: string): RatifiedSleeve | undefined {
  return RATIFIED_SLEEVES.find((s) => s.ticker === ticker)
}
