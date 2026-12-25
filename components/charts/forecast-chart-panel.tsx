"use client"

import { useState } from "react"
import {
  AreaChart, Area,
  XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine,
} from "recharts"
import { TrendingUp, Activity, DollarSign } from "lucide-react"

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ExtendedForecastPoint {
  year: number
  label: string
  yr: number
  // Nominal scenarios
  conservative: number
  base: number
  aggressive: number
  savings: number
  vtBenchmark: number
  // Real (inflation-adjusted)
  realConservative: number
  realBase: number
  realAggressive: number
  realSavings: number
  realVtBenchmark: number
  // Uncertainty cone (log-normal P10/P90 around base)
  coneP10: number
  coneP90: number
  realConeP10: number
  realConeP90: number
  // Contribution sensitivity at base CAGR
  contribLow: number
  contribHigh: number
}

export interface MilestoneMarker {
  value: number
  label: string
}

interface Props {
  data: ExtendedForecastPoint[]
  currentValue: number
  milestones?: MilestoneMarker[]
  monthlyContribution: number
  baseRate: number
}

// ── Formatters ─────────────────────────────────────────────────────────────────

function fmt(v: number): string {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`
  if (v >= 1_000)     return `$${(v / 1_000).toFixed(0)}K`
  return `$${v.toFixed(0)}`
}

function fmtShort(v: number): string {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`
  if (v >= 1_000)     return `$${(v / 1_000).toFixed(0)}K`
  return `$${v.toFixed(0)}`
}

// ── Tooltips ───────────────────────────────────────────────────────────────────

function ScenarioTooltip({ active, payload, label, inflated, baseRate }: {
  active?: boolean
  payload?: Array<{ name: string; value: number; color: string }>
  label?: string
  inflated?: boolean
  baseRate:number
}) {
  if (!active || !payload?.length) return null
  const order = ["aggressive", "base", "vtBenchmark", "conservative", "savings"]
  const sorted = [...payload].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))
  const nameMap: Record<string, string> = {
    aggressive:   "Best case (15%)",
    base:         `Base case (${(baseRate*100).toFixed(1)}%)`,
    vtBenchmark:  "Pure VWRA (9.5% p.a.)",
    conservative: "Conservative (5%)",
    savings:      "Cash savings (3%)",
  }
  return (
    <div className="chart-tooltip min-w-[200px]">
      <div className="flex items-center justify-between mb-2">
        <p className="font-bold text-foreground text-xs">{label}</p>
        {inflated && <span className="text-[11px] text-muted-foreground">Real (2.5% CPI)</span>}
      </div>
      {sorted.map((p) => (
        <div key={p.name} className="flex items-center justify-between gap-4 text-[11px] mb-0.5">
          <div className="flex items-center gap-1.5">
            <div className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: p.color }} />
            <span className="text-muted-foreground">{nameMap[p.name] ?? p.name}</span>
          </div>
          <span className="font-semibold text-foreground tabular-nums">{fmtShort(p.value)}</span>
        </div>
      ))}
    </div>
  )
}

function ConeTooltip({ active, payload, label, inflated }: {
  active?: boolean
  payload?: Array<{ name: string; value: number; color: string }>
  label?: string
  inflated?: boolean
}) {
  if (!active || !payload?.length) return null
  const p10Entry  = payload.find(p => p.name === "coneP10")
  const spreadEntry = payload.find(p => p.name === "coneSpreadVal")
  const baseEntry = payload.find(p => p.name === "base")
  const p10 = p10Entry?.value ?? 0
  const p90 = p10 + (spreadEntry?.value ?? 0)
  const base = baseEntry?.value ?? 0
  return (
    <div className="chart-tooltip min-w-[200px]">
      <div className="flex items-center justify-between mb-2">
        <p className="font-bold text-foreground text-xs">{label}</p>
        {inflated && <span className="text-[11px] text-muted-foreground">Real (2.5% CPI)</span>}
      </div>
      <div className="space-y-1 text-[11px]">
        <div className="flex justify-between gap-4">
          <div className="flex items-center gap-1.5">
            <div className="h-1.5 w-1.5 rounded-full bg-success/60" />
            <span className="text-muted-foreground">P90 (optimistic)</span>
          </div>
          <span className="font-semibold text-foreground tabular-nums">{fmtShort(p90)}</span>
        </div>
        <div className="flex justify-between gap-4">
          <div className="flex items-center gap-1.5">
            <div className="h-1.5 w-1.5 rounded-full bg-[var(--deck-accent)]" />
            <span className="text-muted-foreground">Base (expected)</span>
          </div>
          <span className="font-bold text-foreground tabular-nums">{fmtShort(base)}</span>
        </div>
        <div className="flex justify-between gap-4">
          <div className="flex items-center gap-1.5">
            <div className="h-1.5 w-1.5 rounded-full bg-warning/60" />
            <span className="text-muted-foreground">P10 (adverse)</span>
          </div>
          <span className="font-semibold text-foreground tabular-nums">{fmtShort(p10)}</span>
        </div>
        <p className="text-[11px] text-muted-foreground pt-1 border-t border-border mt-1">
          80% probability interval · 15% annual vol
        </p>
      </div>
    </div>
  )
}

