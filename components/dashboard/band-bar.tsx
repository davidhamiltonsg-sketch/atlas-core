export type HoldingStatus = "healthy" | "soft" | "hard"

export interface BandBarProps {
  actualPct: number
  targetPct: number
  toleranceBand: number
  hardCapPct: number | null
  // A sleeve's floor (e.g. IBIT, DBMFE) is as much a hard bound as its cap — dropping below
  // it is exactly as much a breach as rising above the cap, but until now nothing drew it.
  hardFloorPct?: number | null
  status: HoldingStatus
}

// Inline "position within the band" gauge — healthy (green) zone target±tolerance,
// hard (red) zones beyond the cap AND below the floor, a target tick, and a dot at the
// current weight.
export function BandBar({ actualPct, targetPct, toleranceBand, hardCapPct, hardFloorPct, status }: BandBarProps) {
  const healthyLow = Math.max(0, targetPct - toleranceBand)
  const healthyHigh = targetPct + toleranceBand
  const hard = hardCapPct ?? targetPct + toleranceBand * 2
  const scale = Math.max(hard + 2, actualPct + 1, healthyHigh + 1)
  const pct = (v: number) => `${Math.min(100, Math.max(0, (v / scale) * 100))}%`
  const dot = status === "hard" ? "hsl(var(--danger))" : status === "soft" ? "hsl(var(--warning))" : "hsl(var(--success))"
  return (
    <div className="w-[120px]">
      <div className="relative h-3 rounded bg-muted overflow-hidden">
        {/* hard zone beyond the cap */}
        {hardCapPct !== null && (
          <div className="absolute inset-y-0 bg-danger/15" style={{ left: pct(hard), right: 0 }} />
        )}
        {/* hard zone below the floor */}
        {hardFloorPct != null && hardFloorPct > 0 && (
          <div className="absolute inset-y-0 bg-danger/15" style={{ left: 0, width: pct(hardFloorPct) }} />
        )}
        {/* healthy zone */}
        <div className="absolute inset-y-0 bg-success/20 bar-fill" style={{ left: pct(healthyLow), width: `calc(${pct(healthyHigh)} - ${pct(healthyLow)})` }} />
        {/* target tick */}
        <div className="absolute inset-y-0 w-px bg-foreground/30" style={{ left: pct(targetPct) }} />
        {/* current-weight dot */}
        <div className="absolute top-1/2 h-2 w-2 rounded-full -translate-x-1/2 -translate-y-1/2 ring-1 ring-background marker-land" style={{ left: pct(actualPct), background: dot }} />
      </div>
      <div className="mt-0.5 flex justify-between text-[11px] tabular-nums text-muted-foreground">
        <span className="font-semibold text-foreground">{actualPct.toFixed(1)}%</span>
        <span>target {targetPct}%</span>
      </div>
    </div>
  )
}
