import { ATLAS_SPEC, atlasStoredHardCapPct } from "@/lib/portfolio-spec"
import { RATIFIED_ATLAS } from "@/lib/ratified/atlas-v1-2"
import { GOVERNED_LINE_ALIASES } from "@/lib/instrument-identity"

/**
 * Atlas Core — Governance Constants
 *
 * The raw source of record for every rule value: allocation targets, position hard caps,
 * drift bands, and the combined SMH+VFEM growth-satellite ceiling (§4.3).
 *
 * UNITS — IMPORTANT:
 *   Allocation targets, caps, soft/healthy bands and the combined-tech ceilings are
 *   expressed as WHOLE-NUMBER PERCENTAGES (e.g. 52 = 52% of NAV). This matches how
 *   HARD_THRESHOLDS is consumed across the app (app/page.tsx, app/portfolio,
 *   app/rebalance compare against actualPct on a 0–100 scale). Do NOT switch these
 *   to fractions without updating every consumer.
 *   Price-from-high inputs and tranche weights are decimal RATIOS (e.g. -0.05 = 5%
 *   below the 52-week high; 0.30 = 30% of a tranche), because they are not allocations.
 */

// Target weights (whole-number percent of NAV)
// The bitcoin sleeve is IBIT plus any other trust held against the same exposure — an
// economic grouping only; instrument history and cost basis are never merged.
// Derived from the single source (lib/portfolio-spec.ts), which reads them from the
// ratified document. SGOV is a buffer, not a target row.
export const TICKER_TARGETS: Record<string, number> = Object.fromEntries(
  ATLAS_SPEC.funds.filter((f) => f.ticker !== "SGOV").map((f) => [f.ticker, f.target]),
)

// Hard drift thresholds — whole-number percent. v1.2 §5.2 gives every sleeve BOTH a floor
// and a ceiling, so `low` is no longer optional-by-sleeve the way v11's driftLow was: MMLP's
// floor is 0.0, which is a real ratified floor rather than an absence.
//
// `amberHigh` is gone. It encoded v11's three-zone model (healthy / amber / hard); v1.2 gets
// the same effect from the soft band, whose top IS the amber line — and unlike a single
// amberHigh it can be asymmetric, which three of five sleeves are. Read fund.soft for the
// zone boundaries; this map is the HARD band only.
//
// IBIT's `high` is the stored normal-phase baseline. Every verdict surface re-resolves it
// against the live halving cycle (lib/bitcoin-cycle.ts); never render this value directly
// for the bitcoin sleeve.
export const HARD_THRESHOLDS: Record<string, { low?: number; high: number }> =
  Object.fromEntries(
    ATLAS_SPEC.funds.filter((f) => f.ticker !== "SGOV").map((f) => [
      f.ticker,
      {
        ...(f.hardFloor !== null ? { low: f.hardFloor } : {}),
        high: atlasStoredHardCapPct(f) as number,
      },
    ]),
  )

// ─── SLEEVE PROFILE (classification and colour per sleeve) ───────────────────
// Presentation only. v11's POSITION_PROFILE also carried a `band` number that was a THIRD,
// hand-maintained copy of the drift band — it had drifted to VWRA 5 / SMH 3 / VFEM 3 against
// a spec saying 2.4 / 2 / 3, and the compliance gauge rendered the wrong one. The band now
// comes from ATLAS_SPEC.funds[].soft, which is read from the ratified document, so there is
// nothing left here to disagree with it.
export const POSITION_PROFILE: Record<string, { classification: string; color: string }> = {
  VWRA:  { classification: "Global Market Core",             color: "#7c3aed" },
  SMHLN: { classification: "Semiconductor Satellite",        color: "#c026d3" },
  VFEA:  { classification: "Emerging Markets Tilt",          color: "#8b5cf6" },
  MMLP:  { classification: "Midstream Energy Infrastructure", color: "#0d9488" },
  IBIT:  { classification: "Bitcoin — IBIT",                 color: "#f59e0b" },
}

