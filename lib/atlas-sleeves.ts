// ─────────────────────────────────────────────────────────────────────────────
// Atlas Core — the sleeve model: which rows make up a sleeve, what target each carries,
// and how the sleeve is judged.
//
// This file exists because of one assumption that used to be true and no longer is:
// THE ROW THAT CARRIES A SLEEVE'S TARGET IS NAMED AFTER THE SLEEVE.
//
// Under v11 that held. The bitcoin sleeve was the single exception (sleeve BTC, instruments
// BTC/IBIT/GBTC) and got its own bespoke mechanism. v1.2 makes it false for SMHLN — a sleeve
// named after the London listing, whose instrument `instrumentIdentity` resolves to `SMH` and
// which it can never emit as the string "SMHLN" — and only accidentally true for VFEA, MMLP
// and IBIT.
//
// The assumption was repeated in five places, each written at a different time:
//   • CORE_DEFAULTS keyed by sleeve, consumed by ensureCoreHoldings as a holding key
//   • applyEconomicSleeves' alias loop, resolving the governed row by name
//   • applyBitcoinSleeve, correct only because IBIT is both sleeve and instrument
//   • `h.ticker === sleeveKey ? HARD_THRESHOLDS[h.ticker] : undefined`, in three files
//   • next-best-move's buyRowFor, `positions.find(p => p.ticker === sleeve)`
//
// Three copies of one mechanism is how the fourth gets forgotten, which is exactly what
// happened. This is the one mechanism.
//
// WHAT IS NOT UNIFIED HERE. ACCUMULATION_PAIRS stays separate and stays in lib/constants.ts.
// It answers a different question — BUYABILITY — and folding the §5.6 stand-ins into it would
// make SMH and VFEA contribution targets, which §5.6 forbids. Distribution and buyability
// merely coincide for bitcoin. The tables stay data; only the function that consumes them is
// shared.
// ─────────────────────────────────────────────────────────────────────────────

import { ATLAS_SPEC, atlasHardCapPct, atlasSoftBand, type AtlasFundSpec } from "@/lib/portfolio-spec"
import { economicSleeveTicker, type SleeveScope } from "@/lib/instrument-identity"
import { mandatedInstrumentFor, isDivergentVehicle, divergenceState } from "@/lib/ratified/divergence"
import { getBitcoinCyclePhase } from "@/lib/bitcoin-cycle"
import type { SgtDate } from "@/lib/sgt-date"

/** Sleeve key → its constitutional target. */
const ATLAS_TARGETS: Readonly<Record<string, number>> = Object.fromEntries(
  ATLAS_SPEC.funds.map((f) => [f.ticker, f.target]),
)

/**
 * The INSTRUMENT ticker that carries a sleeve's target.
 *
 * `SMHLN → SMH`; every other governed sleeve is its own instrument. A sleeve v1.2 does not
 * govern (EQAC, DBMF, and everything SBR governs) falls back to its own key, which preserves
 * today's behaviour for those.
 */
export function sleeveMandateTicker(sleeve: string): string {
  return mandatedInstrumentFor(sleeve) ?? sleeve
}

/**
 * Distribute each sleeve's constitutional target across the rows that make it up.
 *
 * Rows that are not the mandated line hold in place — effective target = their own current
 * weight, so zero buy and zero sell pressure. The mandated line takes whatever remains of the
 * sleeve target (and the largest stand-in takes it when no mandated row exists yet). That is
 * the §5.6 posture stated arithmetically: a stand-in generates no signal in either direction,
 * and buying more of a vehicle you may be about to migrate away from never becomes the app's
 * advice. No funded row is ever judged against zero.
 *
 * The members' effective targets sum to `max(sleeveTarget, standInPct)` — the sleeve's own
 * target in the ordinary case, and the stand-in total when the stand-ins ALONE already exceed
 * it (SMH.US is 8.6% of the live book against a sleeve target of 8). The remainder clamps at
 * zero because the alternative is handing the mandated line a negative target, which reads as
 * a sell instruction on a row holding nothing. An over-target sleeve is still caught: the
 * hard cap and soft band are judged on the sleeve's COMBINED weight by judgeAtlasSleeves,
 * against the constitutional target, never against these redistributed row targets.
 *
 * IDEMPOTENT, and this matters: pages bake the effective target into engine inputs and the
 * engines apply it again. The transform reads only `actualPct` (never mutated) and the
 * constitutional target from the spec — never the incoming `targetPct` — so a second
 * application recomputes identical values. Pinned by test rather than left to a comment.
 *
 * SCOPE IS REQUIRED, with no default, exactly as `economicSleeveTicker`'s is and for the same
 * reason. A default of "atlas-core" is what let mission control run the Atlas model over an SBR
 * book: the call read as book-agnostic and silently was not. Naming the book at every call site
 * is the only thing that makes a new surface state which constitution it is judging.
 *
 * A DEEP NO-OP for Silicon Brick Road. Every SBR sleeve hits the guard below: VWRA, EQAC,
 * DBMFE and A35 have no stand-ins; SBR's `SMH` IS the mandate for sleeve SMHLN; SBR's `BTC`
 * sleeve has no IBIT row. That is load-bearing — app/mission-control/page.tsx calls this for
 * whichever constitution is active, SBR included — so it is asserted in check-sbr-boundary
 * rather than left as reasoning.
 */
