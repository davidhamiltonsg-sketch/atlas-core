import type { Severity } from "@/lib/next-best-move"
import type { SbrLadderStepStatus } from "@/lib/sbr-engine"

export interface SbrLadderStep { n: number; title: string; detail: string }

interface Props {
  steps: SbrLadderStep[]
  statuses: Record<number, SbrLadderStepStatus>
  severity: Severity
  reason: string
  constitutionVersion: string
}

const SEVERITY_STYLES: Record<Severity, string> = {
  critical: "border-danger/60 bg-danger/[0.08] text-danger dark:text-danger",
  high:     "border-warning/60 bg-warning/[0.08] text-warning dark:text-warning",
  medium:   "border-[var(--deck-accent)]/40 bg-[var(--deck-accent)]/[0.08] text-[var(--deck-accent)] dark:text-[var(--deck-accent)]",
  low:      "border-border bg-card/60 text-foreground",
  none:     "border-border bg-card/60 text-foreground",
}

const stepStatusLabel: Record<SbrLadderStepStatus, string> = {
  fired: "FIRED", watch: "WATCH", passed: "CLEAR", not_evaluated: "MANUAL", not_reached: "—",
}
const stepStatusColor: Record<SbrLadderStepStatus, string> = {
  fired:         "text-fire font-bold",
  watch:         "text-drift font-bold",
  passed:        "text-pass",
  not_evaluated: "text-muted-foreground/70",
  not_reached:   "text-muted-foreground/40",
}
const stepNodeStyle: Record<SbrLadderStepStatus, string> = {
  fired:         "bg-fire text-white ",
  watch:         "bg-drift/20 text-drift ring-1 ring-drift/50",
  passed:        "bg-pass/15 text-pass ring-1 ring-pass/40",
  not_evaluated: "bg-transparent text-muted-foreground/70 ring-1 ring-border",
  not_reached:   "bg-muted text-muted-foreground/60",
}

/** SBR's six-step decision ladder — same rail language as Atlas's Art. III card, driven by
    the constitution's own decisionLadder text. Statuses come from sbrLadderStatuses
    (lib/sbr-engine.ts), which mirrors sbrRoute's real control flow — steps 3 and 4 are
    never marked "passed" because the routing engine never actually checks them. */
export function SbrDecisionLadderCard({ steps, statuses, severity, reason, constitutionVersion }: Props) {
  const activeStep = steps.find((s) => statuses[s.n] === "fired" || statuses[s.n] === "watch")
  return (
    <div className="rounded-[14px] ring-hero overflow-hidden">
      <div className="px-5 py-3.5 border-b border-border">
        <p className="font-data text-[11px] font-bold uppercase tracking-widest text-primary">Decision Ladder</p>
        <p className="font-display text-sm font-bold mt-0.5">This month&apos;s routing rule</p>
      </div>

      <div className="py-1">
        {steps.map((step) => {
          const status = statuses[step.n] ?? "not_reached"
          const isActive = status === "fired" || status === "watch"
          return (
            <div
              key={step.n}
              className={`relative px-5 py-2.5 flex items-center gap-3 ${isActive ? "bg-fire/[0.05]" : ""}`}
            >
              {step.n > 1 && (
                <span aria-hidden className={`absolute left-[29px] top-0 h-1/2 w-0.5 ${status !== "not_reached" ? "bg-seal/40" : "bg-border"}`} />
              )}
              {step.n < steps.length && (
                <span aria-hidden className={`absolute left-[29px] top-1/2 bottom-0 w-0.5 ${!isActive && status !== "not_reached" ? "bg-seal/40" : "bg-border"}`} />
              )}
              <span className={`font-data relative z-10 shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${stepNodeStyle[status]}`}>
                {step.n}
              </span>
              <div className="flex-1 min-w-0">
                <p className={`text-xs font-medium ${status === "not_reached" ? "text-muted-foreground/50" : ""}`}>{step.title}</p>
                <p className="text-[11px] text-muted-foreground truncate">{isActive ? reason : step.detail}</p>
                {status === "not_evaluated" && (
                  <p className="text-[11px] text-muted-foreground/60 italic mt-0.5">Not checked by this month&apos;s routing — reviewed separately on Compliance.</p>
                )}
              </div>
              <span className={`shrink-0 text-[11px] tabular-nums ${stepStatusColor[status]}`}>
                {stepStatusLabel[status]}
              </span>
            </div>
          )
        })}
      </div>

      <div className={`m-4 rounded-lg border p-4 ${SEVERITY_STYLES[severity]}`}>
        <p className="text-[11px] font-bold uppercase tracking-wider opacity-70 mb-1">Silicon Brick Road {constitutionVersion}{activeStep ? ` · Step ${activeStep.n}` : ""}</p>
        <p className="text-xs opacity-80 leading-relaxed">{reason}</p>
      </div>
    </div>
  )
}
