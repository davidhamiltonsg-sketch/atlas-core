'use client'

import Link from 'next/link'
import { AlertTriangle, CheckCircle2, Circle, ChevronRight, TrendingDown, TrendingUp } from 'lucide-react'

interface ComplianceIndicator {
  label: string
  status: 'compliant' | 'caution' | 'critical'
  value: string
  detail: string
  action?: string
}

interface GovernanceRule {
  category: string
  rule: string
  status: 'pass' | 'warning' | 'fail'
  description: string
  nextAction?: string
}

interface GovernanceComplianceDashboardProps {
  portfolio: 'atlas-core' | 'silicon-brick-road'
  indicators: ComplianceIndicator[]
  rules: GovernanceRule[]
  allocationChart?: React.ReactNode
  riskMetrics?: {
    maxDrawdown: number
    volatility: number
    concentration: number
    // The winning line's OWN caps (e.g. technology 45/50, not semiconductor's unrelated
    // 25/30) — concentration is a max across several differently-capped lines, so a single
    // hardcoded threshold here would misjudge whichever line didn't happen to match it.
    concentrationWatch: number
    concentrationHard: number
  }
  nextActions: Array<{
    priority: 'critical' | 'high' | 'medium' | 'low'
    action: string
    trigger: string
    deadline?: string
    link?: string
  }>
}

const statusColors = {
  atlas: {
    compliant: 'border-success/30 bg-success/5',
    caution: 'border-warning/30 bg-warning/5',
    critical: 'border-danger/30 bg-danger/5',
  },
  sbr: {
    compliant: 'border-[var(--deck-accent)]/30 bg-[var(--deck-accent)]/5',
    caution: 'border-warning/30 bg-warning/5',
    critical: 'border-warning/30 bg-warning/5',
  },
}

const statusIcons = {
  compliant: CheckCircle2,
  caution: AlertTriangle,
  critical: AlertTriangle,
}

// Text tone is portfolio-aware for the same reason the panel is: this map was shared, so an
// SBR panel rendered cyan/yellow/orange borders around green/amber/red text — the same
// severity stated in two different hues inside one card. SBR keeps its own palette
// deliberately (portfolio isolation outranks palette tidiness); it just has to be internally
// consistent with the panel it sits in.
const statusTextColors = {
  atlas: {
    compliant: 'text-success',
    caution: 'text-warning',
    critical: 'text-danger',
  },
  sbr: {
    compliant: 'text-[var(--deck-accent)]',
    caution: 'text-warning',
    critical: 'text-warning',
  },
}

/** Neutral inside the band, warning at the watch line, danger past the hard limit. A number
 *  that is fine must not be painted as an alarm. */
function metricTone(valuePct: number, watch: number, hard: number): string {
  if (valuePct >= hard) return "text-danger"
  if (valuePct >= watch) return "text-warning"
  return "text-foreground"
}

