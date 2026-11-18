import Link from "next/link"
import { redirect } from "next/navigation"
import { ArrowDown, Download, ShieldCheck } from "lucide-react"
import { Shell } from "@/components/shell"
import { db } from "@/lib/db"
import { ensureRuntimeSchema } from "@/lib/db-schema-guard"
import { getSession } from "@/lib/session"
import { getConstitution } from "@/lib/constitutions"
import { activePortfolioContext } from "@/lib/active-portfolio"
import { governanceRules } from "@/lib/governance-rules"
import { DRAWDOWN_TIERS, drawdownTier } from "@/lib/drawdown-protocol"
import { thesisHealthChecklists } from "@/lib/thesis-health"
import { economicSleeveTicker, type SleeveScope } from "@/lib/instrument-identity"
import { ThresholdGauge, type ThresholdGaugeRow } from "@/components/governance/threshold-gauge"
import { GovernanceComplianceDashboard } from "@/components/dashboard/governance-compliance-dashboard"
import { blendedGrowthRates, planFlowsToSgd, projectPortfolio, yearsToHorizon } from "@/lib/forecast"
import { vestExtraContributionsForUser } from "@/lib/external-awards"
import { formatCurrency } from "@/lib/utils"
import { buildPortfolioTimeline, annualisedVolatility, maxDrawdown, currentDrawdown } from "@/lib/portfolio-metrics"
import { isActuallyUsSited } from "@/lib/approved-alternatives"
import { getCachedUsdSgdRate } from "@/lib/fx-cache"
import { SBR_SPEC, GOVERNANCE_PERIODS } from "@/lib/portfolio-spec"
import { applyEconomicSleeves } from "@/lib/next-best-move"
import { computeLookThrough } from "@/lib/look-through"
import { refreshedLookThroughData } from "@/lib/look-through-data"
import { evaluateGovernance, type Align } from "@/lib/governance-status"
import { withDynamicBitcoinCap } from "@/lib/governance-engine"
import { computeSbrLookThrough, SBR_SINGLE_COMPANY_WATCH, SBR_SINGLE_COMPANY_LIMIT, SBR_COUNTRY_WATCH, SBR_COUNTRY_LIMIT } from "@/lib/sbr-look-through"
import { evaluateSbrGovernance } from "@/lib/sbr-governance"
import type { SbrPosition } from "@/lib/sbr-engine"
import { recordConstitutionVersionIfNew, detectUnversionedDrift, getConstitutionVersionHistory } from "@/lib/constitution-version"
import { divergenceState, DIVERGENCES } from "@/lib/ratified/divergence"
import { getCashBalanceSgd } from "@/lib/holdings-sync"
import { totalNav } from "@/lib/portfolio-value"

const CONE_DRAWDOWN_DEFAULT = 0.20
const alignToIndicator: Record<Align, "compliant" | "caution" | "critical"> = { ok: "compliant", watch: "caution", breach: "critical" }

/** The single worst of several differently-capped concentration lines — "worst" meaning
 *  furthest past its OWN hard cap, then furthest past its own soft cap, never a bare percentage
 *  compared against a cap that belongs to a different line. See callers for why this matters:
 *  a 47% technology reading (cap 45/50) is only a watch, not the hard breach it looks like
 *  against semiconductor's unrelated 30% hard cap. */
function worstConcentrationLine(lines: Array<{ pct: number; soft: number; hard: number }>): { pct: number; soft: number; hard: number } {
  const fallback = { pct: 0, soft: 25, hard: 30 }
  if (lines.length === 0) return fallback
  return lines.reduce((worst, line) => {
    const worstOverHard = worst.pct - worst.hard, lineOverHard = line.pct - line.hard
    if (lineOverHard !== worstOverHard) return lineOverHard > worstOverHard ? line : worst
    const worstOverSoft = worst.pct - worst.soft, lineOverSoft = line.pct - line.soft
    return lineOverSoft > worstOverSoft ? line : worst
  }, lines[0])
}

// Compliance dashboard is always fresh — real-time governance status
export const dynamic = "force-dynamic"

const CONE_VOL_DEFAULT = 0.15

