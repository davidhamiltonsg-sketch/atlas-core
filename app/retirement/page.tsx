import { Shell } from "@/components/shell"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { redirect } from "next/navigation"
import { activePortfolioContext } from "@/lib/active-portfolio"
import { formatCurrency } from "@/lib/utils"
import { getCachedHkdSgdRate, getCachedAudSgdRate, convertRetirementToSgd } from "@/lib/retirement-fx"
import { RetirementAccountsPanel } from "@/components/retirement/manual-entry"
import { Landmark } from "lucide-react"

// No broker API exists for either account — balances are manually entered and periodically
// re-confirmed by the owner, not synced. Atlas-only: SBR's constitution has no equivalent.
export const dynamic = "force-dynamic"

async function getRetirementData(userId: string) {
  const [accounts, hkdSgdRate, audSgdRate] = await Promise.all([
    db.retirementAccount.findMany({ where: { userId }, orderBy: { provider: "asc" } }),
    getCachedHkdSgdRate(),
    getCachedAudSgdRate(),
  ])

  const rows = accounts.map((a) => ({
    id: a.id,
    provider: a.provider,
    jurisdiction: a.jurisdiction,
    currency: a.currency,
    balance: a.balance,
    balanceSgd: convertRetirementToSgd(a.balance, a.currency, hkdSgdRate, audSgdRate),
    asOf: a.asOf.toISOString(),
    note: a.note,
  }))
  const totalSgd = rows.reduce((s, r) => s + r.balanceSgd, 0)
  const staleDays = rows.length
    ? Math.floor((Date.now() - Math.min(...rows.map((r) => new Date(r.asOf).getTime()))) / 86_400_000)
    : null

  return { rows, totalSgd, staleDays }
}

export default async function RetirementPage() {
  const session = await getSession()
  if (!session) redirect("/login")
  const active = await activePortfolioContext(session)
  if (active.constitutionId !== "atlas-core") redirect("/")

  const canMutate = session.role === "admin" || session.userId === active.owner.id
  const { rows, totalSgd, staleDays } = await getRetirementData(active.owner.id)

  return (
    <Shell
      title="Retirement Accounts"
      subtitle="Sun Life HK MPF and Australian Retirement Trust super — outside IBKR, entered by hand"
      userName={session.name}
      isAdmin={session.role === "admin"}
      constitutionId={active.constitutionId}
    >
      <div className="space-y-5">
        <div className="rounded-xl border border-border bg-card/60 p-5">
          <div className="flex items-start gap-3">
            <Landmark className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold">Not synced, not governed</h2>
              <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
                Neither provider exposes an API, so these balances are typed in by hand and only as current as the
                last time they were re-confirmed. They sit outside the Atlas Core constitution entirely — no target
                weight, no drift band, no governance verdict — this page exists purely so they are visible somewhere,
                feeding the combined net-worth figure on the dashboard.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card/60 p-5">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold">Combined retirement balance</h2>
            <span className="font-data text-lg font-bold tabular-nums">{formatCurrency(totalSgd, "SGD")}</span>
          </div>
          {staleDays !== null && staleDays > 90 && (
            <p className="mt-1 text-[11px] text-warning">
              Oldest confirmation is {staleDays} days old — worth checking both providers for a current balance.
            </p>
          )}
        </div>

        <RetirementAccountsPanel accounts={rows} canMutate={canMutate} />
      </div>
    </Shell>
  )
}