function ContribTooltip({ active, payload, label, monthlyContribution }: {
  active?: boolean
  payload?: Array<{ name: string; value: number; color: string }>
  label?: string
  monthlyContribution?: number
}) {
  if (!active || !payload?.length) return null
  const order = ["contribHigh", "base", "contribLow"]
  const sorted = [...payload].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))
  const mc = monthlyContribution ?? 3000
  const nameMap: Record<string, string> = {
    contribHigh: `+20% ($${Math.round(mc * 1.2).toLocaleString()}/mo)`,
    base:        `Current ($${mc.toLocaleString()}/mo)`,
    contribLow:  `−20% ($${Math.round(mc * 0.8).toLocaleString()}/mo)`,
  }
  return (
    <div className="chart-tooltip min-w-[220px]">
      <p className="font-bold text-foreground text-xs mb-2">{label}</p>
      {sorted.map((p) => (
        <div key={p.name} className="flex items-center justify-between gap-4 text-[11px] mb-0.5">
          <div className="flex items-center gap-1.5">
            <div className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: p.color }} />
            <span className="text-muted-foreground">{nameMap[p.name] ?? p.name}</span>
          </div>
          <span className="font-semibold text-foreground tabular-nums">{fmtShort(p.value)}</span>
        </div>
      ))}
    </div>
  )
}

// ── Chart Renderers ────────────────────────────────────────────────────────────

