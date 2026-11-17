import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { formatCurrency } from "@/lib/utils"

export interface NextMovePreviewCardProps {
  action: string
  what: string
  ticker: string | null
  shares: number | null
  sgdPrice: number | null
  amountPrimary: string
  amountSecondary: string | null
  windowOpen: boolean
  windowLabel: string
  accent: "violet" | "sky"
  planBlockedReason?: string | null // why no share count was published — shown, never silent
  children?: React.ReactNode // slot for <LogExecutionButton>
}

/**
 * A compact, actionable "what's next" card for the dashboards — the home-page answer to
 * "what should I do right now," not just a link to go find out. Built from the same
 * computeNextMovePlan() the full /next screen uses, so the two can never disagree about
 * this month's move.
 */
export function NextMovePreviewCard(p: NextMovePreviewCardProps) {
  const accentText = p.accent === "sky" ? "text-[var(--deck-accent)]" : "text-[var(--deck-accent)]"
  const accentBorder = p.accent === "sky" ? "hover:border-[var(--deck-accent)]/30" : "hover:border-[var(--deck-accent)]/30"
  return (
    <section className="rounded-[14px] border border-border bg-card card-elevated p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">What&apos;s next</p>
          <h2 className="mt-1 text-lg font-black leading-tight">{p.action}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{p.what}</p>
        </div>
        <span className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-bold ${
          p.windowOpen ? "border-success/40 bg-success/10 text-success" : "border-border text-muted-foreground"
        }`}>
          {p.windowOpen ? "WINDOW OPEN" : "WINDOW"} · {p.windowLabel}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-3 mb-4">
        <div className="rounded-xl bg-muted/30 px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Amount</p>
          <p className="mt-0.5 font-bold tabular-nums">{p.amountPrimary}</p>
          {p.amountSecondary && <p className="text-[10px] text-muted-foreground tabular-nums">{p.amountSecondary}</p>}
        </div>
        <div className="rounded-xl bg-muted/30 px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Whole shares</p>
          {p.shares !== null && p.ticker ? (
            <>
              <p className={`mt-0.5 font-bold tabular-nums ${accentText}`}>{p.shares} × {p.ticker}</p>
              {p.sgdPrice && p.sgdPrice > 0 && <p className="text-[10px] text-muted-foreground tabular-nums">at {formatCurrency(p.sgdPrice, "SGD")}</p>}
            </>
          ) : (
            <p className="mt-0.5 font-bold text-muted-foreground">—</p>
          )}
        </div>
        <Link href="/next" className={`group flex flex-col justify-center items-center gap-0.5 rounded-xl border border-border transition-colors ${accentBorder} hover:bg-accent/30`}>
          <span className="text-[11px] font-bold">Open This Month</span>
          <ArrowRight className={`h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 ${accentText}`} />
        </Link>
      </div>

      {p.planBlockedReason && (
        <p className="rounded-xl border border-warning/40 bg-warning/[0.06] px-3 py-2.5 text-[11px] text-warning" role="alert">
          Share count withheld: {p.planBlockedReason}
        </p>
      )}

      {p.children}
    </section>
  )
}