export default async function CompliancePage() {
  const session = await getSession()
  if (!session) redirect("/login?portfolio=atlas-core")
  const active = await activePortfolioContext(session)
  const c = getConstitution(active.constitutionId)
  const sbr = c.id === "silicon-brick-road"
  const rules = governanceRules(c.id)
  const categories = [...new Set(rules.map(r => r.category))]

  // Article VI requires "a version increment" for any material change — record this version
  // as a durable, queryable fact the first time this page runs with it, and surface the one
  // integrity failure the record exists to catch: the same version number now governing
  // different content than what was first recorded (a rule changed without the increment).
  // Best-effort: this is an integrity nice-to-have layered on top of the page, not something
  // the whole compliance dashboard should hard-crash over (e.g. ConstitutionVersion migration
  // not yet applied in this environment) — degrade to "no drift detected, no history" instead.
  let versionDrift: Awaited<ReturnType<typeof detectUnversionedDrift>> = null
  let versionHistory: Awaited<ReturnType<typeof getConstitutionVersionHistory>> = []
  try {
    await recordConstitutionVersionIfNew(c.id)
    ;[versionDrift, versionHistory] = await Promise.all([
      detectUnversionedDrift(c.id),
      getConstitutionVersionHistory(c.id),
    ])
  } catch (e) {
    console.error("[compliance] constitution version tracking unavailable:", e)
  }

  // Sleeve names are constitution-specific from v1.2 (Atlas keys bitcoin on IBIT, SBR on BTC),
  // so this page resolves in whichever book it is rendering.
  const scope: SleeveScope = sbr ? "silicon-brick-road" : "atlas-core"
  // Live weights for the threshold gauge
  const [holdings, brokerCashSgd] = await Promise.all([
    db.holding.findMany({
      where: { userId: active.owner.id },
      include: { snapshots: { orderBy: { date: "desc" }, take: 1 } }
    }),
    getCashBalanceSgd(active.owner.id, scope),
  ])
  // Settled brokerage cash (SGD, from IBKR Flex) is part of NAV — see getCashBalanceSgd.
  const totalValue = totalNav(holdings.reduce((s, h) => s + (h.snapshots[0]?.value ?? 0), 0), brokerCashSgd)
  const allocMap: Record<string, number> = {}
  if (totalValue > 0) for (const h of holdings) {
    const v = h.snapshots[0]?.value ?? 0
    if (v > 0) {
      const key = economicSleeveTicker(h.ticker, scope)
      allocMap[key] = (allocMap[key] ?? 0) + (v / totalValue) * 100
    }
  }

  // Bitcoin's hard cap is cycle-aware (Article II halving overlay: 10 post-halving bull,
  // 6 bear, 8 normal). Building the gauges and the architecture table off the static spec
  // value made this page display a cap the engine was not enforcing.
  const resolvedFunds = sbr ? c.funds : withDynamicBitcoinCap(c.funds, scope)

  const gaugeRows: ThresholdGaugeRow[] = resolvedFunds.map(f => ({
    ticker: f.ticker,
    color: f.color,
    classification: f.role.replace(/\.$/, ""),
    target: f.target,
    hardLow: f.floor ?? 0,
    hardHigh: f.hardCap ?? f.rangeHigh + 5,
    softLow: f.floor ?? 0,
    softHigh: f.hardCap ?? f.rangeHigh + 5,
    healthyLow: f.rangeLow,
    healthyHigh: f.rangeHigh,
  }))

  // Compliance indicators based on actual portfolio data
  await ensureRuntimeSchema()
  const user = await db.user.findUnique({
    where: { id: active.owner.id },
    select: {
      monthlyContribution: true,
      annualLumpSum: true,
      contributionGrowthRate: true,
      riskFreeRate: true,
      externalReserveSgd: true,
    }
  })

  const MONTHLY_CONTRIBUTION = sbr
    ? (user?.monthlyContribution ?? SBR_SPEC.monthlyContribution)
    : (user?.monthlyContribution ?? 3000)
  const ANNUAL_LUMP_SUM = user?.annualLumpSum ?? (sbr ? 0 : 20000)
  const CONTRIBUTION_GROWTH_RATE = user?.contributionGrowthRate ?? 0.05
  const RISK_FREE_RATE = user?.riskFreeRate ?? 0.04

  // Volatility estimation
  const timeline = buildPortfolioTimeline(holdings)
  const realVol = annualisedVolatility(timeline)
  const coneVol = realVol === null ? CONE_VOL_DEFAULT : Math.min(0.30, Math.max(0.08, realVol))
  // Two different quantities, deliberately kept apart: the Risk Metrics tile wants the
  // historical worst, while Article V's tiers are defined on drawdown from the all-time
  // high and must relax as the portfolio recovers.
  const drawdown = maxDrawdown(timeline)
  const drawdownNow = currentDrawdown(timeline)

  // Real governance alignment — was previously hardcoded to "compliant"/"pass" everywhere on
  // this page regardless of actual drift/look-through state, so the top banner could read
  // "✓ Compliant · All rules satisfied" during a real hard breach. Mirrors the same
  // evaluateGovernance/evaluateSbrGovernance call the dashboard and mission-control use.
  let govAlignment: { checks: { id: string; label: string; status: Align; detail: string }[]; breaches: number; watches: number; overall: Align }
  let concentrationPct = 0
  // The single worst of several DIFFERENTLY-CAPPED concentration lines (single company 7/9,
  // semiconductor 25/30, technology 45/50, US market 70/75 for Atlas; company 7/9, country
  // 70/75 for SBR) — collapsing straight to a bare percentage and judging it against one
  // hardcoded threshold downstream painted a compliant 47% technology reading (cap 45/50,
  // itself only a watch) as a hard-limit breach, because 47 also clears semiconductor's much
  // lower 30% hard cap. Carrying the winning line's own soft/hard through fixes that.
  let concentrationCaps = { soft: 25, hard: 30 }
  // Both computeLookThrough and computeSbrLookThrough already work out how old the underlying
  // fund-composition data is (ageDays/freshness) — previously computed every render and then
  // discarded, so this page never told a viewer how current its own §4 caps were.
  let ltFreshness: { ageDays: number; freshness: "fresh" | "review" | "stale"; neverRefreshedTickers: string[]; neverAttemptedTickers: string[]; failedRefreshTickers: { ticker: string; lastAttemptAt: Date; lastError: string | null }[] } | null = null
  if (sbr) {
    const sbrPositions: SbrPosition[] = c.funds.map(f => {
      const h = holdings.find(x => x.ticker === f.ticker)
      const value = h?.snapshots[0]?.value ?? 0
      return {
        ticker: f.ticker, name: h?.name ?? f.ticker, color: f.color, value,
        actualPct: totalValue > 0 ? (value / totalValue) * 100 : 0,
        targetPct: f.target, rangeLow: f.rangeLow, rangeHigh: f.rangeHigh,
        hardCap: f.hardCap, floor: f.floor, latestPrice: h?.snapshots[0]?.price ?? 0, hi52: 0,
      }
    })
    const sbrLt = computeSbrLookThrough(sbrPositions, new Date())
    govAlignment = evaluateSbrGovernance(sbrPositions, totalValue, undefined, new Date(), sbrLt)
    const worstConc = worstConcentrationLine([
      { pct: sbrLt.topCompany.pct, soft: SBR_SINGLE_COMPANY_WATCH, hard: SBR_SINGLE_COMPANY_LIMIT },
      { pct: sbrLt.topCountry.pct, soft: SBR_COUNTRY_WATCH, hard: SBR_COUNTRY_LIMIT },
    ])
    concentrationPct = worstConc.pct / 100
    concentrationCaps = { soft: worstConc.soft, hard: worstConc.hard }
    ltFreshness = { ageDays: sbrLt.ageDays, freshness: sbrLt.freshness, neverRefreshedTickers: [], neverAttemptedTickers: [], failedRefreshTickers: [] }
  } else {
    const positions = applyEconomicSleeves(holdings.map(h => {
      const value = h.snapshots[0]?.value ?? 0
      return {
        ticker: h.ticker, actualPct: totalValue > 0 ? (value / totalValue) * 100 : 0,
        targetPct: h.targetPct, toleranceBand: h.toleranceBand ?? 2.5,
      }
    }), scope)
    const refreshedLt = await refreshedLookThroughData()
    const lookThrough = computeLookThrough(positions, new Date(), refreshedLt.updatedAt, refreshedLt.weights)
    // Split "never refreshed" into never-attempted vs failed-attempt, from the
    // per-ticker attempt rows the refresh records (lib/look-through-refresh.ts).
    // A failed attempt is a live problem to show, not the same as "never ran".
    const failedRefreshTickers = lookThrough.neverRefreshedTickers
      .map((ticker) => {
        const attempt = refreshedLt.attempts[ticker]
        return attempt && attempt.lastOutcome === "failure"
          ? { ticker, lastAttemptAt: attempt.lastAttemptAt, lastError: attempt.lastError }
          : null
      })
      .filter((x): x is { ticker: string; lastAttemptAt: Date; lastError: string | null } => x !== null)
    const failedSet = new Set(failedRefreshTickers.map((f) => f.ticker))
    ltFreshness = {
      ageDays: lookThrough.ageDays,
      freshness: lookThrough.freshness,
      neverRefreshedTickers: lookThrough.neverRefreshedTickers,
      neverAttemptedTickers: lookThrough.neverRefreshedTickers.filter((t) => !failedSet.has(t)),
      failedRefreshTickers,
    }
    // Supply the US-situs values so Article VII's estate checks materialise here too —
    // this is the page that now renders the check list.
    const usdSgdRateForGov = await getCachedUsdSgdRate()
    const usSitedValueUsd = usdSgdRateForGov > 0
      ? holdings.filter((h) => isActuallyUsSited(h.ticker)).reduce((s, h) => s + (h.snapshots[0]?.value ?? 0) / usdSgdRateForGov, 0)
      : 0
    govAlignment = evaluateGovernance({
      positions, bufferPct: 0, lookThrough,
      usSitedValueUsd,
      totalValueUsd: usdSgdRateForGov > 0 ? totalValue / usdSgdRateForGov : undefined,
      externalReserveSgd: user?.externalReserveSgd ?? null,
    })
    const worstConc = worstConcentrationLine([...lookThrough.companies, ...lookThrough.sectors])
    concentrationPct = worstConc.pct / 100
    concentrationCaps = { soft: worstConc.soft, hard: worstConc.hard }
  }
  const overallAlign = govAlignment.overall
  const govDetail = govAlignment.breaches
    ? `${govAlignment.breaches} check${govAlignment.breaches !== 1 ? "s" : ""} outside a hard limit — see checks below`
    : govAlignment.watches
    ? `${govAlignment.watches} check${govAlignment.watches !== 1 ? "s" : ""} approaching a soft band`
    : "All governance rules satisfied"

  // Growth rates from actual holdings
  const allocMapForRates: Record<string, number> = {}
  for (const h of holdings) {
    const value = h.snapshots[0]?.value ?? 0
    allocMapForRates[h.ticker] = totalValue > 0 ? (value / totalValue) * 100 : 0
  }
  const { rates } = blendedGrowthRates(allocMapForRates, RISK_FREE_RATE)

  // 2045 projections — years to horizon, not a hardcoded 19 (which would silently
  // become a 19-year projection to 2046 on 2027-01-01). Same helper as the forecast
  // and cockpit pages (lib/forecast.ts: yearsToHorizon).
  const vestExtras = await vestExtraContributionsForUser(active.owner.id)
  // Projection inputs are SGD (lib/forecast.ts contract). Atlas's plan is USD, so
  // convert once at the live rate — the same 5-minute cached rate the governance
  // check above already fetched, so this is not a second live call; SBR's plan is
  // SGD-native (lib/sbr-forecast.ts), so its amounts pass through unchanged.
  const planFlows = sbr
    ? { monthlySgd: MONTHLY_CONTRIBUTION, annualLumpSgd: ANNUAL_LUMP_SUM, extrasSgd: vestExtras }
    : planFlowsToSgd(MONTHLY_CONTRIBUTION, ANNUAL_LUMP_SUM, vestExtras, await getCachedUsdSgdRate())
  const base2045 = projectPortfolio(totalValue, planFlows.monthlySgd, planFlows.annualLumpSgd, rates.base, yearsToHorizon(2045), CONTRIBUTION_GROWTH_RATE, planFlows.extrasSgd)

  function fmtM(v: number) {
    if (v >= 1_000_000) return `S$${(v / 1_000_000).toFixed(2)}M`
    return formatCurrency(v, "SGD")
  }

  return (
    <Shell
      title={sbr ? "Compliance Status" : "Portfolio Compliance"}
      subtitle={`${c.shortName} v${c.version} · real-time governance monitoring`}
      userName={session.name}
      isAdmin={session.role === "admin"}
      constitutionId={c.id}
    >
      <div className="space-y-6">

        {versionDrift && (
          <div className="rounded-xl border border-l-4 border-danger/40 border-l-danger bg-danger/10 px-5 py-4 type-caption text-danger">
            <b className="block type-sub mb-1">Constitution integrity check failed</b>
            Version v{c.version} first recorded on {versionDrift.recordedAt.toISOString().slice(0, 10)} with different governing content than what is now live under the same version number. Article VI requires a version increment for any material change — resolve by either reverting the unintended edit or bumping the version.
          </div>
        )}

        {ltFreshness && (
          <div
            className={`rounded-xl border border-l-4 px-4 py-2.5 type-caption flex flex-wrap items-center gap-1.5 ${
              ltFreshness.freshness === "stale"
                ? "border-danger/40 border-l-danger bg-danger/10 text-danger"
                : ltFreshness.freshness === "review"
                ? "border-warning/40 border-l-warning bg-warning/10 text-warning"
                : "border-border bg-muted/40 text-muted-foreground"
            }`}
          >
            {ltFreshness.neverRefreshedTickers.length > 0 ? (
              <span className="font-medium">
                {ltFreshness.neverAttemptedTickers.length > 0 && (
                  <>Fund composition data has never been refreshed for {ltFreshness.neverAttemptedTickers.join(", ")} — </>
                )}
                {ltFreshness.failedRefreshTickers.map((f) => (
                  <span key={f.ticker}>
                    Fund composition refresh failed for {f.ticker} (last tried {f.lastAttemptAt.toISOString().slice(0, 10)}{f.lastError ? `: ${f.lastError}` : ""}) —{" "}
                  </span>
                ))}
                wait for this to update before acting on any concentration warning below
              </span>
            ) : (
              <>
                <span className="font-medium">
                  Fund composition data last refreshed {ltFreshness.ageDays} day{ltFreshness.ageDays === 1 ? "" : "s"} ago
                </span>
                {ltFreshness.freshness !== "fresh" && (
                  <span>
                    — {ltFreshness.freshness === "stale" ? "wait for this to update before acting on any concentration warning below" : "due for a refresh soon"}
                  </span>
                )}
              </>
            )}
          </div>
        )}

        {/* ── COMPLIANCE DASHBOARD ────────────────────────────────────── */}
        <GovernanceComplianceDashboard
          portfolio={sbr ? "silicon-brick-road" : "atlas-core"}
          indicators={[
            {
              label: "Portfolio Status",
              status: alignToIndicator[overallAlign],
              // Derived, not literal: this read a hardcoded "On Track" beside its own detail
              // line saying "2 checks outside a hard limit", so the headline contradicted the
              // evidence directly under it.
              value: totalValue === 0 ? "No holdings" : overallAlign === "breach" ? "Action required" : overallAlign === "watch" ? "Monitor" : "On Track",
              detail: totalValue > 0 ? govDetail : "No holdings yet",
            },
            {
              label: "Contribution Growth",
              status: CONTRIBUTION_GROWTH_RATE > 0 ? "compliant" : "caution",
              value: `${(CONTRIBUTION_GROWTH_RATE * 100).toFixed(0)}% p.a.`,
              detail: CONTRIBUTION_GROWTH_RATE > 0 ? "Contribution amount grows each year" : "Contribution amount is flat — review in Settings",
            },
            {
              label: "Growth Volatility",
              status: realVol !== null ? "compliant" : "caution",
              value: `${(coneVol * 100).toFixed(0)}%`,
              detail: `${realVol !== null ? "Portfolio actual" : "Default estimate — not enough snapshot history yet"}`,
            },
            {
              label: "Time Horizon",
              status: "compliant",
              value: sbr ? "Ongoing" : "19 years",
              detail: sbr ? "No fixed retirement date" : "Target retirement: 2045",
            },
          ]}
          rules={[
            {
              category: "Growth",
              rule: "Target achievement on track",
              status: totalValue > 0 ? "pass" : "warning",
              description: totalValue > 0 ? `Projected 2045 value: ${fmtM(base2045)} (base case)` : "No holdings yet",
              nextAction: "Continue current contribution and allocation plan",
            },
            {
              category: "Contribution",
              rule: "Contribution discipline maintained",
              status: MONTHLY_CONTRIBUTION > 0 ? "pass" : "warning",
              description: sbr
                ? `Monthly: S$${MONTHLY_CONTRIBUTION.toLocaleString()}`
                : `Monthly: S$${Math.round(planFlows.monthlySgd).toLocaleString()} + Annual: S$${Math.round(planFlows.annualLumpSgd).toLocaleString()}`,
              nextAction: "Review contribution plan annually in Settings",
            },
            {
              category: "Assumptions",
              rule: "Growth assumptions reasonable",
              status: rates.base > 0.12 ? "warning" : "pass",
              description: `Base case: ${(rates.base * 100).toFixed(1)}% p.a. from actual current holdings`,
              nextAction: "Rebalance if drift exceeds target bands",
            },
          ]}
          riskMetrics={{
            maxDrawdown: drawdown ?? CONE_DRAWDOWN_DEFAULT,
            volatility: coneVol,
            concentration: concentrationPct,
            concentrationWatch: concentrationCaps.soft,
            concentrationHard: concentrationCaps.hard,
          }}
          nextActions={[
            {
              priority: "medium",
              action: "Review monthly contributions",
              trigger: "Ensure contributions are being made according to plan",
              link: "/contributions",
            },
          ]}
        />

        {/* ── CONSTITUTION RULES ─────────────────────────────────────── */}
        <div className="governance-deck">
          <section className="governance-hero">
            <div className="cockpit-enter cockpit-enter-d1">
              <p>THE CONTROLLING MANDATE</p>
              <h1>{sbr ? "A simple plan strong enough to survive difficult markets." : "A portfolio governed by mathematics, evidence and restraint."}</h1>
              <span>{c.objective}</span>
              <div className="governance-actions">
                <Link href={c.docPath} target="_blank">
                  <Download />
                  Download the full v{c.version} constitution
                </Link>
              </div>
            </div>
            {/* v3 seal plate (see app/globals.css .constitution-seal): the old
                circle overflowed at phone width — "CANONICAL · CURRENT" was
                wider than the ring. CANONICAL / CURRENT are now two stacked
                lines inside a rectangular plate, so nothing can spill. */}
            <div className="constitution-seal cockpit-enter cockpit-enter-d2">
              <ShieldCheck />
              <b>v{c.version}</b>
              <span>Canonical</span>
              <span>Current</span>
              <small>{sbr ? "Owner: Dami" : "Owner: David"}</small>
            </div>
          </section>

          <section className="governance-hierarchy" aria-labelledby="hierarchy-title">
            <header>
              <p>DECISION HIERARCHY</p>
              <h2 id="hierarchy-title">The application must ask these questions in this order.</h2>
              <span>A lower rule cannot overrule a higher one. A breach pauses the affected action; it never creates an automatic sale.</span>
            </header>
            <ol>{[
              ["Authority", "Does the instruction agree with this exact constitution version?"],
              ["Data integrity", "Are broker records, sources and classifications complete enough to act?"],
              ["Hard limits", "Has any sleeve or look-through exposure crossed an outer limit?"],
              ["Contribution routing", "Which eligible sleeve is furthest below its target band?"],
              ["Behaviour", "Is this a planned decision rather than a reaction to price or fear?"],
              ["Evidence & record", "Can the action, source and result be reconciled afterwards?"],
            ].map(([title, text], i) => <li key={title}><i>{String(i + 1).padStart(2, "0")}</i><div><b>{title}</b><span>{text}</span></div>{i < 5 && <ArrowDown />}</li>)}</ol>
          </section>

          <section className="governance-math">
            <header>
              <p>THE MATHEMATICS</p>
              <h2>How the rules turn holdings into decisions</h2>
              <span>These equations describe the actual calculations. They are controls, not predictions of certainty.</span>
            </header>
            <div className="math-grid">
              <article><span>PORTFOLIO WEIGHT</span><code>wᵢ = market valueᵢ ÷ Σ market values</code><p>Every allocation begins with reconciled market value. The displayed weights must sum to 100%, including unclassified holdings.</p></article>
              <article><span>LOOK-THROUGH EXPOSURE</span><code>Eₓ = Σ(wᵢ × underlying weightᵢ,ₓ)</code><p>If several ETFs own the same company or sector, their contributions are added before the rule is tested.</p></article>
              <article><span>WHOLE-SHARE DCA</span><code>units = ⌊(cash − costs) ÷ price⌋</code><p>The floor function prevents imaginary fractional purchases. The exact residual enters the cash bank for the next cycle.</p></article>
              <article><span>RISK-ADJUSTED RETURN</span><code>Sharpe = (E[Rₚ] − Rf) ÷ σₚ</code><p>The risk-free input comes from Settings. Expected return and volatility are assumptions, so the result is a planning lens—not a promise.</p></article>
            </div>
          </section>

          <section className="governance-allocation">
            <header>
              <p>APPROVED ARCHITECTURE</p>
              <h2>{sbr
                ? `${resolvedFunds.length} funds — ${resolvedFunds.filter(f => f.contributionsClosed).length} held and closed to new contributions, the rest open. Explicit bands. No hidden holding.`
                : "Six sleeves — including one deliberate, hard-bounded single-stock exception. Explicit bands. No hidden seventh idea."}</h2>
              <span>The target is the destination; the soft band routes contributions; the hard boundary forces review.</span>
            </header>
            <div>{resolvedFunds.map(f => <article key={f.ticker}><div><b>{f.ticker}</b><span>{f.role}</span></div><strong>{f.target}%</strong><div className="band-track"><i style={{ left: `${Math.max(0, f.rangeLow)}%`, width: `${Math.max(1, f.rangeHigh - f.rangeLow)}%` }} /><em style={{ left: `${f.target}%` }} /></div><small>Soft {f.rangeLow}–{f.rangeHigh}% · hard {f.floor ?? 0}–{f.hardCap ?? "—"}%</small></article>)}</div>
          </section>

          {/* The page computed every governance check and rendered none of them, while its own
              summary line pointed the reader at "checks below". This is that list. */}
          <section className="rule-register" aria-labelledby="live-checks-title">
            <header>
              <div>
                <p>LIVE STATUS</p>
                <h2 id="live-checks-title">Live governance checks</h2>
                <span>Evaluated on this request against the live portfolio, not a cached summary.</span>
              </div>
              <span>{govAlignment.breaches ? `${govAlignment.breaches} outside a hard limit` : govAlignment.watches ? `${govAlignment.watches} approaching a soft band` : "All checks satisfied"}</span>
            </header>
            <div className="rule-grid">
              {govAlignment.checks.map((check) => (
                <article key={check.id}>
                  <span>{check.status === "ok" ? "OK" : check.status === "watch" ? "WATCH" : "BREACH"}</span>
                  <h4>{check.label}</h4>
                  <dl><div><dt>Status</dt><dd>{check.detail}</dd></div></dl>
                </article>
              ))}
            </div>
          </section>

          <section className="rule-register">
            <header>
              <div>
                <p>APPLICATION RULE REGISTER</p>
                <h2>Every rule the app is permitted to use</h2>
                <span>Each rule records its purpose and the precise response allowed in software.</span>
              </div>
              <Link href={c.docPath} target="_blank">Open canonical document ↗</Link>
            </header>
            <div>{categories.map((category, categoryIndex) => <section key={category}><div className="rule-category"><i>{String(categoryIndex + 1).padStart(2, "0")}</i><h3>{category}</h3><span>{rules.filter(r => r.category === category).length} rule{rules.filter(r => r.category === category).length === 1 ? "" : "s"}</span></div><div className="rule-grid">{rules.filter(r => r.category === category).map((r, i) => <article key={r.id} id={`rule-${r.id}`}><span>{String(categoryIndex + 1).padStart(2, "0")}.{String(i + 1).padStart(2, "0")}</span><h4>{r.title}</h4><dl><div><dt>Rule</dt><dd>{r.rule}</dd></div><div><dt>Why</dt><dd>{r.why}</dd></div><div><dt>Application response</dt><dd>{r.appAction}</dd></div></dl></article>)}</div></section>)}</div>
          </section>

          {!sbr && (() => { const activeTier = drawdownTier(drawdownNow === null ? null : -drawdownNow * 100); return <>
          <section className="rule-register" aria-labelledby="drawdown-protocol-title">
            <header>
              <div>
                <p>ARTICLE V</p>
                <h2 id="drawdown-protocol-title">Drawdown behaviour protocol</h2>
                <span>Depth mandates behaviour, never a sale.</span>
              </div>
              <span>{activeTier ? `Active: ${activeTier.label}` : "No tier active — drawdown inside 10%"}</span>
            </header>
            <div className="rule-grid">{DRAWDOWN_TIERS.map((t) => <article key={t.thresholdPct} style={activeTier?.thresholdPct === t.thresholdPct ? { outline: "2px solid hsl(var(--primary))" } : undefined}><span>{t.thresholdPct}%</span><h4>{t.label}</h4><dl><div><dt>Mandate</dt><dd>{t.mandate}</dd></div></dl></article>)}</div>
            <p className="rule-note">Calibration: a replayed 2022-style shock lands at ~−30% and a COVID-style crash at ~−33% for this target on real weekly closes (Article IX).</p>
          </section>
          <section className="rule-register" aria-labelledby="thesis-health-title">
            <header>
              <div>
                <p>ARTICLE X.6</p>
                <h2 id="thesis-health-title">Thesis health — Bitcoin &amp; Visa</h2>
                <span>Annual Review checklist, runnable ad-hoc.</span>
              </div>
            </header>
            <div>{thesisHealthChecklists().map((cl) => <section key={cl.id}><h3 className="rule-subhead">{cl.position}</h3><p className="rule-note">{cl.standard}</p><div className="rule-grid">{cl.items.map((item, i) => <article key={item.id}><span>{cl.id}.{i + 1}</span><p className="rule-question">{item.question}</p>{item.measured && <dl><div><dt>App-measured</dt><dd>{item.measured}</dd></div></dl>}</article>)}</div></section>)}</div>
            <p className="rule-note">The app pre-fills what it can measure; the owner answers and logs the outcome. Re-underwrite, not just re-price (Article VI).</p>
          </section>
          </> })()}
          <section className="review-rhythm">{[["Monthly", "Reconcile", "Holdings, executions, cash, dividends, fees, FX and residual cash bank."], ["Quarterly", "Look underneath", "Refresh official sources and review bands, overlap and classification."], ["Annually", "Check the destination", "Review purpose, liquidity, instruments, beneficiaries, tax and legal changes."]].map(([when, title, text]) => <article key={when}><span>{when}</span><h2>{title}</h2><p>{text}</p></article>)}</section>

          {!sbr && (() => {
            // §5.6 in the present tense. v1.2 mandates a five-vehicle book; the account holds
            // stand-ins for three of those sleeves. That gap is a dated, EXPIRING state with
            // its own restrictions, and this panel is where a person can see it — evaluated
            // against the request time, so the page can never claim a clock has run when it
            // has not.
            //
            // This replaces the v11.1 amendment panel. That panel recorded how v11.1 came to
            // be adopted early, by owner override of Article VI. v1.2 is a standalone
            // ratification with no amendment history to carry forward, so the record moves to
            // docs/superseded.md rather than being deleted — losing the account of a waived
            // rule is the one thing a governance system must never do.
            const d = divergenceState()
            const overdue = d.phase === "red"
            const resolved = d.phase === "resolved"
            const fmt = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
            return (
          // Anchored: the provisional chip on every affected /portfolio row links here, so a
          // reader who meets the disclosure on a position lands on the article that explains it
          // rather than on the top of a long page. v1.3 resolved the divergence itself (Path A,
          // migrate) — this panel now records that outcome rather than tracking a live deadline.
          <section id="vehicle-divergence" className="rule-register amendment-pending scroll-mt-4">
            <header>
              <div>
                <p>{overdue ? "RED DEFECT — CONTRIBUTIONS PAUSED" : resolved ? "SECTION 5.6 — RESOLVED (v1.3)" : "SECTION 5.6 — VEHICLE DIVERGENCE"}</p>
                <h2>{overdue
                  ? "The §5.6 decision is overdue. All contributions are paused."
                  : resolved
                  ? "The mandated book and the held book are now the same book."
                  : "The mandated book and the held book are not the same book."}</h2>
                <span>{overdue
                  ? `The decision was due ${fmt(d.deadline)} and has not been logged. §5.6 makes an overdue decision a Red defect: contributions stop until it is resolved — not narrowed, stopped.`
                  : resolved
                  ? `Resolved 12 September 2026, ahead of the ${fmt(d.deadline)} deadline: the Principal confirmed Path A — migrate — has been executed. Every sleeve is now held in its §5.1-mandated vehicle, and no verdict is provisional.`
                  : `A decision is due ${fmt(d.deadline)}${d.daysUntilDeadline > 0 ? ` — ${d.daysUntilDeadline} day${d.daysUntilDeadline === 1 ? "" : "s"} from now` : ", today"}. Until then new money reaches only the sleeves whose held vehicle matches the mandate, and every verdict reached through a mapping is provisional.`}</span>
              </div>
            </header>

            <div>
              {resolved ? (
                <>
                  <p className="rule-note amendment-override">
                    <b>The mapping this section built is retired, not deleted.</b>{" "}
                    §5.6&apos;s vehicle-mapping table (SMH.US→SMHLN, VWO→VFEA, the second bitcoin
                    trust→IBIT) remains in the codebase as a standing definition of what those
                    tickers WOULD mean if ever held again — it simply matches nothing today,
                    because nothing today is a stand-in. Amendment v1.3 treats this as a
                    correction of fact under §10.4: the interim safeguards only ever restricted,
                    and retiring them relaxes no target, band, cap, or floor.
                  </p>

                  <h3 className="rule-subhead">What changed</h3>
                  <div className="amendment-deltas">
                    <table>
                      <thead><tr><th scope="col">Sleeve</th><th scope="col">§5.1 mandate</th><th scope="col">Previously held</th><th scope="col">Now held</th></tr></thead>
                      <tbody>
                        <tr><th scope="row">SMHLN</th><td>SMH LN (UCITS, IE00BMC38736)</td><td>SMH (NASDAQ-listed)</td><td>SMH LN — matches</td></tr>
                        <tr><th scope="row">VFEA</th><td>VFEA (IE00BK5BR733)</td><td>VWO (US-listed, FTSE EM All Cap)</td><td>VFEA — matches</td></tr>
                        <tr><th scope="row">IBIT</th><td>IBIT only per §5.4</td><td>IBIT + second bitcoin trust</td><td>IBIT only — matches</td></tr>
                        <tr><th scope="row">MMLP</th><td>MMLP (IE00BKPTXQ89)</td><td>Nothing — unfunded</td><td>Funded — matches</td></tr>
                      </tbody>
                    </table>
                  </div>
                  <p className="rule-note">
                    MMLP&apos;s funding was the one item Path A&apos;s original plan (§5.6, v1.2)
                    named alongside the vehicle swaps rather than a divergence of its own — there
                    was never a wrong vehicle held, only nothing held. It is now funded too, so
                    Path A is complete without exception across all five sleeves.
                  </p>

                  <h3 className="rule-subhead">Where new money may go</h3>
                  <p className="rule-note">Every sleeve — VWRA, SMH LN, VFEA, MMLP, and IBIT — is eligible for new contributions. §7.1&apos;s furthest-below-target rule now runs unrestricted, exactly as it did before the divergence was ever disclosed.</p>

                  <h3 className="rule-subhead">The second bitcoin vehicle</h3>
                  <p className="rule-note">
                    Divested per §5.4, the path §5.6 named for it. IBIT is now the only bitcoin
                    vehicle held, and §11.1&apos;s A-ESTATE-1 estate-tax analysis — which names
                    IBIT specifically — now describes the account as actually held, not only the
                    mandated destination.
                  </p>
                </>
              ) : (
                <>
              <p className="rule-note amendment-override">
                <b>A verdict on a book you do not hold is an opinion, not a measurement.</b>{" "}
                Three sleeves are judged through §5.6&apos;s vehicle mapping rather than on the
                mandated instrument itself, so their verdicts are marked provisional wherever
                they appear. The positions are not sold to force compliance — §5.6 records that
                divergent positions stay held — and the resolution is the owner&apos;s to make:
                migrate the book to §5.1, or amend §5.1 with evidence and reopen §11.
              </p>

              <h3 className="rule-subhead">Mandated against held</h3>
              <div className="amendment-deltas">
                <table>
                  <thead><tr><th scope="col">Sleeve</th><th scope="col">Mandated</th><th scope="col">Held</th><th scope="col">USD</th><th scope="col">Status</th></tr></thead>
                  <tbody>
                    {DIVERGENCES.map((x) => (
                      <tr key={x.sleeve}>
                        <th scope="row">{x.sleeve}</th>
                        <td>{x.mandated}</td>
                        <td>{x.held ?? "nothing held"}</td>
                        <td>{x.valueUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                        <td>{x.status === "compliant" ? "Compliant" : x.status === "unfunded" ? "Unfunded" : x.status === "divergent_5_4" ? "Divergent — §5.4 breach" : "Divergent"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3 className="rule-subhead">Where new money may go</h3>
              <p className="rule-note">{overdue
                ? "Nowhere. The pause is the consequence of the overdue decision, and it lifts when the decision is logged — not when the next contribution falls due."
                : `Only ${d.contributionEligibleSleeves.join(" and ")}. Buying more of a vehicle you may be about to migrate away from is exactly what §5.6 exists to stop. The core already sits near the top of its soft band, so in practice most new money reaches the bitcoin sleeve until the divergence resolves. That is the document working as written, and it will look restrictive.`}</p>

              <h3 className="rule-subhead">The second bitcoin vehicle</h3>
              <p className="rule-note">
                §5.4 mandates IBIT and only IBIT. A second bitcoin trust is held alongside it and
                counts toward the same sleeve, which is why the sleeve reads as funded while the
                vehicle rule is breached. §5.6 leaves the resolution open — divest under §5.4, or
                write the situs analysis that would justify keeping it. Neither happens by itself.
              </p>
                </>
              )}
            </div>
          </section>
            )
          })()}

          <section className="rule-register">
            <header>
              <div>
                <p>AMENDMENT HISTORY</p>
                <h2>Every version this constitution has run under</h2>
                <span>Recorded automatically the first time the app runs with a given version — a durable answer to Article VI&apos;s &quot;version increment&quot; requirement.</span>
              </div>
            </header>
            <div className="rule-grid">
              {versionHistory.length === 0
                ? <p className="type-caption text-muted-foreground">No version recorded yet — this appears after the page&apos;s first load.</p>
                : versionHistory.map((v) => (
                  <article key={v.id}>
                    <span>v{v.version}</span>
                    <h4>{v.updated}</h4>
                    <dl><div><dt>First recorded</dt><dd>{v.recordedAt.toISOString().slice(0, 10)}</dd></div></dl>
                  </article>
                ))}
            </div>
          </section>
        </div>

        {/* ── LIVE POSITION GAUGES ────────────────────────────────────── */}
        <div className="mt-6 rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border">
            <h2 className="type-label text-muted-foreground">{sbr ? "Where each fund sits right now" : "Live positions vs bands"}</h2>
            <p className="type-caption text-muted-foreground mt-0.5">{sbr ? "Each fund's share of your money against its comfortable range and outer limits — updates with every sync." : "Actual sleeve weight against the soft band and hard limits above — refreshed with each broker sync."}</p>
          </div>
          {totalValue > 0
            ? <ThresholdGauge rows={gaugeRows} allocMap={allocMap} />
            : <p className="px-5 py-6 type-caption text-muted-foreground">{sbr ? "No funds valued yet — this appears after the first broker sync." : "No valued holdings yet — positions appear after the first broker sync."}</p>
          }
        </div>

      </div>
    </Shell>
  )
}