// ─── §4.3 — COMBINED GROWTH-SATELLITE CONCENTRATION RULE ─────────────────────
// v11: SMH + VFEM combined exposure (0.74 measured correlation on synchronized weekly
// closes — the highest satellite pair in the book; successor to the retired EQAC + SMH rule).
const COMBINED_TICKERS = ATLAS_SPEC.combinedTech.tickers.join(" and ")
export const COMBINED_TECH_RULE = {
  tickers:     ATLAS_SPEC.combinedTech.tickers,  // derived from lib/portfolio-spec.ts
  softCeiling: ATLAS_SPEC.combinedTech.soft,
  hardCeiling: ATLAS_SPEC.combinedTech.hard,
  label:       'Combined Growth-Satellite Concentration',
  rationale:   `${ATLAS_SPEC.combinedTech.tickers.join("+")} combined exposure. Their measured correlation means individual caps understate concentration risk.`,
  action: {
    soft: `Watch. Combined exposure past ${ATLAS_SPEC.combinedTech.soft}% is monitored at every review; no routing change below the hard cap (the combined target itself sits above this line by design).`,
    hard: `Halt all ${COMBINED_TICKERS} contributions until combined falls below the ${ATLAS_SPEC.combinedTech.hard}% cap. Review at next monthly cycle.`,
  },
} as const

// ─── Bitcoin sleeve (§5.3–§5.4) ──────────────────────────────────────────────
//
// §5.4 mandates IBIT and ONLY IBIT. The account also holds a second bitcoin trust, which
// trades under the ticker BTC — the name the v11 book used for the bitcoin SLEEVE, so it
// bound by coincidence rather than by rule. GBTC is the older Grayscale line.
//
// All of them are ONE economic exposure. The two Grayscale lines are in run-off: they are
// held, never bought, and §5.6 records that divergent positions are not sold to force
// compliance — the resolution path is `divest_per_5_4_or_written_situs_analysis`, which is a
// decision the owner makes, not one the app takes.
export const BITCOIN_ACCUMULATION_TICKER = "IBIT"
/** Held, closed to new buys. Both lines count toward the sleeve's weight. */
export const BITCOIN_RUNOFF_TICKERS = ["BTC", "GBTC"] as const
export const BITCOIN_TICKERS = [BITCOIN_ACCUMULATION_TICKER, ...BITCOIN_RUNOFF_TICKERS] as const
export const BITCOIN_SLEEVE_TARGET_PCT = ATLAS_SPEC.funds.find((f) => f.ticker === "IBIT")!.target

/**
 * Sleeves that migrate by accumulation: the run-off rows hold in place while the mandated
 * line accumulates toward the remainder of the sleeve target.
 *
 * v1.2 has exactly one. The v11.1 core pair (VWRA running off into FWRA) is GONE — v1.2 §5.1
 * mandates VWRA itself and never mentions FWRA, so there is no core migration to model. The
 * VWRA row is the mandated vehicle, not a run-off line.
 */
export const ACCUMULATION_PAIRS: ReadonlyArray<{ runoff: string; accumulate: string }> =
  BITCOIN_RUNOFF_TICKERS.map((runoff) => ({ runoff, accumulate: BITCOIN_ACCUMULATION_TICKER }))

/**
 * Apply the bitcoin-sleeve transition model: each run-off line's effective target is its own
 * current weight (zero buy and zero sell pressure), and IBIT's is whatever remains of the
 * sleeve target after them.
 *
 * Only transforms when IBIT and at least one run-off line are both present; otherwise the
 * positions pass through unchanged. Summing ALL run-off lines matters — with two trusts held,
 * subtracting only one would leave IBIT chasing a target the sleeve has already reached.
 */
export function applyBitcoinSleeve<T extends { ticker: string; actualPct: number; targetPct: number }>(
  positions: T[]
): T[] {
  const runoff = new Set<string>(BITCOIN_RUNOFF_TICKERS)
  const runoffPct = positions.filter((p) => runoff.has(p.ticker)).reduce((s, p) => s + p.actualPct, 0)
  const hasIbit = positions.some((p) => p.ticker === BITCOIN_ACCUMULATION_TICKER)
  if (!hasIbit || runoffPct <= 0) return positions
  return positions.map((p) => {
    if (runoff.has(p.ticker)) return { ...p, targetPct: p.actualPct }
    if (p.ticker === BITCOIN_ACCUMULATION_TICKER) {
      return { ...p, targetPct: Math.max(0, BITCOIN_SLEEVE_TARGET_PCT - runoffPct) }
    }
    return p
  })
}

/**
 * Generalized economic-sleeve transition model (identity over ticker):
 *  — Bitcoin: the Grayscale lines run off while IBIT accumulates toward the sleeve target
 *    (applyBitcoinSleeve above).
 *  — Governed-line aliases: the alias row is the SAME instrument (same ISIN) on another
 *    exchange line. It holds in place — effective target = its current weight, no buy or sell
 *    pressure — while the governed line accumulates toward the REMAINDER of the sleeve
 *    target, so the sleeve's combined weight is what gets judged against the constitution.
 * Storage, cost basis and history always retain the original instrument rows.
 */
