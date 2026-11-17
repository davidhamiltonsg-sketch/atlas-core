"use client"

import { useEffect, useState, useTransition } from "react"
import { RefreshCw, CheckCircle2, AlertTriangle } from "lucide-react"
import { refreshLivePrices } from "@/app/portfolio/actions"
import { setRefreshing } from "@/lib/client/refresh-signal"

export function RefreshPricesButton() {
  const [isPending, startTransition] = useTransition()
  const [result, setResult] = useState<{ success: boolean; updated?: number; unitsUpdated?: number; added?: number; removed?: number; source?: "ibkr" | "yahoo"; note?: string; error?: string } | null>(null)

  // Publish pending state so sibling components (the holdings table) can show a
  // loading skeleton while this refresh — and the revalidation it triggers — is in flight.
  useEffect(() => {
    setRefreshing(isPending)
    return () => setRefreshing(false)
  }, [isPending])

  function handleRefresh() {
    setResult(null)
    startTransition(async () => {
      const res = await refreshLivePrices()
      setResult(res)
      if (res.success) {
        setTimeout(() => setResult(null), 4000)
      }
    })
  }

  return (
    <>
      {/* Same plate type as "Closing Refresh" (.deck-button-refresh) — these two sat side by
          side as a solid-filled primary button next to a white outline one, reading as two
          different kinds of control rather than two peers offering different refresh depths.
          Fragment root (not a wrapper div): inside .cockpit-toolbar this button IS a grid
          cell, so a wrapper would break the equal-cell sizing; the result toast below is a
          second grid child that spans the full row (.cockpit-toolbar-note). */}
      <button
        onClick={handleRefresh}
        disabled={isPending}
        className="deck-button-refresh disabled:opacity-50"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`} />
        <span>{isPending ? "Fetching prices…" : "Refresh Live Prices"}</span>
      </button>

      {result && (
        <div className={`cockpit-toolbar-note flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
          result.success
            ? "bg-success/10 text-success dark:text-success border border-success/20"
            : "bg-danger/10 text-danger dark:text-danger border border-danger/20"
        }`}>
          {result.success
            ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            : <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />}
          <div>
            <p>
              {result.success
                ? result.source === "ibkr"
                  ? `${result.updated} holding${result.updated !== 1 ? "s" : ""} synced from your broker — share counts and prices updated`
                    + (result.unitsUpdated ? ` · ${result.unitsUpdated} share count${result.unitsUpdated !== 1 ? "s" : ""} changed` : "")
                    + (result.added ? ` · ${result.added} new holding${result.added !== 1 ? "s" : ""} added` : "")
                    + (result.removed ? ` · ${result.removed} sold-out holding${result.removed !== 1 ? "s" : ""} removed` : "")
                  : `${result.updated} price${result.updated !== 1 ? "s" : ""} updated from live market data`
                : result.error ?? "Couldn't fetch prices"}
            </p>
            {result.success && result.note && (
              <p className="text-muted-foreground mt-0.5">{result.note}</p>
            )}
          </div>
        </div>
      )}
    </>
  )
}
