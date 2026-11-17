import { Shell } from "@/components/shell"
import { getSession } from "@/lib/session"
import { redirect } from "next/navigation"
import { activePortfolioContext } from "@/lib/active-portfolio"
import { computeNextMovePlan } from "@/lib/next-move-plan"
import { SILICON_BRICK_ROAD as SBR } from "@/lib/constitutions"
import { NextMoveScreen } from "@/components/next-move/next-move-screen"
import { LogExecutionButton } from "@/components/next-move/log-execution-button"
import { DecisionLadderCard } from "@/components/cockpit/decision-ladder-card"
import { SbrDecisionLadderCard } from "@/components/next-move/sbr-decision-ladder-card"
import { ChevronDown } from "lucide-react"

// Live dealing-window countdown — never let a static cache freeze it.
export const dynamic = "force-dynamic"

export default async function NextPage() {
  const session = await getSession()
  if (!session) redirect("/login")
  const active = await activePortfolioContext(session)
  const isSbr = active.constitutionId === "silicon-brick-road"
  const d = await computeNextMovePlan(active.owner.id, active.constitutionId)
  const canLog = session.role === "admin" || session.userId === active.owner.id

  return (
    <Shell
      title={isSbr ? "What To Do This Month" : "This Month"}
      subtitle={isSbr ? "Your one action, in one screen" : "This month's constitution-permitted action"}
      userName={session.name}
      isAdmin={session.role === "admin"}
      constitutionId={active.constitutionId}
    >
      <NextMoveScreen
        action={d.move.action}
        what={d.move.what}
        ticker={d.buyTicker}
        amountPrimary={d.amountPrimary}
        amountSecondary={d.amountSecondary}
        shares={d.shares}
        sgdPrice={d.selectedSgdPrice > 0 ? d.selectedSgdPrice : null}
        planLine={d.planLine}
        planBlockedReason={d.planBlockedReason}
        windowOpen={d.windowOpen}
        windowLabel={d.windowLabel}
        accent={isSbr ? "sky" : "violet"}
      >
        {d.buyTicker && d.shares !== null && d.shares > 0 && (
          <LogExecutionButton
            ticker={d.buyTicker}
            shares={d.shares}
            alreadyLogged={d.alreadyLogged}
            canLog={canLog}
            accent={isSbr ? "sky" : "violet"}
          />
        )}
        {d.alreadyLogged && (d.shares === null || d.shares === 0) && (
          <p className="text-xs text-center text-success font-semibold">This month&apos;s purchase is already logged.</p>
        )}
        {isSbr && d.sbrStepStatuses !== null && (
          <details className="group rounded-[14px] border border-border bg-card card-elevated overflow-hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-[11px] font-bold uppercase tracking-widest text-muted-foreground [&::-webkit-details-marker]:hidden">
              Why this month&apos;s rule — SBR decision ladder
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
            </summary>
            <div className="px-3 pb-3">
              <SbrDecisionLadderCard
                steps={SBR.decisionLadder}
                statuses={d.sbrStepStatuses}
                severity={d.move.severity}
                reason={d.move.why}
                constitutionVersion={SBR.version}
              />
            </div>
          </details>
        )}
        {!isSbr && d.ladder && (
          <details className="group rounded-[14px] border border-border bg-card card-elevated overflow-hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-[11px] font-bold uppercase tracking-widest text-muted-foreground [&::-webkit-details-marker]:hidden">
              Why this move — Art. III ladder
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
            </summary>
            <div className="px-3 pb-3">
              <DecisionLadderCard
                ladder={d.ladder}
                monthlyContribution={d.planAmount}
                daysToWindow={d.daysToWindow}
                windowClosesLabel={d.windowClosesLabel}
              />
            </div>
          </details>
        )}
      </NextMoveScreen>
    </Shell>
  )
}
