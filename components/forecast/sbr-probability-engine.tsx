'use client'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { SBR_SPEC } from '@/lib/portfolio-spec'
import { economicSleeveTicker } from '@/lib/instrument-identity'
import {
  runMC, drawFanCanvas, formatFanValue, heatCell, assetConfigFromAllocation,
  computeRiskBreakdown, sharpeRatio, sortinoRatio, type MCResult,
} from '@/lib/gbm-engine'

const CYAN = '#0F6A8A'

// ── Component ─────────────────────────────────────────────────────────────────
const MS = [500_000, 1_000_000, 1_500_000]
const MSL = ['S$500K', 'S$1M', 'S$1.5M']
const MSY = [5, 10, 15]
const DD_LBLS = ['Minor (>20%)', 'Correction (>30%)', 'Severe (>40%)', 'Crisis (>50%)']
const DD_CLRS = ['text-warning', 'text-warning', 'text-danger', 'text-danger']
const DD_GOV = [
  'Watch: Monitor monthly, continue contributions',
  'Pause: Review next move, may reduce contributions',
  'Review: Governance reassessment required',
  'Resume: Formal pause lifted when recovered',
]

function heatCellSbr(p: number) {
  return heatCell(p, '6,182,212')
}

export function SbrProbabilityEngine({
  startValue,
  monthlyDca,
  annualBonus,
  contributionGrowthRate,
  currentAllocation,
  riskFreeRate,
}: {
  startValue: number
  monthlyDca: number
  annualBonus: number
  contributionGrowthRate: number
  /** Ticker -> % of NAV (0-100) from actual current holdings, not target weights. */
  currentAllocation: Record<string, number>
  /** Settings' risk-free-rate assumption — feeds Sharpe/Sortino below. */
  riskFreeRate: number
}) {
  const assets = useMemo(
    () => assetConfigFromAllocation(SBR_SPEC.funds, currentAllocation, t => economicSleeveTicker(t, "silicon-brick-road")),
    [currentAllocation],
  )
  // Pure covariance-matrix math, not a simulation output — cheap enough to recompute whenever
  // the actual allocation changes, same cadence as `assets` itself.
  const risk = useMemo(() => computeRiskBreakdown(assets), [assets])
  const [dca, setDca] = useState(monthlyDca)
  const [bonus, setBonus] = useState(annualBonus)
  const [sv, setSv] = useState(Math.max(0, Math.round(startValue)))
  const [scenario, setScenario] = useState(1)
  const [nPaths, setNPaths] = useState(2000)
  const [horizon, setHorizon] = useState(15)
  const [result, setResult] = useState<MCResult | null>(null)
  const [isRunning, setIsRunning] = useState(false)
  const [hasRun, setHasRun] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const runSim = useCallback((
    _dca: number, _bonus: number, _sv: number, _si: number, _np: number, _horizon: number
  ) => {
    setIsRunning(true)
    setTimeout(() => {
      try {
        const r = runMC(assets, _np, _si, _sv, _horizon, _dca, _bonus, contributionGrowthRate, MS, MSY, riskFreeRate)
        setResult(r)
        setHasRun(true)
      } finally {
        setIsRunning(false)
      }
    }, 20)
  }, [assets, contributionGrowthRate, riskFreeRate])

  const scheduleRun = useCallback((
    _dca: number, _bonus: number, _sv: number, _si: number, _np: number, _horizon: number
  ) => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => runSim(_dca, _bonus, _sv, _si, _np, _horizon), 350)
  }, [runSim])

  useEffect(() => {
    scheduleRun(dca, bonus, sv, scenario, nPaths, horizon)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [dca, bonus, sv, scenario, nPaths, horizon, scheduleRun])

  const chartOpts = useMemo(() => ({
    accentColor: CYAN,
    currencySymbol: 'S$',
    milestones: [
      { value: 500_000, label: 'S$500K', color: '#2E8FA8' },
      { value: 1_000_000, label: 'S$1M', color: '#0F6A8A' },
      { value: 1_500_000, label: 'S$1.5M', color: '#0F6A8A' },
    ],
    xGridStepYears: 5,
    // Flexible horizon — no fixed target year, so mark whichever waypoints fall within range
    // instead of a single terminal year the way Atlas does with 2045.
    markerYears: [5, 10, 15].filter(y => y <= horizon),
  }), [horizon])

  useEffect(() => {
    if (result && canvasRef.current) {
      drawFanCanvas(canvasRef.current, result.fan, horizon, chartOpts)
    }
  }, [result, horizon, chartOpts])

  useEffect(() => {
    const obs = new ResizeObserver(() => {
      if (result && canvasRef.current) drawFanCanvas(canvasRef.current, result.fan, horizon, chartOpts)
    })
    if (canvasRef.current) obs.observe(canvasRef.current)
    return () => obs.disconnect()
  }, [result, horizon, chartOpts])

  const SCENARIOS = [
    { label: 'Conservative', color: 'text-warning' },
    { label: 'Base Case', color: 'text-[var(--deck-accent)]' },
    { label: 'Aggressive', color: 'text-success' },
  ]

  const sharpe = result ? sharpeRatio(result.cagrStats, riskFreeRate) : null
  const sortino = result ? sortinoRatio(result.cagrStats, riskFreeRate) : null

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-4 flex-wrap">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">GBM Probability Engine</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Monte Carlo simulation · {nPaths.toLocaleString()} paths · {horizon}-year horizon · SBR watch/pause/resume
          </p>
        </div>
        {isRunning && (
          <span className="text-[11px] text-[var(--deck-accent)] font-medium">Running…</span>
        )}
      </div>

      {/* Controls */}
      <div className="px-5 py-4 border-b border-border grid gap-4 sm:grid-cols-2 lg:grid-cols-5 bg-muted/20">
        <div>
          <label htmlFor="starting-value-sgd" className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground block mb-1.5">
            Starting value (SGD)
          </label>
          <div className="flex items-center gap-2">
            <input
              type="range" min={0} max={500000} step={5000} value={sv}
              onChange={e => setSv(+e.target.value)}
              className="flex-1 h-1 accent-[var(--deck-accent)]"
             id="starting-value-sgd"/>
            <span className="text-sm font-bold tabular-nums w-20 text-right">
              S${(sv / 1000).toFixed(0)}K
            </span>
          </div>
        </div>

        <div>
          <span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground block mb-1.5">
            Horizon
          </span>
          <div className="flex gap-1 flex-wrap">
            {[5, 10, 15].map(y => (
              <button
                key={y}
                onClick={() => setHorizon(y)}
                className={`text-[11px] font-bold px-2 py-1 rounded border transition-colors ${
                  horizon === y
                    ? 'bg-[var(--deck-accent)]/20 text-[var(--deck-accent)] border-[var(--deck-accent)]/50'
                    : 'bg-transparent border-border text-muted-foreground hover:border-[var(--deck-accent)]/30'
                }`}
              >
                {y}y
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground block mb-1.5">
            Monthly (SGD)
          </span>
          <div className="flex gap-1 flex-wrap">
            {[1000, 2000, 3000].map(v => (
              <button
                key={v}
                onClick={() => setDca(v)}
                className={`text-[11px] font-bold px-1.5 py-0.5 rounded border text-xs transition-colors ${
                  dca === v
                    ? 'bg-[var(--deck-accent)]/20 text-[var(--deck-accent)] border-[var(--deck-accent)]/50'
                    : 'bg-transparent border-border text-muted-foreground hover:border-[var(--deck-accent)]/30'
                }`}
              >
                {(v / 1000).toFixed(0)}K
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="annual-bonus" className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground block mb-1.5">
            Annual Bonus
          </label>
          <select
            value={scenario}
            onChange={e => setScenario(+e.target.value)}
            className="w-full rounded border border-border bg-background text-sm px-2 py-1"
           id="annual-bonus">
            {SCENARIOS.map((s, i) => (
              <option key={i} value={i}>{s.label}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="simulation-paths" className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground block">
            Simulation Paths
          </label>
          <select
            value={nPaths}
            onChange={e => setNPaths(+e.target.value)}
            className="w-full rounded border border-border bg-background text-sm px-2 py-1"
           id="simulation-paths">
            <option value={1000}>1,000 paths</option>
            <option value={2000}>2,000 paths</option>
            <option value={5000}>5,000 paths</option>
          </select>
        </div>
      </div>

      {/* Fan chart */}
      <div className="px-5 py-4 border-b border-border">
        <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground mb-3">
          Growth Scenarios · {horizon}-Year Percentile Fan
        </p>
        {!hasRun ? (
          <div className="h-64 flex items-center justify-center text-muted-foreground text-sm">
            {isRunning ? 'Running simulation…' : 'Awaiting first run…'}
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            className="w-full"
            style={{ height: 280 }}
          />
        )}
        {result && (
          <div className="mt-3 flex flex-wrap gap-4 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-4 h-1.5 rounded" style={{ background: '#0F6A8A', opacity: 0.15 }} />
              P10–P90 range
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-4 h-1.5 rounded" style={{ background: '#0F6A8A', opacity: 0.35 }} />
              P25–P75 range
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-4 h-2" style={{ background: '#0F6A8A', borderRadius: 2 }} />
              P50 median
            </span>
          </div>
        )}
      </div>

      {/* Stats strip */}
      {result && (
        <div className="grid grid-cols-3 sm:grid-cols-6 divide-x divide-border border-b border-border">
          {(['P10', 'P25', 'P50 Median', 'P75', 'P90', 'P50 4% Rule'] as const).map((lbl, i) => {
            const v = result.fan[horizon]
            const vals = [v[1], v[2], v[3], v[4], v[5], v[3] * 0.04 / 12]
            const colors = ['text-muted-foreground', 'text-warning', 'text-[var(--deck-accent)]', 'text-success', 'text-success', 'text-[var(--deck-accent)]']
            return (
              <div key={lbl} className="px-3 py-2.5">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{lbl}</p>
                <p className={`text-sm font-black tabular-nums mt-0.5 ${colors[i]}`}>{formatFanValue(vals[i], 'S$')}</p>
              </div>
            )
          })}
        </div>
      )}

      {/* Risk-adjusted metrics — Sharpe/Sortino from this simulation's own realised-CAGR
          distribution (not a closed-form point estimate), plus the covariance-matrix risk
          breakdown (diversification ratio, effective independent bets, risk contribution by
          holding) computed straight from the asset weights — no simulation needed for those. */}
      {result && (
        <div className="border-b border-border">
          <div className="p-5 pb-3">
            <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground mb-1">
              Risk-Adjusted Metrics
            </p>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Sharpe/Sortino read off this simulation&apos;s {nPaths.toLocaleString()} realised-CAGR paths, not a single formula — they capture the correlated compounding this specific mix produces, including your monthly contributions.
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-x divide-border border-t border-border">
            {[
              { label: 'Sharpe', value: sharpe === null ? '—' : sharpe.toFixed(2), color: 'text-[var(--deck-accent)]' },
              { label: 'Sortino', value: sortino === null ? '—' : sortino.toFixed(2), color: 'text-[var(--deck-accent)]' },
              { label: 'Diversification', value: `${risk.diversificationRatio.toFixed(2)}×`, color: 'text-success' },
              { label: 'Independent Bets', value: risk.effectiveBets.toFixed(1), color: 'text-success' },
              { label: 'Drawdown VaR 95', value: `${(result.drawdownRisk.var95 * 100).toFixed(0)}%`, color: 'text-warning' },
              { label: 'Drawdown CVaR 95', value: `${(result.drawdownRisk.cvar95 * 100).toFixed(0)}%`, color: 'text-danger' },
            ].map(({ label, value, color }) => (
              <div key={label} className="px-3 py-2.5">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
                <p className={`text-sm font-black tabular-nums mt-0.5 ${color}`}>{value}</p>
              </div>
            ))}
          </div>
          <div className="px-5 py-4">
            <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
              Risk Contribution by Fund
            </p>
            <p className="text-[11px] text-muted-foreground mb-3 leading-relaxed">
              Share of the book vs. share of its actual RISK — a small, volatile position can carry far more of the second than the first.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left pb-1.5 text-[11px] uppercase tracking-wide text-muted-foreground font-medium">Fund</th>
                    <th className="text-right pb-1.5 text-[11px] uppercase tracking-wide text-muted-foreground font-medium">Weight</th>
                    <th className="text-right pb-1.5 text-[11px] uppercase tracking-wide text-muted-foreground font-medium">Risk Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {[...risk.contributions].sort((a, b) => b.pctOfVariance - a.pctOfVariance).map(c => (
                    <tr key={c.ticker}>
                      <td className="py-1.5 font-bold text-foreground">{c.ticker}</td>
                      <td className="py-1.5 text-right tabular-nums text-muted-foreground">{c.weight.toFixed(1)}%</td>
                      <td className={`py-1.5 text-right tabular-nums font-semibold ${c.pctOfVariance > c.weight * 1.2 ? 'text-warning' : 'text-foreground'}`}>
                        {c.pctOfVariance.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Two columns: drawdown + milestone */}
      {result && (
        <div className="grid md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-border border-b border-border">
          {/* Drawdown table */}
          <div className="p-5 min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
              Drawdown Risk · Watch/Pause/Resume Tiers
            </p>
            <p className="text-[11px] text-muted-foreground mb-3 leading-relaxed">
              P(drawdown exceeds threshold at any point over {horizon} years). SBR governance response per constitution.
            </p>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left pb-1.5 text-[11px] uppercase tracking-wide text-muted-foreground font-medium">Tier</th>
                  <th className="text-right pb-1.5 text-[11px] uppercase tracking-wide text-muted-foreground font-medium">Prob %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {result.ddP.map((p, i) => (
                  <tr key={i}>
                    <td className={`py-2 font-semibold ${DD_CLRS[i]}`}>
                      {DD_LBLS[i]}
                      <span className="block font-normal text-[11px] text-muted-foreground normal-case mt-0.5">{DD_GOV[i]}</span>
                    </td>
                    <td className="py-2 text-right align-top">
                      <div className="flex items-center justify-end gap-2">
                        <div className="w-12 h-1 bg-border rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.round(p * 100)}%`,
                              background: i < 2 ? '#8A6100' : '#B3261E',
                            }}
                          />
                        </div>
                        <span className={`font-bold tabular-nums ${DD_CLRS[i]}`}>{(p * 100).toFixed(1)}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Milestone heatmap */}
          <div className="p-5 min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
              Milestone Probability · First-Passage
            </p>
            <p className="text-[11px] text-muted-foreground mb-3 leading-relaxed">
              P(portfolio ever reaches target by year Y). Flexible horizons: 5/10/15 years.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left pb-1.5 text-[11px] uppercase tracking-wide text-muted-foreground font-medium">Target</th>
                    {MSY.map(y => (
                      <th key={y} className="text-center pb-1.5 text-[11px] uppercase tracking-wide text-muted-foreground font-medium">
                        Yr {y}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {result.msP.map((row, mi) => (
                    <tr key={mi}>
                      <td className="py-1.5 pr-2 font-bold text-foreground">{MSL[mi]}</td>
                      {row.map((p, yi) => {
                        const { bg, cl } = heatCellSbr(p)
                        return (
                          <td
                            key={yi}
                            className={`text-center py-1.5 px-1 rounded font-mono font-semibold text-[11px] ${cl}`}
                            style={{ background: bg }}
                          >
                            {p < 0.005 ? '—' : `${(p * 100).toFixed(0)}%`}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Methodology footnote */}
      <div className="px-5 py-3 bg-muted/20">
        <p className="text-[11px] text-muted-foreground leading-relaxed">
          <strong>Methodology:</strong> GBM with Itô-corrected drift, monthly steps, Cholesky correlation. Asset weights
          are blended from your actual current holdings, not target allocation; expected returns per asset come from the
          SBR constitution&apos;s fund registry. Volatility and correlation are separate planning assumptions, not
          constitution requirements.
          {scenario === 0 && ' Conservative μ: blended ~3.2% p.a. at target weights.'}
          {scenario === 1 && ' Base μ: blended ~8.4% p.a. at target weights.'}
          {scenario === 2 && ' Aggressive μ: blended ~12.7% p.a. at target weights.'}
          {' '}Flexible 5/10/15-year horizons per SBR constitution. Not a prediction or guarantee.
        </p>
      </div>
    </div>
  )
}