function ScenarioChart({ data, currentValue, milestones, inflated, baseRate }: {
  data: ExtendedForecastPoint[]
  currentValue: number
  milestones: MilestoneMarker[]
  inflated: boolean
  baseRate:number
}) {
  const chartData = data.map(d => ({
    label: d.label,
    conservative: inflated ? d.realConservative : d.conservative,
    base:         inflated ? d.realBase         : d.base,
    aggressive:   inflated ? d.realAggressive   : d.aggressive,
    savings:      inflated ? d.realSavings       : d.savings,
    vtBenchmark:  inflated ? d.realVtBenchmark   : d.vtBenchmark,
  }))
  const maxVal = inflated
    ? data[data.length - 1].realAggressive
    : data[data.length - 1].aggressive

  return (
    <ResponsiveContainer width="100%" height={360}>
      <AreaChart data={chartData} margin={{ top: 12, right: 16, left: 10, bottom: 0 }}>
        <defs>
          <linearGradient id="sgAggressive" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor="#5fd9c0" stopOpacity={0.22} />
            <stop offset="95%" stopColor="#5fd9c0" stopOpacity={0.01} />
          </linearGradient>
          {/* Base case is the book's own expected path, so it wears the active
              portfolio's accent (lavender on Atlas, lagoon teal on SBR) via
              --deck-accent, not a hardcoded hex. The other series keep their
              scenario colours (mint aggressive, lavender conservative, grey
              savings, coral benchmark). stopColor/stroke accept the var() —
              verified live in Playwright on Atlas (computed stop-color and
              curve stroke both resolve to lavender rgb(168,151,255)); the
              panel never renders under SBR (SBR's forecast is its own table
              page), so the teal resolution is proven by the same var, not
              by a live SBR chart — see the PR. */}
          <linearGradient id="sgBase" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor="var(--deck-accent)" stopOpacity={0.30} />
            <stop offset="95%" stopColor="var(--deck-accent)" stopOpacity={0.01} />
          </linearGradient>
          <linearGradient id="sgConservative" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor="#a897ff" stopOpacity={0.22} />
            <stop offset="95%" stopColor="#a897ff" stopOpacity={0.01} />
          </linearGradient>
          <linearGradient id="sgSavings" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor="#8890a3" stopOpacity={0.12} />
            <stop offset="95%" stopColor="#8890a3" stopOpacity={0.01} />
          </linearGradient>
          <linearGradient id="sgVt" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor="#ff8f8f" stopOpacity={0.12} />
            <stop offset="95%" stopColor="#ff8f8f" stopOpacity={0.01} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" strokeOpacity={0.4} />
        <XAxis dataKey="label" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} interval={1} />
        <YAxis tickFormatter={fmtShort} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} width={56} />
        <Tooltip content={<ScenarioTooltip inflated={inflated} baseRate={baseRate} />} />
        <ReferenceLine y={inflated ? currentValue : currentValue} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" strokeOpacity={0.5} label={{ value: "Today", position: "insideTopLeft", fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
        <ReferenceLine x="2045" stroke="hsl(var(--primary))" strokeDasharray="4 4" strokeOpacity={0.5} label={{ value: "2045", position: "insideTopRight", fontSize: 10, fill: "hsl(var(--primary))" }} />
        {milestones.filter(m => m.value < maxVal).map(m => (
          <ReferenceLine key={m.label} y={m.value} stroke="#8890a3" strokeDasharray="3 4" strokeOpacity={0.5} label={{ value: m.label, position: "insideTopRight", fontSize: 9, fill: "#8890a3" }} />
        ))}
        <Area type="monotone" dataKey="savings"      name="savings"       stroke="#8890a3" strokeWidth={1.5} strokeDasharray="5 3" fill="url(#sgSavings)"      dot={false} activeDot={{ r: 3 }} animationDuration={1000} />
        <Area type="monotone" dataKey="conservative" name="conservative"  stroke="#a897ff" strokeWidth={2}   fill="url(#sgConservative)" dot={false} activeDot={{ r: 3 }} animationBegin={150} animationDuration={1000} />
        <Area type="monotone" dataKey="vtBenchmark"  name="vtBenchmark"   stroke="#ff8f8f" strokeWidth={1.5} strokeDasharray="6 3" fill="url(#sgVt)" dot={false} activeDot={{ r: 3 }} animationBegin={250} animationDuration={1000} />
        <Area type="monotone" dataKey="base"         name="base"          stroke="var(--deck-accent)" strokeWidth={2.5} fill="url(#sgBase)"          dot={false} activeDot={{ r: 4 }} animationBegin={300} animationDuration={1000} />
        <Area type="monotone" dataKey="aggressive"   name="aggressive"    stroke="#5fd9c0" strokeWidth={2}   fill="url(#sgAggressive)"   dot={false} activeDot={{ r: 3 }} animationBegin={450} animationDuration={1000} />
      </AreaChart>
    </ResponsiveContainer>
  )
}

