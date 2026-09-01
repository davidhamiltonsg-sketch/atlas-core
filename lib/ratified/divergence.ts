// ─────────────────────────────────────────────────────────────────────────────
// Atlas Core Constitution v1.2 §5.6 — the gap between the mandated book and the held book.
//
// §5.1 names five vehicles. The account holds three of them by economic exposure and none of
// them by instrument in two cases: the semiconductor sleeve mandates the Irish UCITS SMH LN
// and holds NASDAQ-listed SMH; the emerging-markets sleeve mandates VFEA and holds VWO; the
// bitcoin sleeve mandates IBIT alone under §5.4 and holds IBIT plus a second trust.
//
// Previous constitutions left that gap implicit — the app simply governed a book that did
// not exist and reported verdicts as though it did. v1.2 makes the divergence a first-class,
// dated, EXPIRING state with its own restrictions, and this module is that state.
//
// Three properties matter and are the reason this is a pure function of a supplied date:
//
//   1. It EXPIRES. The decision is due 1 Dec 2026, and from 2 Dec it becomes a Red defect
//      that pauses all contributions. A deadline that only fires when the wall clock says so
//      is a deadline nobody can test until it is too late to fix.
//
//   2. It compares SGT CALENDAR DATES, not UTC instants. The owner is in Singapore; the
//      infrastructure clock is UTC. 2 Dec 07:59 UTC is still 1 Dec in Singapore, so a naive
//      instant comparison pauses contributions eight hours early — on a day the constitution
//      says is still available.
//
//   3. It RESTRICTS CONTRIBUTIONS while it holds. Only sleeves whose held vehicle matches
//      the mandate may receive new money, which today is VWRA and IBIT. That is the document
//      working as written, and it is deliberately narrow: buying more of a vehicle you may
//      be about to migrate away from is the thing §5.6 exists to stop.
// ─────────────────────────────────────────────────────────────────────────────

import { RATIFIED_IMPLEMENTATION } from "@/lib/ratified/atlas-v1-2"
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
export interface HeldVehicle {
  /** The mandated sleeve this line counts toward. */
  sleeve: string
  /**
   * True when the line STANDS IN for the mandated vehicle rather than being it.
   *
   * Not derivable by comparing the ticker to the sleeve name: SMH (the Irish UCITS line) is
   * the mandated vehicle even though the sleeve is named SMHLN, while SMH.US is a different
   * fund standing in for it. The distinction decides whether a verdict is provisional, so it
   * is stated per row rather than inferred from a string.
   */
  divergent: boolean
}

export const HELD_TO_MANDATED_SLEEVE: Readonly<Record<string, HeldVehicle>> = {
  // ── Core — no divergence. The mandated fund is the held fund. ──
  VWRA: { sleeve: "VWRA", divergent: false },

  // ── Semiconductors — §5.1 mandates the Irish UCITS SMH LN (IE00BMC38736). ──
  // SMH and SMGB are that fund (USD and GBP lines of the same VanEck ETF); they ARE the
  // sleeve. SMH.US is NASDAQ-listed VanEck Semiconductor — a different fund, US-sited,
  // standing in for the mandate. instrumentIdentity venue-qualifies it precisely so the two
  // can never be conflated for storage or cost basis; this maps the ECONOMICS without
  // merging the instruments.
  SMH: { sleeve: "SMHLN", divergent: false },
  SMGB: { sleeve: "SMHLN", divergent: false },
  "SMH.US": { sleeve: "SMHLN", divergent: true },

  // ── Emerging markets — §5.1 mandates VFEA (IE00BK5BR733). ──
  // VWO is the US-listed FTSE EM All Cap fund actually held. VFEM is what the v11 book
  // mandated — a DIFFERENT Vanguard FTSE EM vehicle (IE00B3VVMM84), so any residual line of
  // it is also a stand-in, not the mandate.
  VFEA: { sleeve: "VFEA", divergent: false },
  VWO: { sleeve: "VFEA", divergent: true },
  VFEM: { sleeve: "VFEA", divergent: true },

  // ── Bitcoin — §5.4 mandates IBIT and ONLY IBIT. ──
  // This is the row that binds by coincidence, and the easiest thing in the whole migration
  // to get wrong: the Grayscale mini trust's own ticker is `BTC`, which is what the v11 book
  // called the bitcoin SLEEVE. Rename the sleeve to IBIT without stating this alias and the
  // trust matches nothing — silently dropping USD 5,353 of real bitcoin out of the sleeve
  // and making the §5.4 violation invisible at exactly the moment §5.6 asks to see it.
  IBIT: { sleeve: "IBIT", divergent: false },
  BTC: { sleeve: "IBIT", divergent: true },
  GBTC: { sleeve: "IBIT", divergent: true },

  // ── Midstream — mandated, unfunded. Nothing is held, so nothing stands in. ──
  // MMLP.US is deliberately ABSENT: that ticker is Martin Midstream Partners L.P. on NASDAQ,
  // an unrelated operating company that merely shares a symbol with the Irish UCITS fund.
  // Mapping it here would fold a completely different security into a governed sleeve.
  MMLP: { sleeve: "MMLP", divergent: false },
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
  return HELD_TO_MANDATED_SLEEVE[ticker.trim().toUpperCase()]?.divergent ?? false
}

/** §5.6's own record of what is held against each sleeve, straight from the document. */
export const DIVERGENCES = RATIFIED_IMPLEMENTATION.divergences
