"use client"

import { useState, useTransition } from "react"
import { RefreshCw, Check, AlertCircle } from "lucide-react"
import { refreshLookThroughAction } from "@/app/reports/actions"

export function RefreshLookThroughButton({ lastUpdated, compact = false }: { lastUpdated: Date | null; compact?: boolean }) {
  const [isPending, startTransition] = useTransition()
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null)
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(lastUpdated)

  function handleRefresh() {
    setResult(null)
    startTransition(async () => {
      const res = await refreshLookThroughAction()
      if (res.error) {
        setResult({ ok: false, msg: res.error })
      } else {
        // A partial failure (one source down at Yahoo) used to leave this stuck at "Never
        // refreshed" forever, even when every OTHER source — the ones actually feeding this
        // book's freshness check — came back fine. Any successful ticker means the refresh
        // genuinely ran just now; the per-ticker errors below still say exactly what's still
        // outstanding.
        if (res.updated?.length) setRefreshedAt(new Date())
        const warnings = res.errors?.length ? ` (${res.errors.join("; ")})` : ""
        setResult({ ok: true, msg: `Updated ${res.updated?.join(", ")}${warnings}` })
      }
    })
  }

  const ageLabel = refreshedAt
    ? `Oldest required source checked ${refreshedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" })}`
    : "Never refreshed — using estimates"

  return (
    <div className="flex flex-col items-end gap-1.5">
      <button
        onClick={handleRefresh}
        disabled={isPending}
        className={`no-print inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-60 ${compact ? "border-cyan-400/30 bg-cyan-400/[0.07] text-cyan-300 hover:bg-cyan-400/10" : "border-violet-500/30 bg-violet-500/[0.06] text-violet-500 hover:bg-violet-500/10"}`}
      >
        <RefreshCw className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`} />
        {isPending ? "Checking sources…" : compact ? "Refresh source data" : "Refresh Holdings Data"}
      </button>
      <p className="text-[11px] text-muted-foreground">{ageLabel}</p>
      {result && (
        <div className={`flex items-start gap-1.5 text-[11px] max-w-xs text-right ${result.ok ? "text-green-500" : "text-red-500"}`}>
          {result.ok
            ? <Check className="h-3 w-3 shrink-0 mt-0.5" />
            : <AlertCircle className="h-3 w-3 shrink-0 mt-0.5" />}
          {result.msg}
        </div>
      )}
    </div>
  )
}
