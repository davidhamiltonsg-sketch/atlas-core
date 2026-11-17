import type { LadderInstruction, StepStatus } from "@/lib/ladder"

interface Props {
  ladder: LadderInstruction
  monthlyContribution: number
  daysToWindow: number | null   // days until dealing window opens; null = window is open
  windowClosesLabel: string | null  // e.g. "31 Jul"; null = window closed for month
}

const SEVERITY_STYLES = {
  critical: "border-danger/60 bg-danger/[0.08] text-danger dark:text-danger",
  high:     "border-warning/60 bg-warning/[0.08] text-warning dark:text-warning",
  medium:   "border-[var(--deck-accent)]/40 bg-[var(--deck-accent)]/[0.08] text-[var(--deck-accent)] dark:text-[var(--deck-accent)]",
  low:      "border-border bg-card/60 text-foreground",
  none:     "border-border bg-card/60 text-foreground",
}

const stepStatusLabel: Record<StepStatus, string> = {
  fired:      "FIRED",
  passed:     "CLEAR",
  warning:    "WARN",
  not_reached: "—",
}

// Art. VI cockpit palette: --pass step CLEAR · --fire step FIRED · --drift warning.
const stepStatusColor: Record<StepStatus, string> = {
  fired:       "text-fire font-bold",
  passed:      "text-pass",
  warning:     "text-drift",
  not_reached: "text-muted-foreground/40",
}

// Numbered node on the stepper rail. The fired node gets a solid --fire fill and
// the gentle . ring (a box-shadow animation — so no Tailwind ring here,
// it would be overwritten mid-pulse); the rest are quiet tinted discs.
const stepNodeStyle: Record<StepStatus, string> = {
  fired:       "bg-fire text-white ",
  passed:      "bg-pass/15 text-pass ring-1 ring-pass/40",
  warning:     "bg-drift/15 text-drift ring-1 ring-drift/40",
  not_reached: "bg-muted text-muted-foreground/60",
}

/** Art. III Decision Ladder — 8-step display with instruction block. */
export function DecisionLadderCard({ ladder, monthlyContribution, daysToWindow, windowClosesLabel }: Props) {
  return (
    <div className="rounded-[14px] ring-hero overflow-hidden">
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-border flex items-center justify-between gap-3">
        <div>
          <p className="font-data text-[11px] font-bold uppercase tracking-widest text-primary">Art. III · Decision Ladder</p>
          <p className="font-display text-sm font-bold mt-0.5">{ladder.headline}</p>
        </div>
        {daysToWindow !== null ? (
          <span className="shrink-0 text-[11px] font-semibold px-2.5 py-1 rounded-full border border-muted-foreground/30 text-muted-foreground">
            WINDOW IN {daysToWindow}d
          </span>
        ) : windowClosesLabel ? (
          <span className="shrink-0 text-[11px] font-bold px-2.5 py-1 rounded-full border border-success/40 bg-success/10 text-success dark:text-success">
            WINDOW OPEN · CLOSES {windowClosesLabel}
          </span>
        ) : null}
      </div>

      {/* 8 steps — vertical stepper: a spine connects the numbered nodes and is
          coloured down to the deepest evaluated step, then falls to hairline. */}
      <div className="py-1">
        {(() => {
          const deepest = ladder.steps.reduce(
            (acc, s, i) => (s.status !== "not_reached" ? i : acc), -1)
          return ladder.steps.map((step, i) => (
            <div
              key={step.step}
              className={`relative px-5 py-2.5 flex items-center gap-3 ${step.status === "fired" ? "bg-fire/[0.05]" : ""}`}
            >
              {/* Rail segments above / below the node (node centre = 20px pad + 10px half-node) */}
              {i > 0 && (
                <span aria-hidden className={`absolute left-[29px] top-0 h-1/2 w-0.5 ${i <= deepest ? "bg-seal/40" : "bg-border"}`} />
              )}
              {i < ladder.steps.length - 1 && (
                <span aria-hidden className={`absolute left-[29px] top-1/2 bottom-0 w-0.5 ${i < deepest ? "bg-seal/40" : "bg-border"}`} />
              )}
              <span className={`font-data relative z-10 shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${stepNodeStyle[step.status]}`}>
                {step.step}
              </span>
              <div className="flex-1 min-w-0">
                <p className={`text-xs font-medium ${step.status === "not_reached" ? "text-muted-foreground/50" : ""}`}>{step.label}</p>
                {step.reason && <p className="text-[11px] text-muted-foreground truncate">{step.reason}</p>}
              </div>
              <span className={`shrink-0 text-[11px] tabular-nums ${stepStatusColor[step.status]}`}>
                {stepStatusLabel[step.status]}
              </span>
            </div>
          ))
        })()}
      </div>

      {/* Instruction block */}
      <div className={`m-4 rounded-lg border p-4 ${SEVERITY_STYLES[ladder.severity]}`}>
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider opacity-70 mb-1">{ladder.citation}</p>
            <p className="text-sm font-semibold leading-snug mb-1.5">{ladder.instruction}</p>
            <p className="text-xs opacity-80 leading-relaxed">{ladder.rationale}</p>
          </div>
        </div>
        <div className="mt-3 pt-3 border-t border-current/20 flex items-center justify-between gap-3">
          <p className="font-data text-[11px] opacity-70">{ladder.when}</p>
          {ladder.ticker && (
            <span className="font-data shrink-0 text-[11px] font-bold px-2 py-0.5 rounded bg-current/10 tabular-nums">
              {ladder.ticker}
            </span>
          )}
        </div>
      </div>

      {/* Exceptions */}
      {ladder.exceptions.length > 0 && (
        <div className="mx-4 mb-4 rounded-lg border border-warning/30 bg-warning/[0.06] p-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-warning dark:text-warning mb-1.5">
            {ladder.exceptions.length} Exception{ladder.exceptions.length > 1 ? "s" : ""} logged
          </p>
          <ul className="space-y-1">
            {ladder.exceptions.map((ex, i) => (
              <li key={i} className="text-[11px] text-warning dark:text-warning/90 leading-relaxed">· {ex}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
