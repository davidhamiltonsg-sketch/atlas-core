// ─────────────────────────────────────────────────────────────────────────────
// Atlas Core Constitution §5.6 — the gap between the mandated book and the held book.
//
// At ratification, §5.1 named five vehicles and the account held three of them by economic
// exposure but not by instrument in two cases: the semiconductor sleeve mandated the Irish
// UCITS SMH LN and held NASDAQ-listed SMH; the emerging-markets sleeve mandated VFEA and held
// VWO; the bitcoin sleeve mandated IBIT alone under §5.4 and held IBIT plus a second trust.
//
// Previous constitutions left that kind of gap implicit — the app simply governed a book that
// did not exist and reported verdicts as though it did. v1.2 made the divergence a first-class,
// dated, EXPIRING state with its own restrictions, and this module was that state.
//
// v1.3 (2026-09-12) RESOLVED it: the Principal logged a written decision — Path A, migrate —
// ahead of the 1 Dec 2026 deadline, and the account now holds the mandated vehicle for every
// sleeve it funds. `RATIFIED_IMPLEMENTATION.resolved` is true, and `divergenceState()` below
// short-circuits on it before the deadline math runs at all, so every date returns "resolved":
// a logged decision does not lapse back to "open" because the date it is compared against
// changes.
//
// The deadline ladder (open/due/red) and its two properties stay in the module below as
// correct HISTORY — exactly what governed the account from ratification until the decision was
// logged — and because a second divergence could in principle be opened by a future amendment
// and would need the same machinery: an EXPIRING state compared on SGT CALENDAR DATES, not UTC
// instants (the owner is in Singapore; a naive instant comparison would flip phases up to eight
// hours early on the day the constitution still calls available).
// ─────────────────────────────────────────────────────────────────────────────

import { RATIFIED_IMPLEMENTATION } from "@/lib/ratified/atlas-v1-3"
import { sgtToday, sgtDateOnly, type SgtDate } from "@/lib/sgt-date"

/**
 * Held vehicle → the mandated sleeve it stands in for, per §5.6's own table.
 *
 * This is the single most consequential map in the v1.2 migration and the easiest to get
 * wrong, because ONE of these rows binds today by pure coincidence: the second bitcoin trust
 * trades under the ticker `BTC`, which is what the v11 book called the bitcoin SLEEVE. Rename
 * the sleeve to IBIT without stating this alias and the trust stops matching anything —
 * silently dropping USD 5,353 of real bitcoin out of the sleeve and, worse, making the §5.4
 * violation invisible at exactly the moment the constitution asks for it to be visible.
 *
 * A vehicle in this map is NEVER legacy. It is a divergent member of a governed sleeve: it
 * counts toward that sleeve's weight, its verdicts are provisional (below), and it is not
 * sold to force compliance — §5.6 says `divergent_positions_sold: false`.
 */
/**
 * What a held line IS, relative to the sleeve it counts toward.
 *
 * Three values rather than a boolean, because the app needs to answer two different questions
 * and a boolean can only answer one. "Is this verdict provisional?" is `stand_in`. "Which row
 * carries the sleeve's target?" is `mandate` — and that one has no boolean answer at all, which
 * is exactly the gap that let a sleeve identifier (SMHLN) be provisioned as a holding row no
 * sync path could ever write into.
 *
 * Not derivable by comparing the ticker to the sleeve name: SMH (the Irish UCITS line) is the
 * mandated vehicle even though the sleeve is named SMHLN, while SMH.US is a different fund
 * standing in for it. Stated per row rather than inferred from a string.
 */
export type VehicleRole =
  /** §5.1's named vehicle for this sleeve. Exactly one per sleeve. */
  | "mandate"
  /** The same fund on another exchange (SMGB is SMH in GBP). Governed, never provisional. */
  | "alternate_line"
  /** A DIFFERENT fund held in place of the mandate. §5.6 divergence; verdicts provisional. */
  | "stand_in"

export interface HeldVehicle {
  /** The mandated sleeve this line counts toward. */
  sleeve: string
  role: VehicleRole
}

