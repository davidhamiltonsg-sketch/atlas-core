"use client"

import { useState, useTransition } from "react"
import { Wrench, Check, AlertCircle, Loader2 } from "lucide-react"
import { reconcileCostBasisManually } from "@/app/portfolio/actions"

export interface ManualCostBasisRow {
  holdingId: string
  ticker: string
  name: string
  valueSgd: number
}

const fmtS = (v: number) => `S$${Math.round(v).toLocaleString("en-SG")}`

/** Atlas: fallback for reconcileCostBasis (ReconcileButton) when the IBKR activity feed itself
 *  is unreachable. SBR: its ONLY path to a confirmed cost basis, since it has no IBKR activity
 *  feed at all. Either way the owner reads the total cost basis for a holding off their own
 *  broker statement and enters it here — recorded as owner-entered (costBasisSource "manual"),
 *  never mistaken for a broker-confirmed figure; on Atlas, the next successful IBKR reconcile
 *  overwrites it. */
export function ManualCostBasisPanel({ rows, plainEnglish = false }: { rows: ManualCostBasisRow[]; plainEnglish?: boolean }) {
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null)
  const [pending, startTransition] = useTransition()

  const L = plainEnglish
    ? {
        title: "Enter cost basis by hand",
        intro: "Type in each holding’s total cost (in SGD) from your own broker statement. This is recorded as owner-entered, not broker-confirmed.",
        apply: "Save",
      }
    : {
        title: "Enter cost basis manually",
        intro: "If the one-click reconcile above can’t reach your broker, enter each holding’s total cost basis (in SGD) straight from your own broker statement. This is recorded as owner-entered, not broker-confirmed — the next successful reconcile still overwrites it with the authoritative figure.",
        apply: "Apply cost basis",
      }

  const entries = rows
    .map((r) => {
      const raw = draft[r.holdingId]
      if (raw === undefined || raw === "") return null
      const costBasisSgd = parseFloat(raw)
      if (!Number.isFinite(costBasisSgd) || costBasisSgd < 0) return null
      return { holdingId: r.holdingId, costBasisSgd }
    })
    .filter((e): e is NonNullable<typeof e> => e !== null)

  function handleApply() {
    setMsg(null)
    startTransition(async () => {
      const result = await reconcileCostBasisManually(entries)
      if (result.success) {
        setMsg({ type: "success", text: plainEnglish
          ? `Done — ${result.applied} holding${result.applied === 1 ? "" : "s"} updated and noted.`
          : `Applied cost basis for ${result.applied} holding${result.applied === 1 ? "" : "s"} — logged to the governance log.` })
        setDraft({})
      } else {
        setMsg({ type: "error", text: result.error ?? "Could not apply the cost basis." })
      }
    })
  }

  return (
    <details className="rounded-xl border border-border bg-card overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-4 [&::-webkit-details-marker]:hidden">
        <Wrench className="h-4 w-4 text-muted-foreground shrink-0" />
        <span className="text-sm font-semibold">{L.title}</span>
        <span className="text-[11px] text-muted-foreground ml-auto">open ▾</span>
      </summary>
      <div className="border-t border-border p-5 space-y-4">
        <p className="text-xs text-muted-foreground leading-relaxed">{L.intro}</p>
        {rows.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="py-2 pr-3 font-semibold">Holding</th>
                    <th className="py-2 pr-3 font-semibold text-right">Current value</th>
                    <th className="py-2 font-semibold text-right">Cost basis (S$)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((r) => (
                    <tr key={r.holdingId}>
                      <td className="py-2 pr-3 font-bold whitespace-nowrap">{r.ticker}<span className="ml-2 font-normal text-muted-foreground hidden sm:inline">{r.name}</span></td>
                      <td className="py-2 pr-3 text-right tabular-nums text-muted-foreground whitespace-nowrap">{fmtS(r.valueSgd)}</td>
                      <td className="py-2 text-right">
                        <input
                          type="number" min="0" step="0.01" placeholder="e.g. 12500"
                          value={draft[r.holdingId] ?? ""}
                          onChange={(e) => setDraft((prev) => ({ ...prev, [r.holdingId]: e.target.value }))}
                          className="w-28 rounded border border-border bg-background px-2 py-1 text-right tabular-nums focus:outline-none focus:ring-1 focus:ring-primary"
                          aria-label={`Cost basis of ${r.ticker} in SGD`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              onClick={handleApply}
              disabled={pending || entries.length === 0}
              className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
            >
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {L.apply}{entries.length > 0 ? ` (${entries.length})` : ""}
            </button>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            {plainEnglish ? "Nothing needs this right now — every holding is reconciled." : "Nothing to enter right now — every holding is already reconciled."}
          </p>
        )}
        {msg && (
          <p className={`flex items-center gap-1.5 text-xs font-semibold ${msg.type === "success" ? "text-success" : "text-danger"}`}>
            {msg.type === "success" ? <Check className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
            {msg.text}
          </p>
        )}
      </div>
    </details>
  )
}