function ConeChart({ data, currentValue, inflated, baseRate }: {
  data: ExtendedForecastPoint[]
  currentValue: number
  inflated: boolean
  baseRate:number
}) {
  const chartData = data.map(d => {
    const p10 = inflated ? d.realConeP10 : d.coneP10
    const p90 = inflated ? d.realConeP90 : d.coneP90
    return {
      label: d.label,
      coneP10: p10,
      coneSpreadVal: Math.max(0, p90 - p10),
      base: inflated ? d.realBase : d.base,
    }
  })

  return (
    <div>
      <ResponsiveContainer width="100%" height={360}>
        <AreaChart data={chartData} margin={{ top: 12, right: 16, left: 10, bottom: 0 }}>
          <defs>
            <linearGradient id="gradCone" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%"  stopColor="#a897ff" stopOpacity={0.20} />
              <stop offset="95%" stopColor="#a897ff" stopOpacity={0.04} />
            </linearGradient>
            <linearGradient id="gradConeFloor" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%"  stopColor="transparent" stopOpacity={0} />
              <stop offset="100%" stopColor="transparent" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" strokeOpacity={0.4} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} interval={1} />
          <YAxis tickFormatter={fmtShort} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} width={56} />
          <Tooltip content={<ConeTooltip inflated={inflated} />} />
          <ReferenceLine y={currentValue} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" strokeOpacity={0.5} label={{ value: "Today", position: "insideTopLeft", fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
          <ReferenceLine x="2045" stroke="hsl(var(--primary))" strokeDasharray="4 4" strokeOpacity={0.4} label={{ value: "2045", position: "insideTopRight", fontSize: 10, fill: "hsl(var(--primary))" }} />
          {/* Cone band: stack P10 (transparent floor) + spread (visible fill) */}
          <Area type="monotone" dataKey="coneP10"      name="coneP10"      stackId="cone" stroke="none" fill="url(#gradConeFloor)" dot={false} activeDot={false} legendType="none" animationDuration={900} />
          <Area type="monotone" dataKey="coneSpreadVal" name="coneSpreadVal" stackId="cone" stroke="none" fill="url(#gradCone)"      dot={false} activeDot={false} legendType="none" animationDuration={900} />
          {/* Base case line on top */}
          <Area type="monotone" dataKey="base" name="base" stroke="#a897ff" strokeWidth={2.5} fill="none" dot={false} activeDot={{ r: 4 }} animationBegin={300} animationDuration={900} />
        </AreaChart>
      </ResponsiveContainer>
      <div className="mt-3 flex flex-wrap gap-4 text-[11px] text-muted-foreground">
        <div className="flex items-center gap-2">
          <div className="h-3 w-8 rounded" style={{ background: "rgba(69,59,168,0.14)" }} />
          <span>P10–P90 range (80% probability)</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-0.5 w-6 rounded bg-[var(--deck-accent)]" />
          <span>Base case ({(baseRate*100).toFixed(1)}% p.a.)</span>
        </div>
        <div className="flex items-center gap-1.5 ml-auto">
          <span className="text-[11px]">Model: log-normal · σ = 15% annual vol</span>
        </div>
      </div>
    </div>
  )
}

function ContribChart({ data, currentValue, monthlyContribution, baseRate }: {
  data: ExtendedForecastPoint[]
  currentValue: number
  monthlyContribution: number
  baseRate:number
}) {
  const chartData = data.map(d => ({
    label: d.label,
    contribHigh: d.contribHigh,
    base:        d.base,
    contribLow:  d.contribLow,
  }))

  return (
    <div>
      <ResponsiveContainer width="100%" height={360}>
        <AreaChart data={chartData} margin={{ top: 12, right: 16, left: 10, bottom: 0 }}>
          <defs>
            <linearGradient id="gcHigh" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%"  stopColor="#5fd9c0" stopOpacity={0.22} />
              <stop offset="95%" stopColor="#5fd9c0" stopOpacity={0.01} />
            </linearGradient>
            <linearGradient id="gcBase" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%"  stopColor="#a897ff" stopOpacity={0.28} />
              <stop offset="95%" stopColor="#a897ff" stopOpacity={0.01} />
            </linearGradient>
            <linearGradient id="gcLow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%"  stopColor="#e0ac6c" stopOpacity={0.20} />
              <stop offset="95%" stopColor="#e0ac6c" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" strokeOpacity={0.4} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} interval={1} />
          <YAxis tickFormatter={fmtShort} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} width={56} />
          <Tooltip content={<ContribTooltip monthlyContribution={monthlyContribution} />} />
          <ReferenceLine y={currentValue} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" strokeOpacity={0.5} label={{ value: "Today", position: "insideTopLeft", fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
          <ReferenceLine x="2045" stroke="hsl(var(--primary))" strokeDasharray="4 4" strokeOpacity={0.4} label={{ value: "2045", position: "insideTopRight", fontSize: 10, fill: "hsl(var(--primary))" }} />
          <Area type="monotone" dataKey="contribLow"  name="contribLow"  stroke="#e0ac6c" strokeWidth={1.5} fill="url(#gcLow)"  dot={false} activeDot={{ r: 3 }} animationDuration={900} />
          <Area type="monotone" dataKey="base"        name="base"        stroke="#a897ff" strokeWidth={2.5} fill="url(#gcBase)" dot={false} activeDot={{ r: 4 }} animationBegin={150} animationDuration={900} />
          <Area type="monotone" dataKey="contribHigh" name="contribHigh" stroke="#5fd9c0" strokeWidth={1.5} fill="url(#gcHigh)" dot={false} activeDot={{ r: 3 }} animationBegin={300} animationDuration={900} />
        </AreaChart>
      </ResponsiveContainer>
      <div className="mt-3 flex flex-wrap gap-4 text-[11px] text-muted-foreground">
        <div className="flex items-center gap-2">
          <div className="h-0.5 w-6 rounded bg-success" />
          <span>+20% contributions (S${Math.round(monthlyContribution * 1.2).toLocaleString()}/mo)</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-0.5 w-6 rounded bg-[var(--deck-accent)]" />
          <span>Current (S${monthlyContribution.toLocaleString()}/mo)</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-0.5 w-6 rounded bg-warning" />
          <span>−20% (S${Math.round(monthlyContribution * 0.8).toLocaleString()}/mo)</span>
        </div>
        <div className="flex items-center gap-1.5 ml-auto text-[11px]">
          All at {(baseRate*100).toFixed(1)}% p.a. CAGR
        </div>
      </div>
    </div>
  )
}

