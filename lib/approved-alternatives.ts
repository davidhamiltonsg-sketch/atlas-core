// ─────────────────────────────────────────────────────────────────────────────
// §6B — Vehicle Transitions: pre-approved alternative ETF vehicles.
//
// The governance tracks ECONOMIC EXPOSURE, not the ticker. Each core position has a
// pre-approved alternative wrapper (usually an Irish UCITS — avoids US estate tax and
// dividend-withholding drag for a Singapore-based investor) with the SAME exposure.
// If you hold the alternative in IBKR, it inherits all the core position's rules.
// ─────────────────────────────────────────────────────────────────────────────

import { GOVERNED_LINE_ALIASES, economicSleeveTicker } from "@/lib/instrument-identity"
import { V11_1_ADMITTED_TICKERS, V11_1_UCITS_TICKERS, amendmentAdditionsInForce } from "@/lib/pending-amendment"

export interface AltVehicle {
  /** Pre-approved alternative tickers for this exposure. */
  tickers: string[]
  /** Why the alternative is preferred / its status. */
  reason: string
}

export const APPROVED_ALTERNATIVES: Record<string, AltVehicle> = {
  EQAC: { tickers: ["CNDX"],  reason: "CNDX is an approved alternative Nasdaq-100 UCITS vehicle, subject to implementation review." },
  BTC:  { tickers: ["IBIT"],  reason: "IBIT is the approved Atlas vehicle. GBTC is aggregated during migration; price recovery is never a timing rule." },
  IBIT: { tickers: [],        reason: "Retain as the governed Bitcoin vehicle, subject to the combined 5.6% target and the cycle-aware cap." },
}

// Irish-UCITS alternatives (NOT US-sited → outside US estate tax). IBIT is excluded:
// it is a US-domiciled ETF, so it still counts toward US-sited estate-tax exposure.
// EQAC/DBMFE stay listed: they remain governed UCITS lines in SBR and legacy Atlas rows.
// SMGB and EQQQ are listed explicitly as well as being folded through the sleeve map below:
// they are the SAME Irish-domiciled funds as SMH and EQAC on another exchange line, so
// treating them as US-sited would inflate the Article VII estate-tax base with assets that
// carry no US estate exposure at all — and the doc comment beneath already claimed they
// were handled.
// FWRA (IE000716YHJ7, Ireland) and DBMF (LU2951555585, Luxembourg) are listed
// UNCONDITIONALLY, ahead of any ratification. Domicile is a fact about the instrument,
// not a governed rule: neither carries US estate surface whether or not v11.1 is ever
// adopted, and defaulting an Irish or Luxembourg fund into the Article VII estate-tax
// base would overstate real exposure — the fail-safe direction runs the wrong way here.
export const UCITS_TICKERS = ["VWRA", "EQAC", "SMH", "DBMFE", "CNDX", "VFEM", "MMLP", "SMGB", "EQQQ", "DBMG", ...V11_1_UCITS_TICKERS] as const

/** Is this ticker a US-sited asset (relevant to US estate-tax exposure)? */
export function isUsSited(ticker: string): boolean {
  // Resolve the alternate exchange line to its governed sleeve BEFORE the lookup, so a
  // future alias cannot default into the estate-tax base just by not being enumerated.
  const sleeve = economicSleeveTicker(ticker)
  return !(UCITS_TICKERS as readonly string[]).includes(sleeve)
}

/**
 * Is this ticker actually US-sited for estate-tax purposes?
 * The Irish-domiciled UCITS lines (VWRA, FWRA, SMH/SMGB, EQAC/EQQQ, CNDX, VFEM, MMLP) and the
 * Luxembourg lines (DBMFE, DBMF) are not US-sited. BTC and IBIT are (US-domiciled ETF /
 * US-situs asset), as is Visa, and both are marked `usSitus: true` in ATLAS_SPEC.
 */
export function isActuallyUsSited(exposureId: string): boolean {
  return isUsSited(exposureId)
}

// ─── Governance universe ─────────────────────────────────────────────────────
// Every ticker the policy knows about: the core positions, the cash buffer, and each
// pre-approved alternative vehicle. Anything else held in the brokerage is "out of
// scope" — it is still imported (so the portfolio stays accurate), but flagged as an
// action so you can decide: keep & classify it, switch to an approved fund, or exit.
// v11: EQAC and DBMFE retired from the Atlas target but retained in the universe below via
// SBR_TICKERS (SBR still governs them) so live legacy rows never fall "out of scope".
// v11.1: MMLP retired from the target set but RETAINED here. A retired sleeve is not an
// out-of-scope holding — Article VII keeps it visible at original cost basis until an
// authoritative sale settles, and dropping it from the universe would flag any residual
// units as "not in plan" the day the amendment took effect. It carries a 0% target, so
// contribution routing simply never selects it.
export const CORE_TICKERS = ["VWRA", "SMH", "VFEM", "MMLP", "BTC", "V", "DBMF"] as const

// SBR-specific tickers: all UCITS/SGX from day one.
export const SBR_TICKERS = ["VWRA", "EQAC", "SMH", "BTC", "DBMFE"] as const

export const GOVERNANCE_UNIVERSE: ReadonlySet<string> = new Set<string>([
  ...CORE_TICKERS,
  ...SBR_TICKERS,
  ...Object.keys(APPROVED_ALTERNATIVES),
  ...Object.values(APPROVED_ALTERNATIVES).flatMap((a) => a.tickers),
  // Alternate exchange lines of governed instruments (same ISIN — EQQQ is EQAC,
  // SMGB is SMH). Identity over ticker: these are IN scope, never "not in plan".
  ...Object.keys(GOVERNED_LINE_ALIASES),
  // v11.1's FWRA and DBMF enter the governed universe only on ratification. Until then
  // a live holding in either is correctly flagged as requiring a documented transition:
  // no constitution in force admits it, and silently treating a proposal as governed is
  // exactly the drift Article VI exists to prevent.
  ...(amendmentAdditionsInForce() ? V11_1_ADMITTED_TICKERS : []),
])

/** Is this ticker part of the governed policy universe (core, buffer, or approved alternative)? */
export function isInScope(ticker: string): boolean {
  return GOVERNANCE_UNIVERSE.has(ticker.toUpperCase())
}

// Reverse map: an alternative ticker → the core position it stands in for.
export const ALTERNATIVE_TO_CORE: Record<string, string> = {
  CNDX: "EQAC",
  IBIT: "BTC",
}

/** The core exposure a ticker represents (itself if it's already a core ticker). */
export function coreExposureOf(ticker: string): string {
  return ALTERNATIVE_TO_CORE[ticker.toUpperCase()] ?? ticker.toUpperCase()
}

/** Returns a label like "alternative to CNDX" for tickers in ALTERNATIVE_TO_CORE, else null. */
export function altLabelFor(ticker: string): string | null {
  const core = ALTERNATIVE_TO_CORE[ticker.toUpperCase()]
  return core ? `alternative to ${core}` : null
}

/**
 * Returns the display ticker for a given ticker. UCITS tickers pass through unchanged;
 * alternative tickers (CNDX) resolve to their core exposure.
 */
export function displayTicker(ticker: string): string {
  return ticker.toUpperCase()
}