export function applyEconomicSleeves<T extends { ticker: string; actualPct: number; targetPct: number }>(
  positions: T[]
): T[] {
  let out = applyBitcoinSleeve(positions)
  for (const [alias, governedTicker] of Object.entries(GOVERNED_LINE_ALIASES)) {
    const aliasActual = out.filter((p) => p.ticker === alias).reduce((s, p) => s + p.actualPct, 0)
    if (aliasActual <= 0 || !out.some((p) => p.ticker === governedTicker)) continue
    // The governed line's remainder is derived from the CONSTITUTIONAL target (spec), not
    // the row's current targetPct — so the transform is idempotent: pages can bake the
    // effective target into engine inputs and the engines can safely apply it again.
    const sleeveTarget = TICKER_TARGETS[governedTicker]
    out = out.map((p) =>
      p.ticker === alias ? { ...p, targetPct: p.actualPct }
      : p.ticker === governedTicker && sleeveTarget !== undefined ? { ...p, targetPct: Math.max(0, sleeveTarget - aliasActual) }
      : p
    )
  }
  return out
}

/**
 * What a single monthly contribution costs to execute, in SGD, over and above the units.
 *
 * Two components, both real and both previously modelled as ZERO in app/next: the broker's
 * per-order commission, and the cost of converting SGD into the instrument's trading currency.
 *
 * These are ESTIMATES, and they are set to err HIGH on purpose. The direction of error is not
 * symmetric: reserving too little produces a buy instruction the account cannot settle — the
 * debit lands over budget by exactly the fees, and the shortfall silently comes out of the
 * next month's contribution. Reserving too much simply carries a few dollars forward in the
 * DCA bank, which is what the bank is for.
 *
 * Basis: IBKR Singapore's published tiers put a single LSE or NASDAQ order in the low single
 * digits of SGD at this contribution size, and an IDEALPRO conversion at a small percentage of
 * value against a fixed minimum. Neither is confirmed against a live statement, so this is a
 * planning input, not a quoted rate — refresh it from an actual trade confirmation at the next
 * Quarterly Review, and treat any figure below it as the thing to investigate.
 */
export const EXECUTION_COST_RESERVE = {
  /** Broker commission for one order, SGD. */
  commissionSgd: 8,
  /** FX conversion cost as a fraction of the converted amount, plus its own floor. */
  fxSpreadFraction: 0.0005,
  fxMinimumSgd: 4,
} as const

/** The SGD to hold back from a contribution before counting whole units. */
export function executionCostReserveSgd(orderValueSgd: number): number {
  const fx = Math.max(EXECUTION_COST_RESERVE.fxMinimumSgd, orderValueSgd * EXECUTION_COST_RESERVE.fxSpreadFraction)
  return EXECUTION_COST_RESERVE.commissionSgd + fx
}

export const DCA_PARAMS = {
  // §7, read from the ratified document via ATLAS_SPEC rather than restated here.
  monthlyContribution:  ATLAS_SPEC.monthlyContribution,
  annualJanuaryBoost:   ATLAS_SPEC.annualJanuaryBoost,
  currency:            'USD', // §7: USD 3,000 monthly + a USD 20,000 January lump. Reporting is SGD.
  brokerageAccount:    'IBKR Singapore',
  horizonYear:         2045,
} as const

