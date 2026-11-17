import type { Constitution, ConstitutionFund } from "@/lib/constitutions"
import { economicSleeveTicker, type SleeveScope } from "@/lib/instrument-identity"
import { getBitcoinSleeveHardCap, isBitcoinSleeveTicker } from "@/lib/bitcoin-cycle"

export type Align = "ok" | "watch" | "breach"
export interface GovCheck { id: string; label: string; status: Align; detail: string }

interface Pos { ticker: string; actualPct: number }

// Alternate exchange lines of the same instrument (EQQQ→EQAC, SEMI→SMH, IBIT/GBTC→BTC) and
// SMH's venue-qualified ".L" line must roll into one governed sleeve before any limit is
// judged — this is the exact normalization gap that let SBR's checks miss an aliased
// holding entirely (see lib/sbr-look-through.ts). Shared here so Atlas and SBR can never
// diverge on it again.
function sleeveTicker(ticker: string, scope: SleeveScope): string {
  const raw = ticker.trim().toUpperCase()
  return economicSleeveTicker(raw === "SMH.L" ? "SMH" : raw, scope)
}

// Article II Bitcoin sleeve halving-cycle overlay — BTC's hard cap flexes with the cycle
// phase (lib/bitcoin-cycle.ts) instead of the flat value stored on the constitution's fund
// registry. Both ATLAS_CORE.funds and SILICON_BRICK_ROAD.funds carry the "normal" phase
// value (8) as their static baseline; every consumer of the fund list for a governance or
// routing decision must resolve the live cap through this function first, so a phase change
// can never need a matching edit in a second file.
export function withDynamicBitcoinCap(funds: ConstitutionFund[], scope: SleeveScope): ConstitutionFund[] {
  const liveCap = getBitcoinSleeveHardCap(scope)
  // Matched by MEMBERSHIP, not by the literal "BTC". Atlas v1.2 keys its bitcoin sleeve on
  // IBIT and SBR on BTC, so a hardcoded ticker silently stopped applying the overlay to
  // whichever book was not the one it named — leaving the static baseline cap in force.
  return funds.map((f) => (isBitcoinSleeveTicker(f.ticker) ? { ...f, hardCap: liveCap } : f))
}

export function sleeveActuals(positions: Pos[], scope: SleeveScope): Map<string, number> {
  const m = new Map<string, number>()
  for (const p of positions) {
    const k = sleeveTicker(p.ticker, scope)
    m.set(k, (m.get(k) ?? 0) + p.actualPct)
  }
  return m
}

/**
 * Per-fund hard cap / floor / soft-band check — the single implementation for every
 * constitution's Article II-equivalent portfolio-construction limits (hard floor/cap and
 * soft drift band per fund). Reads limits straight off
 * ConstitutionFund (target/rangeLow/rangeHigh/hardCap/floor), which is already the shared
 * shape both ATLAS_CORE.funds and SILICON_BRICK_ROAD.funds are built from — so a threshold
 * fix here never needs a matching edit in a second file.
 *
 * Boundaries are inclusive (>=/<=): a sleeve sitting EXACTLY on a limit is already AT the
 * limit the constitution names ("at 8%, stop adding and review"), not one basis point shy
 * of it.
 *
 * Iterates the constitution's fund list (not the live positions array), so a governed fund
 * that is entirely unheld — 0%, not just under target — still gets judged against its floor.
 * The previous position-keyed loops silently skipped any fund absent from the positions
 * array, which could hide a genuine floor breach (e.g. a floor-mandated sleeve sold to zero).
 */
export function evaluateFundLimits(funds: ConstitutionFund[], positions: Pos[], scope: SleeveScope): GovCheck {
  const actual = sleeveActuals(positions, scope)
  let hard = 0, soft = 0
  const hardTickers: string[] = [], softTickers: string[] = []
  for (const f of funds) {
    const a = actual.get(f.ticker) ?? 0
    const overHard = f.hardCap !== null && a >= f.hardCap
    // A zero floor is met at zero (MMLP's hard band opens at 0.0 — holding nothing
    // satisfies it), while a positive floor is breached at zero. The bare `a <= floor`
    // read flagged MMLP-at-0 as a hard breach on the compliance page while the dashboard
    // (judgeAtlasSleeves) read it healthy; the `(a > 0 || floor > 0)` guard is the one
    // rule both pinned behaviours agree on — see the zero-floor tests.
    const underFloor = f.floor !== undefined && a <= f.floor && (a > 0 || f.floor > 0)
    if (overHard || underFloor) { hard++; hardTickers.push(f.ticker) }
    else if (a < f.rangeLow || a > f.rangeHigh) { soft++; softTickers.push(f.ticker) }
  }
  // Both categories can be true at once (fund A hard-breached, unrelated fund B merely
  // soft-drifted) — status takes the worse of the two per usual, but the detail names
  // every affected fund in both categories, not just the worse one. A single hard-breach
  // check should never silently hide an independent soft-band drift elsewhere.
  const detail = hard
    ? `${hardTickers.join(", ")} outside a hard limit${soft ? `; ${softTickers.join(", ")} outside a soft band` : ""}`
    : soft
    ? `${softTickers.join(", ")} outside a soft band`
    : "All governed sleeves are within their bands"
  return {
    id: "drift", label: "Allocation bands",
    status: hard ? "breach" : soft ? "watch" : "ok",
    detail,
  }
}

/** Combined-sleeve ceiling (e.g. EQAC + SMH) — shared by every constitution that defines
 *  one via Constitution.combined, which is already the same shape for Atlas and SBR. */
export function evaluateCombinedSleeve(combined: NonNullable<Constitution["combined"]>, positions: Pos[], scope: SleeveScope): GovCheck {
  const actual = sleeveActuals(positions, scope)
  const total = combined.tickers.reduce((s, t) => s + (actual.get(t) ?? 0), 0)
  return {
    id: "combined",
    label: combined.label,
    status: total >= combined.hard ? "breach" : total >= combined.warning ? "watch" : "ok",
    detail: `${total.toFixed(1)}%; watch ${combined.warning}%, hard ${combined.hard}%`,
  }
}

export function summarize(checks: GovCheck[]): { breaches: number; watches: number; overall: Align } {
  const breaches = checks.filter((c) => c.status === "breach").length
  const watches = checks.filter((c) => c.status === "watch").length
  return { breaches, watches, overall: breaches ? "breach" : watches ? "watch" : "ok" }
}