export function applyEconomicSleeves<T extends { ticker: string; actualPct: number; targetPct: number }>(
  positions: T[],
  scope: SleeveScope,
): T[] {
  // SBR has no accumulation or stand-in model of its own — its constitution names one vehicle
  // per sleeve and holds it. Returning early is not a convenience: mission control calls this
  // for WHICHEVER constitution is active, and SBR's bitcoin row is keyed BTC, which the Atlas
  // map reads as a stand-in for IBIT. Without this the Atlas model rewrote SBR's BTC target
  // from its own 5% to Atlas's 8% — and every SBR check would still have passed, measuring a
  // book its constitution does not describe. check-sbr-boundary asserts this directly.
  if (scope !== "atlas-core") return positions
  const sleeveOf = (t: string) => economicSleeveTicker(t, "atlas-core")
  const sleeves = new Set(positions.map((p) => sleeveOf(p.ticker)))
  let out = positions

  for (const sleeve of sleeves) {
    const sleeveTarget = ATLAS_TARGETS[sleeve]
    if (sleeveTarget === undefined) continue          // a sleeve v1.2 does not govern
    const mandate = sleeveMandateTicker(sleeve)
    const members = out.filter((p) => sleeveOf(p.ticker) === sleeve)
    // Summed across ALL non-mandate lines at once. The loop this replaces recomputed from the
    // already-mutated array once per alias, so two alias lines feeding one sleeve would each
    // overwrite the mandate row with `target − thatAliasOnly` — the same reasoning the old
    // applyBitcoinSleeve gave for summing both Grayscale trusts together.
    const standIns = members.filter((p) => p.ticker !== mandate)
    const standInPct = standIns.reduce((s, p) => s + p.actualPct, 0)
    if (standInPct <= 0) continue                     // nothing to redistribute

    const remainder = Math.max(0, sleeveTarget - standInPct)
    const hasMandateRow = members.some((p) => p.ticker === mandate)
    // The remainder needs somewhere to land. Normally that is the mandated row. When the
    // sleeve is held ENTIRELY through stand-ins and the mandated row does not exist yet —
    // the state production is in before ensureCoreHoldings has run — it goes to the largest
    // stand-in instead, so a funded row is never judged against a zero target and the
    // members' targets still sum to the sleeve's.
    const fallback = hasMandateRow
      ? null
      : standIns.reduce<typeof standIns[number] | null>((best, p) => (best && best.actualPct >= p.actualPct ? best : p), null)

    out = out.map((p) => {
      if (sleeveOf(p.ticker) !== sleeve) return p
      if (p.ticker === mandate) return { ...p, targetPct: remainder }
      const own = p.actualPct
      return { ...p, targetPct: fallback && p.ticker === fallback.ticker ? own + remainder : own }
    })
  }
  return out
}

/**
 * The bitcoin sleeve alone. Retained as a named delegate because the contract checks and tests
 * reference it by name, and because "what does the bitcoin overlay do" is a question worth
 * being able to ask directly.
 */
export function applyBitcoinSleeve<T extends { ticker: string; actualPct: number; targetPct: number }>(
  positions: T[],
  scope: SleeveScope,
): T[] {
  return applyEconomicSleeves(positions, scope)
}

