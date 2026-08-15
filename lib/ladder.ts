import { computeNextBestMove, type EngineMarket, type PositionInput, type Severity } from "@/lib/next-best-move"
import { GOVERNED_LINE_ALIASES } from "@/lib/instrument-identity"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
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
  const legacy = positions.some((p) => p.value > 0 && !GOVERNED_OR_VEHICLE.has(p.ticker) && !(GOVERNED_LINE_ALIASES[p.ticker] && GOVERNED_OR_VEHICLE.has(GOVERNED_LINE_ALIASES[p.ticker])))
  const firedStep = move.severity === "critical" ? 1 : legacy ? 2 : move.ticker ? 3 : 4
  const steps = labels.map<LadderStep>((label, index) => {
    const step = index + 1
    if (step < firedStep) return { step, label, status: "passed", reason: "No trigger." }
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
