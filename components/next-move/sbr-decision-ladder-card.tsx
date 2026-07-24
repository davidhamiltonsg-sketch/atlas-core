import type { Severity } from "@/lib/next-best-move"

export interface SbrLadderStep { n: number; title: string; detail: string }

interface Props {
  steps: SbrLadderStep[]
  firedStep: number
  severity: Severity
  reason: string
  constitutionVersion: string
}

type StepStatus = "fired" | "passed" | "not_reached"

const SEVERITY_STYLES: Record<Severity, string> = {
  critical: "border-red-500/60 bg-red-500/[0.08] text-red-700 dark:text-red-300",
  high:     "border-amber-500/60 bg-amber-500/[0.08] text-amber-700 dark:text-amber-300",
  medium:   "border-violet-500/40 bg-violet-500/[0.08] text-violet-700 dark:text-violet-300",
  low:      "border-border bg-card/60 text-foreground",
  none:     "border-border bg-card/60 text-foreground",
}

const stepStatusLabel: Record<StepStatus, string> = { fired: "FIRED", passed: "CLEAR", not_reached: "—" }
const stepStatusColor: Record<StepStatus, string> = {
  fired:       "text-fire font-bold",
  passed:      "text-pass",
  not_reached: "text-muted-foreground/40",
}
const stepNodeStyle: Record<StepStatus, string> = {
  fired:       "bg-fire text-white pulse-fire",
  passed:      "bg-pass/15 text-pass ring-1 ring-pass/40",
  not_reached: "bg-muted text-muted-foreground/60",
}

/** SBR's six-step decision ladder — same rail language as Atlas's Art. XIII card, driven by
    the constitution's own decisionLadder text instead of a second hardcoded copy. */
export function SbrDecisionLadderCard({ steps, firedStep, severity, reason, constitutionVersion }: Props) {
  return (
    <div className="rounded-2xl ring-hero overflow-hidden">
      <div className="px-5 py-3.5 border-b border-border">
        <p className="font-data text-[10px] font-bold uppercase tracking-widest text-primary">Decision Ladder</p>
        <p className="font-display text-sm font-bold mt-0.5">This month&apos;s routing rule</p>
      </div>

      <div className="py-1">
        {steps.map((step) => {
          const status: StepStatus = step.n < firedStep ? "passed" : step.n === firedStep ? "fired" : "not_reached"
          return (
            <div
              key={step.n}
              className={`relative px-5 py-2.5 flex items-center gap-3 ${status === "fired" ? "bg-fire/[0.05]" : ""}`}
            >
              {step.n > 1 && (
                <span aria-hidden className={`absolute left-[29px] top-0 h-1/2 w-0.5 ${step.n <= firedStep ? "bg-seal/40" : "bg-border"}`} />
              )}
              {step.n < steps.length && (
                <span aria-hidden className={`absolute left-[29px] top-1/2 bottom-0 w-0.5 ${step.n < firedStep ? "bg-seal/40" : "bg-border"}`} />
              )}
              <span className={`font-data relative z-10 shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${stepNodeStyle[status]}`}>
                {step.n}
              </span>
              <div className="flex-1 min-w-0">
                <p className={`text-xs font-medium ${status === "not_reached" ? "text-muted-foreground/50" : ""}`}>{step.title}</p>
                <p className="text-[10px] text-muted-foreground truncate">{step.detail}</p>
              </div>
              <span className={`shrink-0 text-[10px] tabular-nums ${stepStatusColor[status]}`}>
                {stepStatusLabel[status]}
              </span>
            </div>
          )
        })}
      </div>

      <div className={`m-4 rounded-lg border p-4 ${SEVERITY_STYLES[severity]}`}>
        <p className="text-[10px] font-bold uppercase tracking-wider opacity-70 mb-1">Silicon Brick Road {constitutionVersion} · Step {firedStep}</p>
        <p className="text-xs opacity-80 leading-relaxed">{reason}</p>
      </div>
    </div>
  )
}