export interface SleeveVerdict {
  sleeve: string
  /** Combined weight of every member row. */
  actualPct: number
  /** The CONSTITUTIONAL target — never a redistributed one. */
  targetPct: number
  /** Cycle-resolved for IBIT. */
  hardCapPct: number | null
  hardFloorPct: number | null
  /** The soft band in force, already clamped to the live hard cap (§5.3). */
  soft: { low: number; high: number }
  overCap: boolean
  underFloor: boolean
  isHard: boolean
  isSoft: boolean
  /** §5.6: held through a stand-in, so this verdict is reached through a mapping. */
  provisional: boolean
  /** §5.6: may this sleeve receive new money right now? */
  contributionEligible: boolean
}

/**
 * Judge every governed sleeve.
 *
 * Iterates ATLAS_SPEC.funds, NOT the position rows — the same choice `evaluateFundLimits`
 * makes, and for the same reason: a sleeve that is entirely unheld must still be judged
 * against its floor. MMLP at 0% is a real state the constitution has an opinion about.
 *
 * This replaces `h.ticker === sleeveKey ? HARD_THRESHOLDS[h.ticker] : undefined`, which made a
 * sleeve's hard band reachable only through a row that happened to be named after the sleeve.
 * Under v1.2 the only such row for the semiconductor sleeve was a phantom that no sync path
 * could write into — so deleting the phantom without this would have silently disabled the
 * §5.2 hard band for that sleeve entirely.
 */
export function judgeAtlasSleeves(
  rows: ReadonlyArray<{ ticker: string; actualPct: number }>,
  today?: SgtDate,
): Map<string, SleeveVerdict> {
  const phase = getBitcoinCyclePhaseKey()
  const divergence = divergenceState(today)
  const eligible = new Set(divergence.contributionEligibleSleeves)

  const actualBySleeve = new Map<string, number>()
  const provisionalBySleeve = new Map<string, boolean>()
  for (const r of rows) {
    const sleeve = economicSleeveTicker(r.ticker, "atlas-core")
    actualBySleeve.set(sleeve, (actualBySleeve.get(sleeve) ?? 0) + r.actualPct)
    if (isDivergentVehicle(r.ticker) && r.actualPct > 0) provisionalBySleeve.set(sleeve, true)
  }

  const out = new Map<string, SleeveVerdict>()
  for (const fund of ATLAS_SPEC.funds) {
    const actualPct = actualBySleeve.get(fund.ticker) ?? 0
    const hardCapPct = atlasHardCapPct(fund as AtlasFundSpec, phase)
    const soft = atlasSoftBand(fund as AtlasFundSpec, phase)
    // Inclusive, matching evaluateGovernance and evaluateFundLimits: sitting exactly ON a hard
    // bound is a breach, not a pass. A zero floor is met at zero (MMLP's hard band opens at
    // 0.0), while a positive floor is breached at zero — the same rule evaluateFundLimits
    // applies, so the dashboard and the compliance page can never disagree about an unheld
    // sleeve again.
    const overCap = hardCapPct !== null && actualPct >= hardCapPct
    const underFloor = fund.hardFloor !== null && actualPct <= fund.hardFloor && (actualPct > 0 || fund.hardFloor > 0)
    const isHard = overCap || underFloor
    out.set(fund.ticker, {
      sleeve: fund.ticker,
      actualPct,
      targetPct: fund.target,
      hardCapPct,
      hardFloorPct: fund.hardFloor,
      soft,
      overCap,
      underFloor,
      isHard,
      isSoft: !isHard && actualPct > 0 && (actualPct < soft.low || actualPct > soft.high),
      provisional: provisionalBySleeve.get(fund.ticker) ?? false,
      contributionEligible: eligible.has(fund.ticker),
    })
  }
  return out
}

/** lib/bitcoin-cycle speaks "post-halving-bull"; the ratified spec speaks "post_halving_bull". */
function getBitcoinCyclePhaseKey() {
  const phase = getBitcoinCyclePhase()
  return phase === "post-halving-bull" ? "post_halving_bull" as const
    : phase === "bear" ? "bear_risk_off" as const
    : "normal" as const
}
