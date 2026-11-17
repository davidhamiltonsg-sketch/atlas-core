import { AlertTriangle } from "lucide-react"

// Shared STALE indicator — shown wherever a live figure has fallen back to the last
// verified value (Finnhub unavailable). Consistent amber pill across the app.
export function StaleBadge({ label = "STALE", title }: { label?: string; title?: string }) {
  return (
    <span
      title={title ?? "Live data unavailable — showing the last verified figures."}
      className="inline-flex items-center gap-1 rounded-full bg-warning/10 text-warning dark:text-warning ring-1 ring-warning/20 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide"
    >
      <AlertTriangle className="h-2.5 w-2.5" /> {label}
    </span>
  )
}
