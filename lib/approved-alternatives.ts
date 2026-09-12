// ─────────────────────────────────────────────────────────────────────────────
// §6B — Vehicle Transitions: pre-approved alternative ETF vehicles.
//
// The governance tracks ECONOMIC EXPOSURE, not the ticker. Each core position has a
// pre-approved alternative wrapper (usually an Irish UCITS — avoids US estate tax and
// dividend-withholding drag for a Singapore-based investor) with the SAME exposure.
// If you hold the alternative in IBKR, it inherits all the core position's rules.
// ─────────────────────────────────────────────────────────────────────────────

import { GOVERNED_LINE_ALIASES, economicSleeveTicker } from "@/lib/instrument-identity"
import { ATLAS_SPEC, SBR_SPEC } from "@/lib/portfolio-spec"
import { sleeveMandateTicker } from "@/lib/atlas-sleeves"
import { isDivergentVehicle } from "@/lib/ratified/divergence"

export interface AltVehicle {
  /** Pre-approved alternative tickers for this exposure. */
  tickers: string[]
  /** Why the alternative is preferred / its status. */
  reason: string
}

export const APPROVED_ALTERNATIVES: Record<string, AltVehicle> = {
  EQAC: { tickers: ["CNDX"],  reason: "CNDX is an approved alternative Nasdaq-100 UCITS vehicle, subject to implementation review. SBR-governed; Atlas retired it at v11." },
  IBIT: { tickers: [],        reason: "The governed bitcoin vehicle, and under v1.2 §5.4 the ONLY one. A second trust is held alongside it — see §5.6; that is a divergence to resolve, not an approved alternative." },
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
export const UCITS_TICKERS = ["VWRA", "EQAC", "SMH", "SMHLN", "DBMFE", "CNDX", "VFEM", "VFEA", "MMLP", "SMGB", "EQQQ", "DBMG", "FWRA", "DBMF"] as const

/** Is this ticker a US-sited asset (relevant to US estate-tax exposure)? */
export function isUsSited(ticker: string): boolean {
  // Resolve the alternate exchange line to its governed sleeve BEFORE the lookup, so a
  // future alias cannot default into the estate-tax base just by not being enumerated.
  //
  // Resolved in BOTH books, and US-sited only if neither says otherwise. Domicile is a fact
  // about the instrument, not a governed rule — but the two constitutions name their sleeves
  // differently, so resolving in one book alone would leave the other's names unrecognised and
  // default a perfectly good Irish UCITS line into the estate-tax base.
  //
  // A STAND-IN IS NEVER FOLDED THROUGH ITS SLEEVE, and this is the whole subtlety. The
  // resolution above is right for an ALTERNATE LINE — SMGB is the GBP listing of the same
  // Irish fund as SMH, so reaching the sleeve reaches the same domicile. A §5.6 stand-in is a
  // DIFFERENT fund with its own domicile: VWO and SMH.US are US-domiciled and stand in for
  // sleeves named VFEA and SMHLN, both of which are Irish UCITS names. Folding them through
  // classified USD 25,301 — 20.9% of the book — as Irish, quietly removing it from the
  // Article VII estate base at the moment v1.2 took effect. HELD_TO_MANDATED_SLEEVE already
  // states this per row ("SMH.US is a different fund, US-sited, standing in for the mandate");
  // this is that sentence made executable.
  //
  // The raw ticker is still looked up, which is what keeps VFEM correct: it is a stand-in for
  // VFEA under v1.2 AND genuinely Irish-domiciled (IE00B3VVMM84), so it must stay out of the
  // estate base on its own name rather than on its sleeve's.
  const raw = ticker.trim().toUpperCase()
  const names = isDivergentVehicle(raw)
    ? [raw]
    : [raw, economicSleeveTicker(raw, "atlas-core"), economicSleeveTicker(raw, "silicon-brick-road")]
  return !names.some((s) => (UCITS_TICKERS as readonly string[]).includes(s))
}

/**
 * Is this ticker actually US-sited for estate-tax purposes?
 *
 * The Irish-domiciled UCITS lines (VWRA, FWRA, SMH/SMGB, EQAC/EQQQ, CNDX, VFEM, VFEA, MMLP)
 * and the Luxembourg lines (DBMFE, DBMF) are not. The bitcoin trusts are US-domiciled, so
 * this returns true for them — deliberately, and in tension with A-ESTATE-1.
 *
 * A-ESTATE-1 (§11) holds IBIT to be NON-US-situs: a Delaware statutory grantor trust whose
 * sole asset is bitcoin, so situs follows the underlying, and bitcoin is not stock of a
 * domestic corporation under IRC §2104(a). That is OWNER POLICY, not IRS guidance and not a
 * filed 706-NA position — which is why the DOMICILE answer here stays "US-sited" and the
 * policy reading lives in ATLAS_SPEC's usSitus / usSitusIfRevoked pair. Collapsing the two
 * would make the assumption invisible the moment it was relied on.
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
// ─── PROVISIONING vs SCOPE — two different sets, previously one ──────────────
//
// CORE_TICKERS is iterated by ensureCoreHoldings, which CREATES a Holding row for every entry
// that does not exist. So every entry must be a value instrumentIdentity() can actually
// return — otherwise the row is unreachable: created by provisioning, matched by no broker
// line, permanently at zero.
//
// That is why this maps through sleeveMandateTicker rather than using the sleeve keys
// directly. The semiconductor SLEEVE is named SMHLN, but the mandated INSTRUMENT is SMH
// (IE00BMC38736), and "SMHLN" is a string instrumentIdentity can never emit. Seeding a row
// under the sleeve name produced exactly that unreachable row.
//
// It also carries the RETIRED and STAND-IN tickers, and must: a sleeve dropped from the target
// set is not an out-of-scope holding. §5.6 keeps divergent positions visible at original cost
// basis, and dropping them would flag every one as "not in plan" the day v1.2 took effect —
// VWO, NASDAQ SMH and the second bitcoin trust included.
export const CORE_TICKERS = [
  ...ATLAS_SPEC.funds.map((f) => sleeveMandateTicker(f.ticker)),
  // Held stand-ins under §5.6, alternate exchange lines, and lines retired by v1.2 that may
  // still carry units.
  "SMH.US", "SMGB", "VWO", "VFEM", "BTC", "GBTC", "V", "DBMF", "DBMG", "FWRA",
] as const

// SBR-specific tickers. Derived from SBR_SPEC.funds rather than hand-copied — a literal list
// here silently drifted out of sync with the spec (missing A35) until this fix, exactly the
// stale-allowlist failure mode that once excluded real Atlas holdings from the dashboard.
export const SBR_TICKERS = SBR_SPEC.funds.map((f) => f.ticker)

export const GOVERNANCE_UNIVERSE: ReadonlySet<string> = new Set<string>([
  // Sleeve KEYS. Governed, but never provisioned — isUsSited and the look-through paths
  // resolve through sleeve names, so SMHLN must be in scope even though no row is ever
  // keyed on it.
  ...ATLAS_SPEC.funds.map((f) => f.ticker),
  ...CORE_TICKERS,
  ...SBR_TICKERS,
  ...Object.keys(APPROVED_ALTERNATIVES),
  ...Object.values(APPROVED_ALTERNATIVES).flatMap((a) => a.tickers),
  // Alternate exchange lines of governed instruments (same ISIN — EQQQ is EQAC,
  // SMGB is SMH). Identity over ticker: these are IN scope, never "not in plan".
  ...Object.keys(GOVERNED_LINE_ALIASES),
])

/** Is this ticker part of the governed policy universe (core, buffer, or approved alternative)? */
export function isInScope(ticker: string): boolean {
  return GOVERNANCE_UNIVERSE.has(ticker.toUpperCase())
}

// Reverse map: an alternative ticker → the core position it stands in for.
export const ALTERNATIVE_TO_CORE: Record<string, string> = {
  CNDX: "EQAC",
  // v1.2 inverts what v11 said here. IBIT is no longer an "alternative to BTC" — it IS the
  // mandated bitcoin vehicle, and the Grayscale lines are what stand in for it.
  BTC: "IBIT",
  GBTC: "IBIT",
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
