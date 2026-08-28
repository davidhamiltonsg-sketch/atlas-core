// ─────────────────────────────────────────────────────────────────────────────
// Article VI redesign budget (v11.4) — the rate limit, separated from the wait.
//
// v11.3 left a single dial doing two jobs badly. v11.4 splits them:
//
//   LATENCY   how long from deciding a change to acting on it — 7 days, capped by
//             MAX_GOVERNANCE_PERIOD_DAYS. Never longer, so the book stays nimble.
//   SPACING   minimum gap between two redesigns — 7 days. Stops same-week churn.
//   RATE      how many discretionary redesigns in a rolling year — 4. Stops the year
//             from filling up with them.
//
// The rate limit is the one that actually bounds tinkering, and it is the one the old
// 90-day moratorium was really providing (90 days ≈ four a year). Keeping four while
// dropping the wait to seven days is the whole point of v11.4.
//
// A budget is NOT a waiting period, so the 7-day ceiling does not apply to it. When the
// budget is exhausted you are not waiting — you are out until a slot ages out, which can
// be months. That is the accepted cost of bounding frequency at all; the two properties
// cannot both hold (see the v11.4 minute).
// ─────────────────────────────────────────────────────────────────────────────

import { GOVERNANCE_PERIODS } from "@/lib/portfolio-spec"

export interface RedesignEntry {
  /** Date the change took effect. */
  on: string
  version: string
  what: string
  /** Whether this consumed one of the rolling-year slots. */
  consumesSlot: boolean
  /** Why it did not, when it did not. Required whenever consumesSlot is false, so an
   *  exemption is always an argued position rather than an unexplained zero. */
  exemption?: string
}

/**
 * WHAT CONSUMES A SLOT — the line, drawn once.
 *
 * A slot is consumed by a DISCRETIONARY change to a target weight, band or hard cap.
 * That is the same scope the moratorium always had, and the same exemptions apply:
 * rule-mandated trims, migrations and cycle-overlay adjustments are free, because they
 * are the governance working rather than the owner redesigning.
 *
 * Two additions v11.4 makes explicit:
 *   - A CORRECTION that removes an internal contradiction is free, provided it moves the
 *     rule strictly tighter. Repairing a band that escaped its own hard floor is not a
 *     redesign, and charging for it would discourage fixing defects.
 *   - A PROCEDURAL amendment — one that changes Article VI itself and touches no target,
 *     band or cap — is free under the scope as written.
 *
 * That second one is a known gap and is deliberately visible: v11.2, v11.3 and v11.4 each
 * cost nothing, so the amendment rules can still be rewritten without ever spending a
 * slot. If the budget should bind on procedure too, the fix is to charge procedural
 * amendments a slot or give them a separate small budget. Not done here because it was
 * not what was asked for.
 */
export const REDESIGN_LEDGER: readonly RedesignEntry[] = [
  {
    on: "2026-07-28", version: "10.7",
    what: "Bitcoin hard cap moved from a flat 8% to the cycle-aware 6–10% overlay.",
    consumesSlot: false,
    exemption: "Cycle-overlay adjustment — expressly exempt in Article VI's own final sentence.",
  },
  {
    on: "2026-08-17", version: "11.0",
    what: "Every target recomposed: EQAC and DBMFE retired; VFEM, MMLP and Visa admitted.",
    consumesSlot: true,
  },
  {
    on: "2026-08-19", version: "11.1",
    what: "MMLP retired, managed-futures sleeve admitted, SMH trimmed to 10, core migrating VWRA → FWRA.",
    consumesSlot: true,
  },
  {
    on: "2026-08-19", version: "11.1",
    what: "FWRA band ±5 → ±2.4 and SMH ±3 → ±2, clipping both inside their own hard floors.",
    consumesSlot: false,
    exemption: "Correction of an internal contradiction, strictly tighter. Both bands ran below their own hard floors as filed; repairing that is not a redesign.",
  },
  {
    on: "2026-08-19", version: "11.2",
    what: "Cooling-off 30 → 7 days, both constitutions.",
    consumesSlot: false,
    exemption: "Procedural — Article VI only. No target, band or cap moved.",
  },
  {
    on: "2026-08-19", version: "11.3",
    what: "Ceiling introduced: no governance waiting period may exceed 7 days. Moratorium 90 → 7.",
    consumesSlot: false,
    exemption: "Procedural — Article VI only. No target, band or cap moved.",
  },
  {
    on: "2026-08-19", version: "11.4",
    what: "Rate limit split from the wait: 4 discretionary redesigns per rolling year, spacing and latency held at 7 days.",
    consumesSlot: false,
    exemption: "Procedural — Article VI only. No target, band or cap moved.",
  },
]

export interface RedesignBudget {
  limit: number
  windowDays: number
  /** Slots used inside the rolling window ending today. */
  consumed: number
  remaining: number
  exhausted: boolean
  /** The consuming entry that will age out first, freeing a slot. */
  nextSlotFreesOn: string | null
  /** Minimum-spacing state, which binds independently of the budget. */
  lastRedesignOn: string | null
  nextPermittedOn: string | null
  spacingMet: boolean
  /** True only when a discretionary redesign is permitted right now on BOTH counts. */
  redesignPermitted: boolean
  blockedBy: "rolling-year budget" | "minimum spacing" | null
}

const DAY_MS = 86_400_000
const ROLLING_WINDOW_DAYS = 365

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}
function utcDay(d: Date): string {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString().slice(0, 10)
}

/**
 * Evaluates both limbs against a date. Pure — the caller supplies `today`, so no
 * server/client clock split can change a verdict, and every case is testable.
 */
export function redesignBudget(today: Date): RedesignBudget {
  const todayIso = utcDay(today)
  const windowOpensOn = addDays(todayIso, -ROLLING_WINDOW_DAYS)

  const consuming = REDESIGN_LEDGER.filter((e) => e.consumesSlot)
  // Strictly inside the rolling window: an entry exactly 365 days old has aged out.
  const inWindow = consuming.filter((e) => e.on > windowOpensOn)
  const consumed = inWindow.length
  const remaining = Math.max(0, GOVERNANCE_PERIODS.redesignsPerRollingYear - consumed)
  const exhausted = remaining === 0

  const oldestInWindow = inWindow.map((e) => e.on).sort()[0] ?? null
  const nextSlotFreesOn = exhausted && oldestInWindow ? addDays(oldestInWindow, ROLLING_WINDOW_DAYS + 1) : null

  // Spacing is measured against EVERY redesign, including exempt ones. An exemption
  // excuses a change from the annual count; it does not license two changes in one day.
  const lastRedesignOn = REDESIGN_LEDGER.map((e) => e.on).sort().at(-1) ?? null
  const nextPermittedOn = lastRedesignOn ? addDays(lastRedesignOn, GOVERNANCE_PERIODS.redesignMoratoriumDays) : null
  const spacingMet = nextPermittedOn === null || todayIso >= nextPermittedOn

  return {
    limit: GOVERNANCE_PERIODS.redesignsPerRollingYear,
    windowDays: ROLLING_WINDOW_DAYS,
    consumed,
    remaining,
    exhausted,
    nextSlotFreesOn,
    lastRedesignOn,
    nextPermittedOn,
    spacingMet,
    redesignPermitted: !exhausted && spacingMet,
    // Budget named first: when both bind, the budget is the longer wait by far, and
    // naming spacing would imply a change is days away when it may be months.
    blockedBy: exhausted ? "rolling-year budget" : !spacingMet ? "minimum spacing" : null,
  }
}
