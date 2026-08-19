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
import { economicSleeveTicker } from "@/lib/instrument-identity"
import { ThresholdGauge, type ThresholdGaugeRow } from "@/components/governance/threshold-gauge"
import { GovernanceComplianceDashboard } from "@/components/dashboard/governance-compliance-dashboard"
import { blendedGrowthRates, projectPortfolio } from "@/lib/forecast"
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
import { computeSbrLookThrough } from "@/lib/sbr-look-through"
import { evaluateSbrGovernance } from "@/lib/sbr-governance"
import type { SbrPosition } from "@/lib/sbr-engine"
import { recordConstitutionVersionIfNew, detectUnversionedDrift, getConstitutionVersionHistory } from "@/lib/constitution-version"
import { redesignBudget, REDESIGN_LEDGER } from "@/lib/redesign-budget"
import { V11_1_AMENDMENT, V11_1_TARGET_DELTAS, V11_1_MEASURED_EFFECT, V11_1_LOOK_THROUGH, V11_1_TREND_EXIT_CRITERIA, V11_1_NOT_AN_EXIT_TRIGGER, V11_1_OUTSTANDING, RATIFICATION_OVERRIDE, amendmentState, amendmentDate } from "@/lib/pending-amendment"

const CONE_DRAWDOWN_DEFAULT = 0.20
const alignToIndicator: Record<Align, "compliant" | "caution" | "critical"> = { ok: "compliant", watch: "caution", breach: "critical" }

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

  // Live weights for the threshold gauge
  const holdings = await db.holding.findMany({
    where: { userId: active.owner.id },
    include: { snapshots: { orderBy: { date: "desc" }, take: 1 } }
  })
  const totalValue = holdings.reduce((s, h) => s + (h.snapshots[0]?.value ?? 0), 0)
  const allocMap: Record<string, number> = {}
  if (totalValue > 0) for (const h of holdings) {
    const v = h.snapshots[0]?.value ?? 0
    if (v > 0) {
      const key = economicSleeveTicker(h.ticker)
      allocMap[key] = (allocMap[key] ?? 0) + (v / totalValue) * 100
    }
  }

  // Bitcoin's hard cap is cycle-aware (Article II halving overlay: 10 post-halving bull,
  // 6 bear, 8 normal). Building the gauges and the architecture table off the static spec
  // value made this page display a cap the engine was not enforcing.
  const resolvedFunds = sbr ? c.funds : withDynamicBitcoinCap(c.funds)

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
    concentrationPct = Math.max(sbrLt.topCompany.pct, sbrLt.topCountry.pct) / 100
  } else {
    const positions = applyEconomicSleeves(holdings.map(h => {
      const value = h.snapshots[0]?.value ?? 0
      return {
        ticker: h.ticker, actualPct: totalValue > 0 ? (value / totalValue) * 100 : 0,
        targetPct: h.targetPct, toleranceBand: h.toleranceBand ?? 2.5,
      }
    }))
    const refreshedLt = await refreshedLookThroughData()
    const lookThrough = computeLookThrough(positions, new Date(), refreshedLt.updatedAt, refreshedLt.weights)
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
    concentrationPct = Math.max(lookThrough.companies[0]?.pct ?? 0, lookThrough.sectors[0]?.pct ?? 0) / 100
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

  // 2045 projections
  const vestExtras = await vestExtraContributionsForUser(active.owner.id)
  const base2045 = projectPortfolio(totalValue, MONTHLY_CONTRIBUTION, ANNUAL_LUMP_SUM, rates.base, 19, CONTRIBUTION_GROWTH_RATE, vestExtras)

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
          <div className="rounded-xl border border-danger/40 bg-danger/10 px-5 py-4 text-xs text-danger">
            <b className="block text-sm mb-1">Constitution integrity check failed</b>
            Version v{c.version} first recorded on {versionDrift.recordedAt.toISOString().slice(0, 10)} with different governing content than what is now live under the same version number. Article VI requires a version increment for any material change — resolve by either reverting the unintended edit or bumping the version.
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
                : `Monthly: S$${MONTHLY_CONTRIBUTION.toLocaleString()} + Annual: S$${ANNUAL_LUMP_SUM.toLocaleString()}`,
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
            <div>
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
            <div className="constitution-seal">
              <ShieldCheck />
              <b>v{c.version}</b>
              <span>CANONICAL · CURRENT</span>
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
              <h2>Six sleeves — including one deliberate, hard-bounded single-stock exception. Explicit bands. No hidden seventh idea.</h2>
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
            <div>{thesisHealthChecklists().map((cl) => <section key={cl.ticker}><h3 className="rule-subhead">{cl.position}</h3><p className="rule-note">{cl.standard}</p><div className="rule-grid">{cl.items.map((item, i) => <article key={item.id}><span>{cl.ticker}.{i + 1}</span><p className="rule-question">{item.question}</p>{item.measured && <dl><div><dt>App-measured</dt><dd>{item.measured}</dd></div></dl>}</article>)}</div></section>)}</div>
            <p className="rule-note">The app pre-fills what it can measure; the owner answers and logs the outcome. Re-underwrite, not just re-price (Article VI).</p>
          </section>
          </> })()}
          <section className="review-rhythm">{[["Monthly", "Reconcile", "Holdings, executions, cash, dividends, fees, FX and residual cash bank."], ["Quarterly", "Look underneath", "Refresh official sources and review bands, overlap and classification."], ["Annually", "Check the destination", "Review purpose, liquidity, instruments, beneficiaries, tax and legal changes."]].map(([when, title, text]) => <article key={when}><span>{when}</span><h2>{title}</h2><p>{text}</p></article>)}</section>

          {!sbr && (() => {
            // Article VI in the present tense. v11.1 is IN FORCE, adopted by owner override
            // with two preconditions unmet — so this panel's job flipped from "not yet
            // governing" to "governing, and here is exactly how it got here". The gates are
            // evaluated against the request time so the page can never claim a clock has run
            // when it has not, and adoptedWithOverride is rendered before anything else.
            const a = amendmentState(new Date())
            return (
          <section className="rule-register amendment-pending">
            <header>
              <div>
                <p>{a.adoptedWithOverride ? "ADOPTED — ARTICLE VI OVERRIDDEN" : "PENDING AMENDMENT"}</p>
                <h2>{a.adoptedWithOverride ? `Constitution v${a.version} governs. It was adopted early, by override.` : `Constitution v${a.version} is filed. It governs nothing.`}</h2>
                <span>{V11_1_AMENDMENT.title}. Evidence filed {amendmentDate(V11_1_AMENDMENT.evidenceFiledOn)}{a.adoptedWithOverride ? `, adopted ${amendmentDate(RATIFICATION_OVERRIDE.ratifiedOn)} on owner instruction with ${a.unmet.length} Article VI precondition${a.unmet.length === 1 ? "" : "s"} still unmet. It directs every live contribution, band and cap from that date.` : `. v${c.version} continues to direct every live contribution, band and cap until each Article VI precondition below is met and the owner ratifies.`}</span>
              </div>
              <Link href={V11_1_AMENDMENT.docPath} target="_blank"><Download />{a.adoptedWithOverride ? "Read the amendment" : "Read the draft"}</Link>
            </header>

            <div>
            {a.adoptedWithOverride && (
              <p className="rule-note amendment-override">
                <b>This was not a compliant adoption, and the app will not describe it as one.</b>{" "}
                {RATIFICATION_OVERRIDE.note} No route through the constitution permitted it: the cooling-off&apos;s
                only written exception is a legal or operational emergency making delay unsafe, and the 90-day limb
                carries no documented-trigger escape at all — that language reaches only the once-per-calendar-year
                redesign limb. The owner may set aside their own rules; what a governance system must never do is
                lose the distinction between rules followed and rules waived.
              </p>
            )}
            <div className="amendment-gates">
              {a.gates.map((g) => (
                <article key={g.id} data-met={g.met ? "yes" : "no"}>
                  <span>{g.met ? "MET" : "NOT MET"}</span>
                  <h4>{g.label}</h4>
                  <p>{g.detail}</p>
                </article>
              ))}
            </div>

            <p className="rule-note">
              {a.adoptedWithOverride
                ? `Still unmet on their own terms: ${a.unmet.join(", ")}. The ${a.blockedBy} would have been the binding constraint — v11.0 changed every target on ${amendmentDate(V11_1_AMENDMENT.lastRuleChangeOn)}, and these are discretionary target changes, so no rule-mandated exemption reaches them. Those clocks are shown as they actually stand, not back-dated to fit the adoption.`
                : a.adoptable
                ? "Every precondition is satisfied. Adoption is a spec change under a version increment — it does not happen by this page."
                : `Unmet: ${a.unmet.join(", ")}. The constraint that binds the adoption date is the ${a.blockedBy} — v11.0 changed every target on ${amendmentDate(V11_1_AMENDMENT.lastRuleChangeOn)}, and these are discretionary target changes, so no rule-mandated exemption reaches them.`}
            </p>

            {(() => {
              // Article VI's rate limit, evaluated at request time. Shown beside the
              // amendment record because the two answer different questions: that one is
              // "how did this change get here", this one is "may another one happen yet".
              const b = redesignBudget(new Date())
              return (<>
                <h3 className="rule-subhead">Redesign budget — {b.remaining} of {b.limit} remaining</h3>
                <p className="rule-note">
                  At most {b.limit} discretionary changes to a target weight, band or hard cap in any rolling {b.windowDays} days,
                  and never two within {GOVERNANCE_PERIODS.redesignMoratoriumDays} days of each other.{" "}
                  {b.redesignPermitted
                    ? "A redesign is permitted now on both counts."
                    : b.blockedBy === "rolling-year budget"
                      ? `Budget exhausted — no further discretionary redesign until a slot ages out${b.nextSlotFreesOn ? ` on ${amendmentDate(b.nextSlotFreesOn)}` : ""}. This is a stop, not a wait: the 7-day ceiling governs waits and does not apply here.`
                      : `Blocked by minimum spacing until ${b.nextPermittedOn ? amendmentDate(b.nextPermittedOn) : "—"}, seven days after the last change.`}
                </p>
                <div className="amendment-gates amendment-tests">
                  {REDESIGN_LEDGER.map((e, i) => (
                    <article key={`${e.version}-${i}`} data-met={e.consumesSlot ? "no" : "yes"}>
                      <span>{e.consumesSlot ? "SLOT USED" : "NO SLOT"}</span>
                      <h4>v{e.version} · {amendmentDate(e.on)}</h4>
                      <p>{e.what}{e.exemption ? ` — ${e.exemption}` : ""}</p>
                    </article>
                  ))}
                </div>
              </>)
            })()}

            {V11_1_AMENDMENT.corrections.length > 0 && (<>
              <h3 className="rule-subhead">Corrections to the filed draft</h3>
              <p className="rule-note">Kept on the record rather than folded silently into the tables above — a repair that leaves no trace is one the next reader cannot audit.</p>
              <ul className="amendment-open">
                {V11_1_AMENDMENT.corrections.map((x) => <li key={x.on}><b>{amendmentDate(x.on)}</b> — {x.what}</li>)}
              </ul>
            </>)}

            <h3 className="rule-subhead">Target weights adopted</h3>
            <div className="amendment-table" role="region" aria-label="Proposed target weights, v11.0 against v11.1" tabIndex={0}>
              <table>
                <thead><tr><th scope="col">Sleeve</th><th scope="col">In force</th><th scope="col">Proposed</th><th scope="col">Δ</th><th scope="col">Reason</th></tr></thead>
                <tbody>
                  {V11_1_TARGET_DELTAS.map((d) => {
                    const delta = Math.round((d.to - d.from) * 10) / 10
                    return (
                      <tr key={d.sleeve}>
                        <th scope="row">{d.sleeve}</th>
                        <td className="num">{d.from.toFixed(1)}</td>
                        <td className="num">{d.to.toFixed(1)}</td>
                        <td className="num" data-dir={delta > 0 ? "up" : delta < 0 ? "down" : "flat"}>{delta === 0 ? "—" : delta > 0 ? `+${delta.toFixed(1)}` : `\u2212${Math.abs(delta).toFixed(1)}`}</td>
                        <td>{d.reason}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <h3 className="rule-subhead">Measured effect</h3>
            <p className="rule-note">378 weekly observations on synchronized closes, May 2019 – Aug 2026. Expected return is house view and is never estimated from this sample. This amendment buys risk reduction with expected return; it is not a free improvement.</p>
            <div className="amendment-table" role="region" aria-label="Measured effect of the v11.1 amendment against the version it superseded" tabIndex={0}>
              <table>
                <thead><tr><th scope="col">Measure</th><th scope="col">v{V11_1_AMENDMENT.supersedes}</th><th scope="col">v{a.version}</th><th scope="col">Change</th></tr></thead>
                <tbody>
                  {V11_1_MEASURED_EFFECT.map((m) => (
                    <tr key={m.measure}>
                      <th scope="row">{m.measure}</th>
                      <td className="num">{m.from}</td>
                      <td className="num">{m.to}</td>
                      <td className="num" data-dir={(m.betterIs === "higher") === (m.change > 0) ? "up" : "down"}>{m.change > 0 ? `+${m.change}` : `\u2212${Math.abs(m.change)}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h3 className="rule-subhead">Projected look-through</h3>
            <p className="rule-note">Diverting 10% into a non-equity sleeve dilutes every equity measure at once. All four governed measures fall, and all four already sit well inside their watch levels.</p>
            <div className="amendment-table" role="region" aria-label="Projected look-through concentration" tabIndex={0}>
              <table>
                <thead><tr><th scope="col">Measure</th><th scope="col">v{V11_1_AMENDMENT.supersedes}</th><th scope="col">v{a.version}</th><th scope="col">Watch</th><th scope="col">Hard</th></tr></thead>
                <tbody>
                  {V11_1_LOOK_THROUGH.map((m) => (
                    <tr key={m.measure}>
                      <th scope="row">{m.measure}</th>
                      <td className="num">{m.from.toFixed(2)}%</td>
                      <td className="num" data-dir={m.to < m.from ? "up" : m.to > m.from ? "down" : "flat"}>{m.to.toFixed(2)}%</td>
                      <td className="num">{m.watch}%</td>
                      <td className="num">{m.hard}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h3 className="rule-subhead">Article II.I — what would break the trend thesis</h3>
            <p className="rule-note">The sleeve would be held for one measurable property: low correlation to the equity core, sustained through drawdowns. It would be sold only on a written finding that the property has failed — never on underperformance, which is expected and is the price of the insurance.</p>
            <div className="amendment-gates amendment-tests">
              {V11_1_TREND_EXIT_CRITERIA.map((x) => (
                <article key={x.kind}>
                  <span>EXIT TEST</span>
                  <h4>{x.kind}</h4>
                  <p>{x.test}</p>
                </article>
              ))}
            </div>
            <p className="rule-note"><b>Explicitly not an exit trigger.</b> {V11_1_NOT_AN_EXIT_TRIGGER}</p>

            <h3 className="rule-subhead">Not resolved by this draft</h3>
            <ul className="amendment-open">{V11_1_OUTSTANDING.map((o) => <li key={o}>{o}</li>)}</ul>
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
                ? <p className="text-xs text-muted-foreground">No version recorded yet — this appears after the page&apos;s first load.</p>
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
            <h2 className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{sbr ? "Where each fund sits right now" : "Live positions vs bands"}</h2>
            <p className="text-xs text-muted-foreground mt-0.5">{sbr ? "Each fund's share of your money against its comfortable range and outer limits — updates with every sync." : "Actual sleeve weight against the soft band and hard limits above — refreshed with each broker sync."}</p>
          </div>
          {totalValue > 0
            ? <ThresholdGauge rows={gaugeRows} allocMap={allocMap} />
            : <p className="px-5 py-6 text-xs text-muted-foreground">{sbr ? "No funds valued yet — this appears after the first broker sync." : "No valued holdings yet — positions appear after the first broker sync."}</p>
          }
        </div>

      </div>
    </Shell>
  )
}