export const HELD_TO_MANDATED_SLEEVE: Readonly<Record<string, HeldVehicle>> = {
  // ── Core — no divergence. The mandated fund is the held fund. ──
  VWRA: { sleeve: "VWRA", role: "mandate" },

  // ── Semiconductors — §5.1 mandates the Irish UCITS SMH LN (IE00BMC38736). ──
  // SMH and SMGB are that fund (USD and GBP lines of the same VanEck ETF); they ARE the
  // sleeve. SMH.US is NASDAQ-listed VanEck Semiconductor — a different fund, US-sited,
  // standing in for the mandate. instrumentIdentity venue-qualifies it precisely so the two
  // can never be conflated for storage or cost basis; this maps the ECONOMICS without
  // merging the instruments.
  SMH: { sleeve: "SMHLN", role: "mandate" },
  SMGB: { sleeve: "SMHLN", role: "alternate_line" },
  "SMH.US": { sleeve: "SMHLN", role: "stand_in" },

  // ── Emerging markets — §5.1 mandates VFEA (IE00BK5BR733). ──
  // VWO is the US-listed FTSE EM All Cap fund actually held. VFEM is what the v11 book
  // mandated — a DIFFERENT Vanguard FTSE EM vehicle (IE00B3VVMM84), so any residual line of
  // it is also a stand-in, not the mandate.
  VFEA: { sleeve: "VFEA", role: "mandate" },
  VWO: { sleeve: "VFEA", role: "stand_in" },
  VFEM: { sleeve: "VFEA", role: "stand_in" },

  // ── Bitcoin — §5.4 mandates IBIT and ONLY IBIT. ──
  // This is the row that binds by coincidence, and the easiest thing in the whole migration
  // to get wrong: the Grayscale mini trust's own ticker is `BTC`, which is what the v11 book
  // called the bitcoin SLEEVE. Rename the sleeve to IBIT without stating this alias and the
  // trust matches nothing — silently dropping USD 5,353 of real bitcoin out of the sleeve
  // and making the §5.4 violation invisible at exactly the moment §5.6 asks to see it.
  IBIT: { sleeve: "IBIT", role: "mandate" },
  BTC: { sleeve: "IBIT", role: "stand_in" },
  GBTC: { sleeve: "IBIT", role: "stand_in" },

  // ── Midstream — mandated, unfunded. Nothing is held, so nothing stands in. ──
  // MMLP.US is deliberately ABSENT: that ticker is Martin Midstream Partners L.P. on NASDAQ,
  // an unrelated operating company that merely shares a symbol with the Irish UCITS fund.
  // Mapping it here would fold a completely different security into a governed sleeve.
  MMLP: { sleeve: "MMLP", role: "mandate" },
} as const

/** §5.6's decision deadline, read from the document rather than typed here. */
export const DECISION_DEADLINE = RATIFIED_IMPLEMENTATION.decisionDeadline

export type DivergencePhase =
  /** Before the deadline. Contributions restricted to matching sleeves; verdicts provisional. */
  | "open"
  /** The deadline itself. Same restrictions; the decision is due today. */
  | "due"
  /** Past the deadline with no decision logged. A Red defect: ALL contributions pause. */
  | "red"
  /** A written decision has been logged (v1.3). Every sleeve eligible; nothing provisional. */
  | "resolved"

export interface DivergenceState {
  phase: DivergencePhase
  /** Negative once the deadline has passed. SGT calendar days, not elapsed hours. */
  daysUntilDeadline: number
  /** ISO date, from the document. */
  deadline: string
  /** Sleeves that may receive new money right now. Empty in the Red phase. */
  contributionEligibleSleeves: readonly string[]
  /** True from the day after the deadline: §5.6's `red_defect_contributions_pause`. */
  contributionsPaused: boolean
  /**
   * True while any sleeve is judged through the §5.6 mapping rather than on the mandated
   * vehicle itself. Every verdict shown to a person must say so — a compliance verdict on a
   * book you do not hold is an opinion, not a measurement.
   */
  verdictsProvisional: boolean
}