// ─── OPERATING ASSUMPTIONS & SAFEGUARDS ──────────────────────────────────────
// Hard, documented parameters for the blind spots a 20-year plan must pin down:
// estate-tax trigger, emergency reserve, base/retirement currency, platform risk,
// override policy, and the rule-conflict hierarchy.
export const OPERATING_ASSUMPTIONS = {
  baseCurrency: "USD",
  trackingCurrency: "SGD",
  retirementCurrency: "SGD",
  // Emergency cash held OUTSIDE this portfolio — Atlas holds no internal cash sleeve (Art. V).
  emergencyReserveMonths: 6,
  // §10: the external reserve floor. v1.2 raises it from v11's flat SGD 10,000 and makes it
  // a MAXIMUM of two tests — "max(SGD 25000, 3 months documented household opex)" — so the
  // stored number is a floor under a floor, not the whole rule. The opex limb needs a figure
  // the app does not hold; until it does, this is the binding constraint and the rule text is
  // carried alongside it so the gap is visible rather than implied.
  externalReserveSgdMinimum: RATIFIED_ATLAS.governance.externalReserveFloorSgd,
  externalReserveRule: "max(SGD 25,000, 3 months documented household opex), held outside Atlas",
  // The nonresident-alien US estate-tax exemption is a fixed USD 60k in aggregate — above it,
  // the ENTIRE US-sited estate is taxable, not just the excess. v10.7 amendment: the watch/
  // review thresholds sit below the exemption itself (75%/90%) so a review is triggered and
  // actioned before the line is actually crossed, not after — a buffer for market moves and
  // review lag. Article VII (Legacy migration): above the 90% threshold, a mandatory REVIEW is
  // triggered — migration to Irish UCITS is the expected outcome but must be confirmed against
  // current law, IBKR availability, and tax advice before executing. "Mandatory review" not
  // "mandatory execution" because laws change.
  usNonresidentAlienExemptionUsd: 60_000,  // Article VII: the fixed exemption itself, unabridged
  usEstateTaxTriggerUsd:    45_000,   // Article VII: warn — 75% of the exemption
  ucitsMandatoryTriggerUsd: 54_000,   // Article VII: mandatory review — 90% of the exemption
  // §11 / A-ESTATE-1: ZERO under v1.2's standing reading. Every mandated vehicle is Irish
  // UCITS except IBIT, and A-ESTATE-1 holds IBIT to be non-US-situs — a Delaware statutory
  // grantor trust whose sole asset is bitcoin, so situs follows the underlying, and bitcoin is
  // not stock of a domestic corporation under IRC §2104(a).
  //
  // That is OWNER POLICY, not IRS guidance and not a filed 706-NA position, which is why the
  // contingent weight below exists as its own number. Revoking A-ESTATE-1 puts the whole IBIT
  // sleeve back on the US-sited stack the same day.
  permanentUsSitusWeightPct: ATLAS_SPEC.funds.filter((f) => f.usSitus).reduce((s, f) => s + f.target, 0),
  /** The US-sited weight if A-ESTATE-1 is revoked — IBIT's full 8% target. */
  contingentUsSitusWeightPct: ATLAS_SPEC.funds.filter((f) => f.usSitusIfRevoked).reduce((s, f) => s + f.target, 0),
  broker: "IBKR Singapore",
  // Single-broker exposure is accepted; revisit a second custodian on a regulatory change,
  // sanctions/capital-control risk, or once the balance is a material single-point risk.
  platformPolicy: "single-broker (IBKR) accepted — review a second custodian on regulatory change or material single-point risk",
  // Overrides are allowed ONLY at the scheduled January review or a documented emergency,
  // and must be logged with a reason.
  overridePolicy: "overrides only at the annual January review or a documented emergency — logged with reason",
} as const

// Total-portfolio-value equivalents of the §11 estate-tax triggers: the portfolio value at
// which the US-sited slice would reach USD 45,000 (watch) and USD 54,000 (mandatory review).
//
// Under v1.2's STANDING reading the US-sited weight is zero, so there is no such portfolio
// value — the honest answer is "not applicable", and a naive division would produce Infinity
// and render as a number. The CONTINGENT figures answer the question that actually matters
// while A-ESTATE-1 stands: if the assumption were withdrawn tomorrow, at what portfolio value
// would each trigger already have been passed?
//
// The live compliance check still measures ACTUAL US-sited value (lib/governance-status.ts);
// these portfolio-level lines are for forward planning and cockpit alerts.
function portfolioValueAtTrigger(triggerUsd: number, weightPct: number): number | null {
  return weightPct > 0 ? Math.round(triggerUsd / (weightPct / 100)) : null
}

export const US_SITUS_PORTFOLIO_TRIGGERS = {
  /** null while A-ESTATE-1 stands: no portfolio value reaches the trigger at zero weight. */
  watchPortfolioValueUsd: portfolioValueAtTrigger(OPERATING_ASSUMPTIONS.usEstateTaxTriggerUsd, OPERATING_ASSUMPTIONS.permanentUsSitusWeightPct),
  reviewPortfolioValueUsd: portfolioValueAtTrigger(OPERATING_ASSUMPTIONS.ucitsMandatoryTriggerUsd, OPERATING_ASSUMPTIONS.permanentUsSitusWeightPct),
  /** If A-ESTATE-1 were revoked. The document states these directly (§11: 562,000 / 675,000);
   *  computing them here and asserting agreement in the contract check is stronger than
   *  copying them, because it proves the app's arithmetic matches the document's. */
  ifRevokedWatchPortfolioValueUsd: portfolioValueAtTrigger(OPERATING_ASSUMPTIONS.usEstateTaxTriggerUsd, OPERATING_ASSUMPTIONS.contingentUsSitusWeightPct),
  ifRevokedReviewPortfolioValueUsd: portfolioValueAtTrigger(OPERATING_ASSUMPTIONS.ucitsMandatoryTriggerUsd, OPERATING_ASSUMPTIONS.contingentUsSitusWeightPct),
} as const
