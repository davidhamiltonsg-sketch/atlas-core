import { computeNextBestMove, type EngineMarket, type PositionInput, type Severity } from "@/lib/next-best-move"
import { GOVERNED_LINE_ALIASES } from "@/lib/instrument-identity"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import { mandatedSleeveFor } from "@/lib/ratified/divergence"
import { ATLAS_CORE } from "@/lib/constitutions"

// Governed target tickers plus the Bitcoin accumulation vehicle — anything else holding
// value (and not an alternate exchange line) is a legacy/migration row for step 2.
const GOVERNED_OR_VEHICLE = new Set<string>([...ATLAS_SPEC.funds.map((f) => f.ticker), "IBIT"])

export type { PositionInput }
export interface LiveMarketPos { price: number; lo52: number; hi52: number; histVolPct?: number }
export type StepStatus = "fired" | "passed" | "warning" | "not_reached"
export interface LadderStep { step: number; label: string; status: StepStatus; reason?: string }
export interface LadderOptions {
  market?: EngineMarket
  lookThroughHardBreach?: { label: string; pct: number; hard: number; trimTicker: string | null }
  lookThroughSoftWarning?: { label: string; pct: number; soft: number }
  portfolioDrawdownPct?: number
  drawdownDays?: number
  /**
   * Whether the caller actually evaluated §4 look-through. An absent `lookThroughHardBreach`
   * is ambiguous on its own — it means both "evaluated, no breach" and "never evaluated" —
   * and rendering the second as CLEAR is how a live hard breach came to display as passing
   * on /next. Callers that ran computeLookThrough set this; everyone else gets an honest
   * "not evaluated" rung instead of a green one.
   */
  lookThroughEvaluated?: boolean
}
export interface LadderInstruction {
  firedStep: number
  severity: Severity
  ticker: string | null
  headline: string
  instruction: string
  rationale: string
  when: string
  citation: string
  steps: LadderStep[]
  exceptions: string[]
  isTerminal: boolean
}

const labels = [
  "Hard limits and look-through",
  "Legacy-position migration",
  "Contribution-first rebalancing",
  "Hold the constitutional course",
]

export function computeLadder(positions: PositionInput[], _totalValue: number, opts: LadderOptions = {}): LadderInstruction {
  const move = computeNextBestMove(positions, 0, {
    market: opts.market,
    lookThroughBreach: opts.lookThroughHardBreach,
    portfolioDrawdownPct: opts.portfolioDrawdownPct,
    drawdownDays: opts.drawdownDays,
  })
  // An alternate exchange line of a governed instrument (EQQQ/SEMI — same ISIN as EQAC/SMH)
  // is governed exposure inside its sleeve, never a migration item — mirrors the same
  // exclusion next-best-move.ts's computeNextBestMove applies (lib/next-best-move.ts:116).
  // An alias row is only exempt while its governed line is itself still governed —
  // with EQAC retired under v11, EQQQ (its alternate exchange line) is legacy exposure too.
  // A vehicle §5.6 maps into a governed sleeve is a DIVERGENT MEMBER of that sleeve, never a
  // migration item. GOVERNED_OR_VEHICLE holds SLEEVE keys, so on the live v1.2 book — where
  // the semiconductor sleeve is held as SMH.US, emerging markets as VWO and part of bitcoin
  // as BTC — every one of those funded rows failed the set test and this fired step 2,
  // "Legacy-position migration", on the cockpit, /next, mission control and the monthly cron.
  //
  // computeNextBestMove and portfolio-engine-v2 were both taught to consult mandatedSleeveFor
  // during the v1.2 migration; this was missed, and check-current-runtime only asserted the
  // fix in portfolio-engine-v2. Same family, same fix.
  const legacy = positions.some((p) =>
    p.value > 0
    && !GOVERNED_OR_VEHICLE.has(p.ticker)
    && mandatedSleeveFor(p.ticker) === null
    && !(GOVERNED_LINE_ALIASES[p.ticker] && GOVERNED_OR_VEHICLE.has(GOVERNED_LINE_ALIASES[p.ticker])))
  const firedStep = move.severity === "critical" ? 1 : legacy ? 2 : move.ticker ? 3 : 4
  const steps = labels.map<LadderStep>((label, index) => {
    const step = index + 1
    if (step < firedStep) {
      // Step 1 is only genuinely CLEAR if look-through was actually run. A step that was
      // never evaluated must never render as passed.
      if (step === 1 && !opts.lookThroughEvaluated) {
        return { step, label, status: "not_reached", reason: "Look-through was not evaluated for this view; hard limits shown from ticker-level caps only." }
      }
      return { step, label, status: "passed", reason: "No trigger." }
    }
    if (step === firedStep) return { step, label, status: "fired", reason: move.why }
    return { step, label, status: "not_reached" }
  })
  const exceptions: string[] = []
  if (opts.lookThroughSoftWarning) exceptions.push(`${opts.lookThroughSoftWarning.label} is ${opts.lookThroughSoftWarning.pct.toFixed(1)}%, above its ${opts.lookThroughSoftWarning.soft}% watch level; refresh sources and route cash away from its largest contributor.`)
  if ((opts.portfolioDrawdownPct ?? 0) <= -20) exceptions.push(`Portfolio drawdown is ${opts.portfolioDrawdownPct?.toFixed(1)}%; the constitution does not permit panic selling.`)
  return {
    firedStep, severity: move.severity, ticker: move.ticker, headline: move.action,
    instruction: move.what, rationale: move.why, when: move.when,
    citation: `Atlas Core Constitution v${ATLAS_CORE.version} · contribution-first decision ladder`,
    steps, exceptions, isTerminal: move.severity === "none",
  }
}