export function GovernanceComplianceDashboard({
  portfolio,
  indicators,
  rules,
  riskMetrics,
  nextActions,
}: GovernanceComplianceDashboardProps) {
  const paletteKey = portfolio === 'atlas-core' ? 'atlas' as const : 'sbr' as const
  const palette = statusColors[paletteKey]
  const portfolioName = portfolio === 'atlas-core' ? 'Atlas Core' : 'Silicon Brick Road'

  const criticalCount = nextActions.filter(a => a.priority === 'critical').length
  const overallStatus = criticalCount > 0 ? 'critical' :
    indicators.some(i => i.status === 'critical') ? 'critical' :
    indicators.some(i => i.status === 'caution') ? 'caution' : 'compliant'

  return (
    <div className="space-y-6">
      {/* Status Overview */}
      <div className={`rounded-xl border p-6 ${palette[overallStatus]}`}>
        {/* Stacked on phones, row on desktop: at 390px a side-by-side row
            squeezes the title into a ~175px column ("Atlas / Core /
            Governance / Status" on four lines) and the status word into the
            other half. Stacked, the title and body take the full width and
            the status word sits on its own line below them. */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h2 className="type-h3 mb-1">{portfolioName} Governance Status</h2>
            <p className="type-small text-muted-foreground mb-4">
              Portfolio compliance with constitutional rules and governance tiers
            </p>
          </div>
          <div className="shrink-0 sm:text-right">
            <div className={`type-h2 capitalize ${statusTextColors[paletteKey][overallStatus]}`}>
              {overallStatus === 'compliant' ? '✓ Compliant' :
               overallStatus === 'caution' ? '⚠ Review' : '🚨 Action'}
            </div>
            <p className="type-caption text-muted-foreground mt-1">
              {overallStatus === 'compliant' ? 'All rules satisfied' :
               overallStatus === 'caution' ? 'Some rules approaching limits' : 'Governance action required'}
            </p>
          </div>
        </div>
      </div>

      {/* Compliance Indicators Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {indicators.map((indicator) => {
          const Icon = statusIcons[indicator.status]
          return (
            <div
              key={indicator.label}
              className={`rounded-lg border p-4 ${palette[indicator.status]}`}
            >
              <div className="flex items-start justify-between mb-2">
                <h3 className="type-sub">{indicator.label}</h3>
                <Icon className={`h-4 w-4 ${statusTextColors[paletteKey][indicator.status]}`} />
              </div>
              <p className="type-h2 tabular-nums mb-1">{indicator.value}</p>
              <p className="type-caption text-muted-foreground mb-2">{indicator.detail}</p>
              {indicator.action && (
                <p className="type-caption font-medium text-foreground">{indicator.action}</p>
              )}
            </div>
          )
        })}
      </div>

      {/* Risk Metrics */}
      {riskMetrics && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h3 className="type-h3 mb-4">Risk Metrics</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* Colour by VALUE, not by metric. These were hardcoded red/amber/orange, so a
                perfectly healthy figure still rendered as an alarm — on a page whose whole
                job is telling the owner whether anything needs attention. Captions were also
                factually wrong: the drawdown is measured over the snapshot history, not a
                20-year period, and concentration is the largest single company or sector,
                not the top 3 holdings. */}
            <div>
              <p className="type-caption text-muted-foreground mb-1">Maximum Drawdown</p>
              <p className={`type-h2 tabular-nums ${metricTone(riskMetrics.maxDrawdown * 100, 20, 30)}`}>
                {(riskMetrics.maxDrawdown * 100).toFixed(1)}%
              </p>
              <p className="type-caption text-muted-foreground mt-1">Worst peak-to-trough in snapshot history</p>
            </div>
            <div>
              <p className="type-caption text-muted-foreground mb-1">Annualized Volatility</p>
              <p className={`type-h2 tabular-nums ${metricTone(riskMetrics.volatility * 100, 20, 25)}`}>
                {(riskMetrics.volatility * 100).toFixed(1)}%
              </p>
              <p className="type-caption text-muted-foreground mt-1">From snapshot history</p>
            </div>
            <div>
              <p className="type-caption text-muted-foreground mb-1">Concentration Risk</p>
              <p className={`type-h2 tabular-nums ${metricTone(riskMetrics.concentration * 100, riskMetrics.concentrationWatch, riskMetrics.concentrationHard)}`}>
                {(riskMetrics.concentration * 100).toFixed(1)}%
              </p>
              <p className="type-caption text-muted-foreground mt-1">Largest single company or sector</p>
            </div>
          </div>
        </div>
      )}

      {/* Governance Rules */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="px-5 py-4 border-b border-border">
          <h3 className="type-h3">Governance Rules</h3>
          <p className="type-caption text-muted-foreground mt-1">Constitutional compliance check</p>
        </div>
        <div className="divide-y divide-border">
          {rules.map((rule) => (
            <div key={`${rule.category}-${rule.rule}`} className="px-5 py-4">
              <div className="flex items-start justify-between mb-2">
                <div>
                  <p className="type-label text-muted-foreground">
                    {rule.category}
                  </p>
                  <p className="type-sub mt-1">{rule.rule}</p>
                </div>
                <div className={`type-caption font-bold px-2 py-1 rounded-full ${
                  rule.status === 'pass' ? 'bg-success/10 text-success' :
                  rule.status === 'warning' ? 'bg-warning/10 text-warning' :
                  'bg-danger/10 text-danger'
                }`}>
                  {rule.status === 'pass' ? '✓ PASS' :
                   rule.status === 'warning' ? '⚠ WARNING' : '✗ FAIL'}
                </div>
              </div>
              <p className="type-caption text-muted-foreground mb-2">{rule.description}</p>
              {rule.nextAction && (
                <p className="type-caption font-medium text-foreground bg-muted/30 rounded px-2 py-1">
                  → {rule.nextAction}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Next Actions */}
      {nextActions.length > 0 && (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border">
            <h3 className="type-h3">Action Items</h3>
            <p className="type-caption text-muted-foreground mt-1">Governance-required or recommended actions</p>
          </div>
          <div className="divide-y divide-border">
            {nextActions.map((action, idx) => {
              const rowClass = `px-5 py-4 flex items-start justify-between gap-2 ${
                action.priority === 'critical' ? 'bg-danger/5 border-l-2 border-danger' :
                action.priority === 'high' ? 'bg-warning/5 border-l-2 border-warning' :
                action.priority === 'medium' ? 'bg-warning/5 border-l-2 border-warning' :
                'bg-[var(--deck-accent)]/5 border-l-2 border-[var(--deck-accent)]'
              }`
              const body = (
                <>
                  <div className="flex items-start gap-3">
                    <Circle className={`h-2 w-2 mt-2 shrink-0 ${
                      action.priority === 'critical' ? 'fill-danger text-danger' :
                      action.priority === 'high' ? 'fill-warning text-warning' :
                      action.priority === 'medium' ? 'fill-warning text-warning' :
                      'fill-[var(--deck-accent)] text-[var(--deck-accent)]'
                    }`} />
                    <div>
                      <p className="type-sub">{action.action}</p>
                      <p className="type-caption text-muted-foreground mt-1">{action.trigger}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 ml-2">
                    {action.deadline && (
                      <span className="type-caption font-medium text-muted-foreground whitespace-nowrap">
                        {action.deadline}
                      </span>
                    )}
                    {action.link && <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                  </div>
                </>
              )
              return action.link ? (
                <Link key={idx} href={action.link} className={`${rowClass} hover:bg-accent/50 transition-colors`}>
                  {body}
                </Link>
              ) : (
                <div key={idx} className={rowClass}>
                  {body}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