// ── Main panel ─────────────────────────────────────────────────────────────────

const VIEWS = [
  { id: "scenarios",     label: "Scenarios",    icon: TrendingUp, desc: "Conservative / Base / Aggressive / Cash" },
  { id: "cone",          label: "Uncertainty",  icon: Activity,   desc: "P10–P90 probability range at base CAGR" },
  { id: "contributions", label: "Contributions", icon: DollarSign, desc: "Impact of ±20% monthly contributions" },
] as const

type ViewId = typeof VIEWS[number]["id"]

export function ForecastChartPanel({ data, currentValue, milestones = [], monthlyContribution, baseRate }: Props) {
  const [view, setView] = useState<ViewId>("scenarios")
  const [inflated, setInflated] = useState(false)
  const showInflationToggle = view !== "contributions"

  return (
    <div>
      {/* Controls */}
      <div className="flex flex-wrap flex-col sm:flex-row sm:items-center gap-3 mb-6">
        {/* View tabs */}
        <div className="flex flex-wrap rounded-lg border border-border bg-muted/40 p-0.5 gap-0.5">
          {VIEWS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setView(id)}
              className={`flex flex-1 justify-center min-h-11 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all ${
                view === id
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* Inflation toggle */}
        {showInflationToggle && (
          <button
            onClick={() => setInflated(v => !v)}
            className={`ml-auto flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
              inflated
                ? "border-[var(--deck-accent)]/50 bg-[var(--deck-accent)]/10 text-[var(--deck-accent)]"
                : "border-border bg-muted/40 text-muted-foreground hover:text-foreground"
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${inflated ? "bg-[var(--deck-accent)]" : "bg-muted-foreground"}`} />
            {inflated ? "Real values (−2.5% CPI)" : "Nominal values"}
          </button>
        )}
      </div>

      {/* View description */}
      <p className="text-[11px] text-muted-foreground mb-3">
        {VIEWS.find(v => v.id === view)?.desc}
        {inflated && showInflationToggle && " · inflation-adjusted"}
      </p>

      {/* Chart */}
      <div className="chart-enter">
        {view === "scenarios" && (
          <ScenarioChart data={data} currentValue={currentValue} milestones={milestones} inflated={inflated} baseRate={baseRate} />
        )}
        {view === "cone" && (
          <ConeChart data={data} currentValue={currentValue} inflated={inflated} baseRate={baseRate} />
        )}
        {view === "contributions" && (
          <ContribChart data={data} currentValue={currentValue} monthlyContribution={monthlyContribution} baseRate={baseRate} />
        )}
      </div>

      {/* Disclaimer */}
      {view === "cone" && (
        <div className="mt-4 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-[11px] text-muted-foreground leading-relaxed">
          <strong className="text-foreground">Reading the cone:</strong> The shaded region represents the 80% probability interval —
          in 8 out of 10 market histories, the outcome would fall within this range.
          In 1 out of 10, it would be worse than the P10 floor. Tail risks (deep recessions, lost decades) are not fully captured.
          The cone widens with time because annual return variance compounds. Consistent contributions narrow the dispersion relative to a pure lump-sum investment.
        </div>
      )}
      {view === "contributions" && (
        <div className="mt-4 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-[11px] text-muted-foreground leading-relaxed">
          <strong className="text-foreground">Contribution leverage:</strong> Over a 19-year horizon,
          increasing monthly contributions by 20% typically produces a larger terminal wealth improvement than a 1–2% increase in annual returns.
          This is because contributions are within your direct control — returns are not.
        </div>
      )}
    </div>
  )
}
