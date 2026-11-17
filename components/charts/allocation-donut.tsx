"use client"

import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  ResponsiveContainer,
} from "recharts"
import { formatCurrency } from "@/lib/utils"
import type { Currency } from "@/lib/money"
import { AnimatedNumber } from "@/components/animated-number"
import { useSyncExternalStore } from "react"

interface HoldingSlice {
  ticker: string
  name: string
  actualPct: number
  targetPct: number
  color: string
  value: number
}

interface Props {
  data: HoldingSlice[]
  totalValue: number
  currency?: Currency
  subLabel?: string
}

function CustomTooltip({ active, payload, currency }: { active?: boolean; payload?: Array<{ payload: HoldingSlice }>; currency: Currency }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div className="chart-tooltip">
      <div className="flex items-center gap-2 mb-1">
        <div className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: d.color }} />
        <span className="font-bold text-foreground">{d.ticker}</span>
      </div>
      <div className="space-y-0.5 type-caption text-muted-foreground">
        <div className="flex justify-between gap-4">
          <span>Actual</span>
          <span className="font-semibold text-foreground tabular-nums">{d.actualPct.toFixed(1)}%</span>
        </div>
        <div className="flex justify-between gap-4">
          <span>Target</span>
          <span className="tabular-nums">{d.targetPct.toFixed(1)}%</span>
        </div>
        <div className="flex justify-between gap-4">
          <span>Value</span>
          <span className="tabular-nums">{formatCurrency(d.value, currency)}</span>
        </div>
      </div>
    </div>
  )
}

export function AllocationDonut({ data, totalValue, currency = "SGD", subLabel }: Props) {
  // Reduced motion: the ring sweep is JS-driven (Recharts), so the CSS media
  // query alone cannot stop it. Read it as external store state — server
  // snapshot false (animations on), client snapshot from matchMedia, with a
  // change subscription — so a reduced-motion user gets static rings with no
  // hydration mismatch. The CSS fade/scale/centre animations are disabled by
  // the media query in globals.css, and AnimatedNumber already honours
  // reduced motion itself, so the settled end state is what renders.
  const reducedMotion = useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)")
      mq.addEventListener("change", onChange)
      return () => mq.removeEventListener("change", onChange)
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  )
  return (
    <div className="flex flex-col items-center gap-0 donut-enter">
      {/* Donut */}
      {/* willChange/translateZ force this onto its own compositor layer — mobile Safari
          sometimes fails to repaint a rapidly-changing SVG <path d> without this hint, so the
          arc-sweep animation (Recharts drives it via requestAnimationFrame, not CSS) plays
          correctly on desktop Chrome but can render as an instant jump-to-final-state on an
          iPhone even though the underlying DOM values are genuinely animating the whole time. */}
      <div
        className="donut-wrap relative w-full transition-transform duration-300 group-hover:scale-[1.03]"
        style={{ height: 260, willChange: "transform", transform: "translateZ(0)" }}
      >
        <ResponsiveContainer width="100%" height={260}>
          <PieChart>
            {/* Outer ring: actual allocation */}
            <Pie
              data={data}
              cx="50%"
              cy="50%"
              innerRadius="58%"
              outerRadius="80%"
              dataKey="actualPct"
              strokeWidth={2}
              stroke="hsl(var(--card))"
              paddingAngle={2}
              startAngle={90}
              endAngle={-270}
              isAnimationActive={!reducedMotion}
              animationBegin={100}
              animationDuration={800}
              animationEasing="ease-out"
            >
              {data.map((entry) => (
                <Cell key={entry.ticker} fill={entry.color} />
              ))}
            </Pie>
            {/* Inner ring: target allocation */}
            <Pie
              data={data}
              cx="50%"
              cy="50%"
              innerRadius="40%"
              outerRadius="54%"
              dataKey="targetPct"
              strokeWidth={2}
              stroke="hsl(var(--card))"
              paddingAngle={2}
              startAngle={90}
              endAngle={-270}
              isAnimationActive={!reducedMotion}
              animationBegin={250}
              animationDuration={800}
              animationEasing="ease-out"
            >
              {data.map((entry) => (
                <Cell key={entry.ticker} fill={entry.color} fillOpacity={0.35} />
              ))}
            </Pie>
            <Tooltip content={<CustomTooltip currency={currency} />} />
          </PieChart>
        </ResponsiveContainer>

        {/* Centre label — fades in after the rings have mostly drawn. */}
        <div className="donut-centre absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <span className="type-caption font-medium text-muted-foreground uppercase tracking-wider">Total</span>
          <span className="donut-centre-total leading-tight">
            <AnimatedNumber value={totalValue} currency={currency} delay={300} duration={900} />
          </span>
          <span className="type-caption text-muted-foreground mt-0.5">{subLabel ?? `${currency} · Live`}</span>
        </div>
      </div>

      {/* Ring legend */}
      <div className="flex items-center gap-4 type-caption text-muted-foreground mb-2">
        <div className="flex items-center gap-1.5">
          <div className="h-2.5 w-2.5 rounded-full bg-foreground/70" />
          <span>Actual (outer)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="h-2.5 w-2.5 rounded-full bg-foreground/25" />
          <span>Target (inner)</span>
        </div>
      </div>

      {/* Allocation strip (v3) — the whole book at a glance: one segment per
          sleeve, width = actual %, colour = the constitution's sleeve palette.
          The donut above keeps the actual-vs-target rings; this adds the
          proportional read the donut alone never gave. */}
      <div className="atlas-allocation-strip" role="img" aria-label={`Allocation: ${data.map((d) => `${d.ticker} ${d.actualPct.toFixed(1)}%`).join(", ")}`}>
        {data.map((d) => (
          <i key={d.ticker} style={{ width: `${Math.max(d.actualPct, 0)}%`, backgroundColor: d.color }} title={`${d.ticker} ${d.actualPct.toFixed(1)}%`} />
        ))}
      </div>
      <div className="atlas-allocation-list">
        {data.map((d) => (
          <div key={d.ticker}>
            <i style={{ backgroundColor: d.color }} aria-hidden="true" />
            <b>{d.ticker}</b>
            <span>{d.actualPct.toFixed(1)}%</span>
            <small>target {d.targetPct.toFixed(1)}%</small>
          </div>
        ))}
      </div>
    </div>
  )
}