function parseIsoAsSgtDate(iso: string): SgtDate {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) throw new Error(`§5.6 deadline "${iso}" is not an ISO calendar date`)
  return { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) }
}

/**
 * The live §5.6 state.
 *
 * `today` is injected so every branch is testable — the 30 Nov / 1 Dec / 2 Dec transition is
 * the whole point of the rule and cannot be verified by waiting for it. Defaults to the
 * Singapore calendar date, never to `new Date()`.
 */
export function divergenceState(today: SgtDate = sgtToday()): DivergenceState {
  // v1.3: once a decision is logged, it is logged for good — the deadline ladder below is what
  // governed the account UP TO that point, not a state that can flip back to "open" because the
  // calendar date it was compared against changes. Checking this first, before the deadline math
  // runs at all, is what makes a resolved decision permanent rather than merely "not overdue yet".
  if (RATIFIED_IMPLEMENTATION.resolved) {
    return {
      phase: "resolved",
      daysUntilDeadline: 0,
      deadline: DECISION_DEADLINE,
      contributionEligibleSleeves: RATIFIED_IMPLEMENTATION.contributionEligibleSleeves,
      contributionsPaused: false,
      verdictsProvisional: RATIFIED_IMPLEMENTATION.verdictsProvisional,
    }
  }

  const deadline = parseIsoAsSgtDate(DECISION_DEADLINE)
  const dayMs = 86_400_000
  const daysUntilDeadline = Math.round(
    (sgtDateOnly(deadline).getTime() - sgtDateOnly(today).getTime()) / dayMs,
  )

  const phase: DivergencePhase = daysUntilDeadline > 0 ? "open" : daysUntilDeadline === 0 ? "due" : "red"
  const paused = phase === "red"

  return {
    phase,
    daysUntilDeadline,
    deadline: DECISION_DEADLINE,
    // In the Red phase nothing is eligible: the consequence of an overdue decision is that
    // contributions stop, not that they narrow further.
    contributionEligibleSleeves: paused ? [] : RATIFIED_IMPLEMENTATION.contributionEligibleSleeves,
    contributionsPaused: paused,
    verdictsProvisional: RATIFIED_IMPLEMENTATION.verdictsProvisional,
  }
}

/** The mandated sleeve a held ticker belongs to, or null if it is genuinely outside the book. */
export function mandatedSleeveFor(ticker: string): string | null {
  return HELD_TO_MANDATED_SLEEVE[ticker.trim().toUpperCase()]?.sleeve ?? null
}

/**
 * True for a held vehicle that STANDS IN for a mandated one rather than being it.
 *
 * Used to mark a verdict provisional at the row that earned it, so the disclosure is attached
 * to the specific sleeve being judged through a mapping rather than painted over the page.
 */
export function isDivergentVehicle(ticker: string): boolean {
  return HELD_TO_MANDATED_SLEEVE[ticker.trim().toUpperCase()]?.role === "stand_in"
}

/**
 * The INSTRUMENT ticker that is a sleeve's mandated vehicle — the row that carries the sleeve's
 * target and the only one a sync path can ever write into.
 *
 * For four of the five sleeves this is the sleeve's own name. For SMHLN it is `SMH`: the sleeve
 * is named after the London listing, but `instrumentIdentity` resolves that fund to `SMH` and
 * can never produce the string "SMHLN". A row keyed on the sleeve name would be unreachable —
 * created by provisioning, never matched by any broker line, permanently at zero.
 *
 * Returns null for a sleeve v1.2 does not govern, so callers can fall back to today's behaviour
 * (sleeve key IS the row ticker) for EQAC, DBMF and anything SBR governs.
 */
export function mandatedInstrumentFor(sleeve: string): string | null {
  const key = sleeve.trim().toUpperCase()
  const found = Object.entries(HELD_TO_MANDATED_SLEEVE).find(
    ([, v]) => v.sleeve === key && v.role === "mandate",
  )
  return found?.[0] ?? null
}

/** §5.6's own record of what is held against each sleeve, straight from the document. */
export const DIVERGENCES = RATIFIED_IMPLEMENTATION.divergences
