"use client"

import { useEffect, useState, useTransition } from "react"
import { RefreshCw, CheckCircle2, AlertTriangle, Info } from "lucide-react"
import { reconcileCostBasis } from "@/app/portfolio/actions"
import { setRefreshing } from "@/lib/client/refresh-signal"

export function ReconcileButton() {
  const [isPending, startTransition] = useTransition()
  const [result, setResult] = useState<{
    success: boolean; tradesImported?: number; dividendsImported?: number; ledgerImported?: number; contributionsImported?: number; error?: string; note?: string
  } | null>(null)

  useEffect(() => {
    setRefreshing(isPending)
    return () => setRefreshing(false)
  }, [isPending])

  function handleReconcile() {
    setResult(null)
    startTransition(async () => {
      const res = await reconcileCostBasis()
      setResult(res)
      // A `note` means nothing importable was found — that's exactly the situation someone
      // clicking this after seeing "still needs reconciling" needs explained, not a toast that
      // vanishes in 4 seconds before they've read it.
      if (res.success && !res.note) setTimeout(() => setResult(null), 4000)
    })
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        onClick={handleReconcile}
        disabled={isPending}
        className="inline-flex items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-sm hover:opacity-90 transition-opacity disabled:opacity-50"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`} />
        {isPending ? "Reconciling…" : "Reconcile Cost Basis"}
      </button>

      {result && (
        <div className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
          !result.success
            ? "bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20"
            : result.note
            ? "bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20"
            : "bg-green-500/10 text-green-600 dark:text-green-400 border border-green-500/20"
        }`}>
          {!result.success
            ? <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            : result.note
            ? <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            : <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />}
          <p>
            {!result.success
              ? result.error ?? "Couldn't reconcile"
              : result.note
              ? result.note
              : `Reconciled — ${result.tradesImported ?? 0} trade${result.tradesImported !== 1 ? "s" : ""}, ${result.dividendsImported ?? 0} dividend${result.dividendsImported !== 1 ? "s" : ""}, ${result.ledgerImported ?? 0} cash entr${result.ledgerImported !== 1 ? "ies" : "y"} checked against your broker`}
          </p>
        </div>
      )}
    </div>
  )
}
