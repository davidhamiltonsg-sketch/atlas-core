import Link from "next/link"
import { Shell } from "@/components/shell"
import { db } from "@/lib/db"
import { getExternalLiquidityVerified } from "@/lib/external-liquidity"
import { formatCurrency } from "@/lib/utils"
import { Activity, ChevronRight, TrendingUp } from "lucide-react"
import { getSbrMarketData } from "@/lib/sbr-market"
import { resolveLatestPrice } from "@/lib/sbr-currency"
import { buildPortfolioTimeline } from "@/lib/portfolio-metrics"
import { SILICON_BRICK_ROAD as SBR } from "@/lib/constitutions"
import { computeSbrNextMove, computeSbrDca, computeSbrHealth, type SbrPosition } from "@/lib/sbr-engine"
import { sbrBlendedGrowthRate } from "@/lib/sbr-forecast"
import { DownloadReportCard } from "@/components/reports/download-report-card"
import { HoldingsTable, type HoldingRow } from "@/components/dashboard/holdings-table"
import { getRecentExecutions } from "@/lib/execution-actions"
import { GovernanceSeal, type SealDimension } from "@/components/cockpit/governance-seal"
import { PortfolioHistoryChart } from "@/components/charts/portfolio-history-chart"
import { AllocationDonut } from "@/components/charts/allocation-donut"
import { AnimatedNumber } from "@/components/animated-number"
import { getCachedUsdSgdRate, getCachedUsdSgdRateInfo, getCachedEurSgdRateInfo } from "@/lib/fx-cache"
import { getFxReferenceRate } from "@/lib/fx-history"
import { getDealingWindow, isInDealingWindow } from "@/lib/constitution"
import { CommitteeMinuteForm } from "@/components/sbr/committee-minute-form"
import { openPositionValuation } from "@/lib/valuation"
import { foldDuplicateHoldings } from "@/lib/holding-duplicates"
import { PortfolioUpdateButton } from "@/components/portfolio-update-button"
import { ensureSbrPresentation } from "@/lib/holdings-sync"
import { getBitcoinCyclePhase, getBitcoinSleeveHardCap, isBitcoinSleeveTicker } from "@/lib/bitcoin-cycle"
import { BitcoinCycleBadge } from "@/components/bitcoin-cycle-badge"
import { computeNextMovePlan } from "@/lib/next-move-plan"
import { NextMovePreviewCard } from "@/components/next-move/next-move-preview-card"
import { LogExecutionButton } from "@/components/next-move/log-execution-button"
import { getCashBalanceSgd } from "@/lib/holdings-sync"
import { totalNav } from "@/lib/portfolio-value"
import { computeSinceInceptionReturn, computeSinceInceptionTotalReturn } from "@/lib/since-inception-return"
import { resolveContributionSeries } from "@/lib/contribution-ledger"

const SBR_FUND_TICKERS = SBR.funds.map(f => f.ticker)

function dimStatus(score: number): SealDimension["status"] {
  return score >= 90 ? "excellent" : score >= 75 ? "good" : score >= 55 ? "caution" : "critical"
}

// FX deviation band (Art. VI FX policy): the live rate is compared with a
// reference rate — the median live USD/SGD rate over the last 12 months of
// recorded history (lib/fx-history.ts getFxReferenceRate), NOT a hardcoded
// number. The old hardcoded 1.35 was already stale the day it was written
// and could never move, so the band made the same stale-rate mistake the
// dashboard's STALE badge was added to fix. When there is no live history
// yet (fresh install / table not created), the band is disabled rather than
// falling back to a hardcoded number.
const FX_BAND_PCT = 5 // ±5% from reference triggers a note

async function getSbrData(userId: string) {
  // Self-heal the governed rows first (creates any fund added by amendment, e.g. IBKR,
  // at zero units with its constitutional target) so the first IBKR sync matches by
  // ticker instead of minting a zero-target holding. Idempotent, SBR-gated inside.
  await ensureSbrPresentation(userId)
  const [rawHoldings, market, recentExec, usdSgdRate, fxInfo, eurSgdRateInfo, cashBank, recentMinute, owner, brokerCashSgd, contributionRecords] = await Promise.all([
    // Dami's owner ledger is SBR. Load every open instrument so an out-of-plan brokerage
    // holding remains visible and stays inside NAV/concentration denominators.
    db.holding.findMany({ where: { userId }, include: { snapshots: { orderBy: { date: "desc" }, take: 8 } } }),
    getSbrMarketData(),
    getRecentExecutions(userId, 1),
    getCachedUsdSgdRate(),
    getCachedUsdSgdRateInfo(),
    getCachedEurSgdRateInfo(),
    db.dcaCashBank.findUnique({ where: { userId_constitutionId_currency: { userId, constitutionId: "silicon-brick-road", currency: "SGD" } } }),
    db.behaviourLog.findFirst({
      where: { userId, type: "committee-minute", date: { gte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) } },
      orderBy: { date: "desc" },
    }),
    db.user.findUnique({ where: { id: userId }, select: { monthlyContribution: true } }),
    // Settled brokerage cash (SGD, from IBKR Flex) — see getCashBalanceSgd. Not yet part of
    // NAV below without this: every fund weight/drift band would otherwise silently exclude it.
    getCashBalanceSgd(userId, "silicon-brick-road"),
    db.contributionRecord.findMany({ where: { userId }, orderBy: { date: "asc" } }),
  ])
  // Duplicate same-ticker rows fold into one row (units/value summed) — see lib/holding-duplicates.ts.
  //
  // Dead rows — no units, no value, and no (effective) governed target — are dropped here,
  // at the source. This does NOT contradict "load every open instrument" above: a row with
  // zero value isn't open, it's a fully-closed run-off line (or a zeroed erroneous row) with
  // nothing left to keep visible. A genuinely held out-of-plan position (like IBKR before its
  // admission) still has value > 0 and stays exactly as visible as it always has. DB rows and
  // their history are untouched — this only affects what renders. Mirrors the equivalent
  // filter in app/portfolio/page.tsx's getPortfolioData / app/page.tsx's getDashboardData.
  const holdings = foldDuplicateHoldings(rawHoldings)
    .filter((h) => (h.snapshots[0]?.value ?? 0) > 0 || (h.snapshots[0]?.units ?? 0) > 0 || h.targetPct > 0)
  const fundOrder = SBR.funds.map((f) => f.ticker)
  const orderOf=(ticker:string)=>{const i=fundOrder.indexOf(ticker);return i<0?Number.MAX_SAFE_INTEGER:i}
  const holdingsSorted = [...holdings].sort((a, b) => orderOf(a.ticker) - orderOf(b.ticker))
  const totalValue = totalNav(holdings.reduce((s, h) => s + (h.snapshots[0]?.value ?? 0), 0), brokerCashSgd)
  // Growth since Dami's first contribution, cash-flow-adjusted (XIRR) — what actually
  // happened, not a forward-looking growth assumption. See lib/since-inception-return.ts.
  // Resolved first (lib/contribution-ledger.ts): SBR's records are manual-entry only, so
  // the cash basis is a no-op here — but the same one-year annualisation rule applies.
  const resolvedContributions = resolveContributionSeries(contributionRecords)
  const growthSinceStart = computeSinceInceptionReturn(resolvedContributions.series, totalValue, new Date())
  const growthSinceStartTotal = growthSinceStart == null
    ? computeSinceInceptionTotalReturn(resolvedContributions.series, totalValue)
    : null

  const priceMap = market.positions
  const positions: SbrPosition[] = holdingsSorted.filter(h=>SBR_FUND_TICKERS.includes(h.ticker)).map((h) => {
    const fund = SBR.funds.find((f) => f.ticker === h.ticker)
    const value = h.snapshots[0]?.value ?? 0
    const actualPct = totalValue > 0 ? (value / totalValue) * 100 : 0
    const live = priceMap[h.ticker]
    return {
      // Registry colour wins over the DB row so a palette rebrand applies without a reseed.
      ticker: h.ticker, name: h.name, color: fund?.color ?? h.color, value, actualPct,
      targetPct: h.targetPct, rangeLow: fund?.rangeLow ?? h.targetPct - h.toleranceBand,
      rangeHigh: fund?.rangeHigh ?? h.targetPct + h.toleranceBand,
      // Article II Bitcoin sleeve halving-cycle overlay — stored hardCapPct is only the
      // "normal"-phase baseline; live-resolve it so this row can never disagree with the
      // compliance page (lib/sbr-governance.ts).
      hardCap: isBitcoinSleeveTicker(h.ticker) ? getBitcoinSleeveHardCap("silicon-brick-road") : h.hardCapPct,
      floor: fund?.floor,
      // market.positions prices are SGD-converted by lib/sbr-market (native
      // currency + FX rate travel with them). When no live quote exists the
      // snapshot price is used instead and labelled as such — a snapshot price
      // is in the fund's native currency, so it must never be read as SGD
      // without its currency. Values/weights still come from snapshots only.
      // resolveLatestPrice is the single place that rule lives (lib/sbr-currency.ts):
      // snapshot-sourced → the fund's native currency (EUR for DBMFE), never "SGD".
      ...resolveLatestPrice(live, h.snapshots[0]?.price ?? 0, h.ticker),
      hi52: live?.hi52 ?? 0,
    }
  })

  const timeline = buildPortfolioTimeline(holdings)
  let drawdownPct: number | undefined
  if (timeline.length >= 2) {
    const peak = Math.max(...timeline.map((t) => t.value))
    const current = timeline[timeline.length - 1].value
    if (peak > 0 && current < peak) drawdownPct = ((current - peak) / peak) * 100
  }
  const historyPoints = timeline.map(t => ({
    label: new Date(t.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
    value: t.value,
  }))
  const valueChange = timeline.length >= 2 ? timeline[timeline.length - 1].value - timeline[timeline.length - 2].value : null

  const nextMove = computeSbrNextMove(positions, totalValue, { drawdownPct })
  const monthlyContribution = owner?.monthlyContribution ?? SBR.monthlyContribution
  const dca = computeSbrDca(positions, monthlyContribution, { drawdownPct })
  const dcaByTicker = new Map(dca.allocations.map((a) => [a.ticker, a]))

  // Time to goal — blended from the ACTUAL current fund mix (not target weights), so a
  // drifted portfolio's projection reflects what's really held, same as everywhere else.
  const allocMap: Record<string, number> = {}
  for (const p of positions) allocMap[p.ticker] = p.actualPct
  const growthRates = sbrBlendedGrowthRate(allocMap)

  // Holdings rows
  // Inclusive (>=/<=): a holding sitting exactly at its hard cap or floor is already AT the
  // limit, not one basis point shy of it — matches evaluateFundLimits (lib/governance-engine.ts),
  // the same boundary the Rule Check panel above judges this exact holding against. These
  // must never disagree: an exclusive comparison here previously let a fund sitting exactly
  // on its limit show green in this table while the Rule Check panel called it a breach.
  const statusOf = (p: SbrPosition): HoldingRow["status"] => {
    const hard = (p.hardCap !== null && p.actualPct >= p.hardCap) || (p.floor !== undefined && p.actualPct <= p.floor)
    const soft = !hard && (p.actualPct < p.rangeLow || p.actualPct > p.rangeHigh)
    return hard ? "hard" : soft ? "soft" : "healthy"
  }
  const holdingsRows: HoldingRow[] = holdingsSorted.filter(h=>SBR_FUND_TICKERS.includes(h.ticker)).map((h) => {
    const p = positions.find((x) => x.ticker === h.ticker)
    const cb = h.snapshots[0]
    const a = dcaByTicker.get(h.ticker)
    const valuation = openPositionValuation({
      value: cb?.value ?? 0,
      units: cb?.units ?? 0,
      snapshotCostBasis: cb?.costBasis,
      snapshotUnrealizedPnl: cb?.unrealizedPnl,
      reconstructedCostBasis: null,
      reconstructedAveragePrice: null,
      reportingFxRate: cb?.currency === "SGD" ? 1 : usdSgdRate,
      costBasisAsOf: cb?.costBasisAsOf,
      costBasisSource: cb?.costBasisSource,
    })
    return {
      ticker: h.ticker, name: h.name, color: p?.color ?? h.color, units: cb?.units ?? 0, value: cb?.value ?? 0,
      // Real trend data for the Trend sparkline — the 8 fetched snapshots, oldest first.
      latestPrice: cb?.price ?? 0, priceChangePct: null,
      priceHistory: [...h.snapshots].reverse().map((s) => s.price).filter((p) => p > 0),
      avgCostUsd: valuation.averagePriceInstrumentCurrency,
      unrealisedSgd: valuation.reconciles ? valuation.unrealizedPnl : null,
      unrealisedPct: valuation.reconciles ? valuation.unrealizedReturnPct : null,
      actualPct: totalValue>0?((cb?.value??0)/totalValue)*100:0, targetPct: p?.targetPct ?? 0, toleranceBand: p ? h.toleranceBand : 0,
      hardCapPct: p ? p.hardCap : 0, hardFloorPct: p?.floor ?? null, status: p ? statusOf(p) : "hard",
      thisMonth: a ? { amount: a.amount, tag: a.tag, reason: a.reason } : null,
    }
  })

  // Donut data
  const donutData = holdingsSorted.filter(h=>SBR_FUND_TICKERS.includes(h.ticker)).map((h) => {
    const value = h.snapshots[0]?.value ?? 0
    const actualPct = totalValue > 0 ? (value / totalValue) * 100 : 0
    const fundColor = SBR.funds.find((f) => f.ticker === h.ticker)?.color ?? h.color
    return { ticker: h.ticker, name: h.name, actualPct, targetPct: h.targetPct, color: fundColor, value }
  })

  const latest = holdings.reduce<Date | null>((d, h) => { const s = h.snapshots[0]?.date; return s && (h.snapshots[0]?.value??0)>0 && (!d || s > d) ? s : d }, null)
  const snapshotAgeDays = latest ? Math.floor((Date.now() - new Date(latest).getTime()) / 86_400_000) : 999
  // Liquidity pillar: the owner's Settings confirmation that an emergency fund exists OUTSIDE
  // this portfolio — the portfolio itself must never score as emergency liquidity.
  const health = computeSbrHealth(positions, totalValue, snapshotAgeDays, SBR, await getExternalLiquidityVerified(userId))

  // FX strip — live rate vs the 12-month median live rate (lib/fx-history).
  // Null reference (no live history yet) disables the band: no note, no
  // invented number. fxDeviation is null in that case, never a guess.
  const fxReferenceRate = await getFxReferenceRate()
  const fxDeviation = fxReferenceRate !== null ? ((usdSgdRate - fxReferenceRate) / fxReferenceRate) * 100 : null
  const fxOutOfBand = fxDeviation !== null && Math.abs(fxDeviation) > FX_BAND_PCT

  // Dealing window — tells Dami when she needs to act and when she's done
  const now = new Date()
  const dealingWindow = getDealingWindow(now)
  const windowOpen = isInDealingWindow(now)
  const nextWindowOpens = windowOpen ? null : getDealingWindow(new Date(now.getFullYear(), now.getMonth() + 1, 1)).opens

  // Exceptional Market Event detection — portfolio down past the constitutional trigger from
  // peak. Sourced from SBR.drawdownTriggerPct (asserted against SBR_SPEC by check-spec.ts)
  // rather than a second hardcoded copy, so an amendment to the trigger can't silently
  // desync this banner + the 72h committee-minute gate from the constitution.
  const EME_THRESHOLD = -(SBR.drawdownTriggerPct ?? 30)
  const emeActive = drawdownPct !== undefined && drawdownPct <= EME_THRESHOLD
  const emeMinuteFiled = recentMinute !== null

  // Accrual carry-forward map (SGD banked toward next whole share/lot)
  const accrualMap: Record<string, number> = {}
  for (const h of holdings) accrualMap[h.ticker] = h.accrualBalanceSgd ?? 0

  return {
    totalValue, valueChange, nextMove, dca, holdingsRows, health,
    btcCyclePhase: getBitcoinCyclePhase(new Date()),
    marketStale: market.stale, marketAsOf: market.asOf, lastDone: recentExec[0] ?? null,
    snapshotAgeDays, latestSnapshotDate: latest,
    historyPoints, donutData, growthRates,
    usdSgdRate, fxInfo, fxDeviation, fxOutOfBand,
    eurSgdRateInfo, eurSgdRate: market.eurSgdRate.rate,
    dealingWindow, windowOpen, nextWindowOpens,
    emeActive, emeMinuteFiled, drawdownPct,
    accrualMap, cashBankBalance: cashBank?.balance ?? 0, monthlyContribution, growthSinceStart, growthSinceStartTotal,
    // For the Update Values modal — lets the owner type values in or upload a screenshot
    // (SBR has no IBKR account wired to this app, see lib/ibkr-config.ts) or seed the
    // portfolio the first time: the confirm step creates missing holdings.
    updateHoldings: holdingsSorted.map((h) => ({
      id: h.id, ticker: h.ticker, name: h.name,
      latestUnits: h.snapshots[0]?.units ?? 0, latestPrice: h.snapshots[0]?.price ?? 0,
    })),
  }
}

export async function SbrDashboard({ userId, name, isAdmin, canMutateOwner }: { userId: string; name: string; isAdmin: boolean; canMutateOwner: boolean }) {
  const d = await getSbrData(userId)
  const nextPlan = await computeNextMovePlan(userId, "silicon-brick-road")
  const hasBalance = d.totalValue > 0
  const positiveRows=d.holdingsRows.filter(row=>row.value>0)
  const valuationComplete=positiveRows.every(row=>row.unrealisedSgd!==null)
  const totalUnrealised=valuationComplete?positiveRows.reduce((sum,row)=>sum+(row.unrealisedSgd??0),0):null
  const totalCostBasis=valuationComplete?positiveRows.reduce((sum,row)=>sum+row.value-(row.unrealisedSgd??0),0):null
  const totalReturnPct=totalUnrealised!==null&&totalCostBasis!==null&&totalCostBasis>0?(totalUnrealised/totalCostBasis)*100:null

  // Convert SBR health dimensions to SealDimension format (weighted points). Weights mirror
  // computeSbrHealth's actual overall formula exactly (lib/sbr-engine.ts) — governance .25,
  // risk .20, allocation .15, contribution/freshness .20, behavioural .10, liquidity .10.
  // "documentation" is not a separately-weighted term (it's a duplicate of freshness), so it
  // isn't shown as its own dimension here.
  const sealDimensions: SealDimension[] = [
    { label: "Governance",   score: Math.round(d.health.governance    * 0.25), maxScore: 25, status: dimStatus(d.health.governance) },
    { label: "Risk",         score: Math.round(d.health.risk          * 0.20), maxScore: 20, status: dimStatus(d.health.risk) },
    { label: "Allocation",   score: Math.round(d.health.allocation    * 0.15), maxScore: 15, status: dimStatus(d.health.allocation) },
    { label: "Contribution", score: Math.round(d.health.contribution  * 0.20), maxScore: 20, status: dimStatus(d.health.contribution) },
    { label: "Behaviour",    score: Math.round(d.health.behavioural   * 0.10), maxScore: 10, status: dimStatus(d.health.behavioural) },
    { label: "Liquidity",    score: Math.round(d.health.liquidity     * 0.10), maxScore: 10, status: dimStatus(d.health.liquidity) },
  ]

  return (
    <Shell title="Your Plan" subtitle="Silicon Brick Road — flexible medium-term growth" userName={name} isAdmin={isAdmin}>
      <section className="atlas-flightdeck mb-5 overflow-hidden border" aria-labelledby="sbr-position-heading">
        <div className="atlas-flightdeck-head">
          {/* Cockpit entrance (Part 2) — same beats as Atlas, SBR's own
              colours: teal kicker + italic headline (Harbour Ink), and the
              route line below the FX row instead of Atlas's gold rule. */}
          <div className="cockpit-enter cockpit-enter-d1">
            <p className="atlas-kicker enter-rule">SILICON BRICK ROAD · LIVE PORTFOLIO POSITION</p>
            <h2 id="sbr-position-heading">Where we are now.</h2>
            <p>Value, performance, ownership and the next rule-permitted action in one view.</p>
          </div>
          {/* BUG FIX (17 Nov, same as Atlas cockpit): the FX line used to sit
              INSIDE .atlas-freshness as a nowrap flex item and ran across the
              hero total at phone width. It now has its own row (.atlas-fx-line)
              under the snapshot line, and the snapshot line wraps on its own. */}
          <div className="flex min-w-0 max-w-full flex-col items-end gap-2 max-sm:w-full max-sm:items-start cockpit-enter cockpit-enter-d2">
            <div className="atlas-freshness" aria-label={d.snapshotAgeDays > 3 ? "Portfolio data needs refreshing" : "Portfolio data is current"}>
              <span className={`atlas-freshness-dot ${d.snapshotAgeDays > 3 ? "warn" : ""}`} aria-hidden="true" />
              <span>
                {d.latestSnapshotDate === null
                  ? "Awaiting first update"
                  : `Last update · ${d.snapshotAgeDays === 0 ? "today" : `${d.snapshotAgeDays}d old`} · ${new Date(d.latestSnapshotDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`}
              </span>
              <span className="block text-[11px] opacity-80">
                EUR/SGD {d.eurSgdRateInfo.rate.toFixed(4)} · {d.eurSgdRateInfo.stale ? "STALE fallback" : `live (${d.eurSgdRateInfo.source})`}
                {d.eurSgdRateInfo.asOf ? ` · ${new Date(d.eurSgdRateInfo.asOf).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}
                {" · "}DBMFE is EUR-priced — live quotes are converted at this rate before any SGD figure is shown.
              </span>
              <span className="block text-[11px] opacity-80">
                Values &amp; weights: snapshot{d.latestSnapshotDate ? ` ${new Date(d.latestSnapshotDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""} · Live quotes: {d.marketStale ? "stale" : `as of ${new Date(d.marketAsOf).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`}
              </span>
            </div>
            <div className="atlas-fx-line cockpit-enter cockpit-enter-d2" role="note">
              <span>USD/SGD</span>
              <b>{d.fxInfo.rate.toFixed(4)}</b>
              {d.fxInfo.stale ? (
                <span className="atlas-fx-stale">STALE fallback</span>
              ) : (
                <span className="atlas-fx-live">live ({d.fxInfo.source})</span>
              )}
              {d.fxInfo.asOf ? <span>· {new Date(d.fxInfo.asOf).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span> : null}
              {d.fxOutOfBand && d.fxDeviation !== null ? <span>· {d.fxDeviation >= 0 ? "+" : ""}{d.fxDeviation.toFixed(1)}% vs 12-month median — outside the ±5% band</span> : null}
              <span>· EUR/SGD <b>{d.eurSgdRateInfo.rate.toFixed(4)}</b> {d.eurSgdRateInfo.stale ? "STALE fallback" : `live (${d.eurSgdRateInfo.source})`}{d.eurSgdRateInfo.asOf ? ` · ${new Date(d.eurSgdRateInfo.asOf).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""} — DBMFE is EUR-priced; live quotes are converted at this rate before any SGD figure is shown.</span>
              <span>· Values &amp; weights: snapshot{d.latestSnapshotDate ? ` ${new Date(d.latestSnapshotDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""} · Live quotes: {d.marketStale ? "stale" : `as of ${new Date(d.marketAsOf).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`}</span>
            </div>
            <BitcoinCycleBadge phase={d.btcCyclePhase} scope="silicon-brick-road" />
            {/* SBR has no IBKR account wired to this app — update path is a screenshot upload
                or typing values in by hand (disableIbkr hides the IBKR option entirely). First
                update SEEDS the portfolio: the confirm step creates any holding that doesn't exist yet. */}
            <PortfolioUpdateButton label="Update Values" defaultMode="screenshot" disableIbkr holdings={d.updateHoldings} />
          </div>
          {/* The road — SBR's own hero motif (Harbour Ink, Part 2): a hairline
              track with four waymarks, the last one lit as the destination.
              Wordless and data-free on purpose: it marks the journey, it
              states no figure. Atlas's hero carries the gold rule instead. */}
          <div className="sbr-route cockpit-enter cockpit-enter-d3" aria-hidden="true"><i /><i /><i /><i /></div>
        </div>

        <div className="atlas-flightdeck-grid">
          <div className="atlas-value-bay cockpit-enter cockpit-enter-d3">
            <p className="atlas-kicker">TOTAL PORTFOLIO VALUE</p>
            {/* Hero total counts up after the bay lands (delay 250ms) — the
                number resolves as its bay arrives, not before it. */}
            <strong className="atlas-total"><AnimatedNumber value={d.totalValue} currency="SGD" delay={250} /></strong>
            <div className="atlas-value-stats">
              <div><span>Cost basis</span><b>{totalCostBasis!==null?formatCurrency(totalCostBasis,"SGD"):<Link href="/portfolio#cost-basis" className="underline decoration-dotted underline-offset-2">Enter cost basis →</Link>}</b></div>
              <div><span>Unrealised P&amp;L</span><b className={totalUnrealised!==null&&totalUnrealised<0?"down":"up"}>{totalUnrealised===null?"—":`${totalUnrealised>=0?"+":"−"}${formatCurrency(Math.abs(totalUnrealised),"SGD")}`}</b></div>
              <div><span>Unrealised return</span><b className={totalReturnPct!==null&&totalReturnPct<0?"down":"up"}>{totalReturnPct===null?<Link href="/portfolio#cost-basis" className="underline decoration-dotted underline-offset-2">Enter cost basis →</Link>:`${totalReturnPct>=0?"+":""}${totalReturnPct.toFixed(1)}%`}</b></div>
            </div>
          </div>

          <div className="atlas-chart-bay cockpit-enter cockpit-enter-d4">
            <div className="atlas-panel-title"><div><span>PERFORMANCE</span><b>Portfolio value history</b></div>{d.valueChange!==null&&<strong className={d.valueChange>=0?"up":"down"}>{d.valueChange>=0?"+":"−"}{formatCurrency(Math.abs(d.valueChange),"SGD")}</strong>}</div>
            {d.historyPoints.length>=2?<PortfolioHistoryChart data={d.historyPoints}/>:<div className="atlas-empty-chart"><Activity aria-hidden="true"/><span>Performance history will appear after two portfolio updates.</span></div>}
          </div>

          <Link href="/portfolio" className="atlas-orbit-bay cockpit-enter cockpit-enter-d5" aria-label="Open SBR holdings and activity">
            <div className="atlas-panel-title"><div><span>POSITION</span><b>Actual versus target</b></div><em>Open portfolio →</em></div>
            <AllocationDonut data={d.donutData} totalValue={d.totalValue} currency="SGD"/>
          </Link>
        </div>

        <div className="atlas-flightdeck-foot cockpit-enter cockpit-enter-d6">
          <div><span>Horizon</span><b>Flexible · no end date</b></div>
          {/* Cash-flow-adjusted (XIRR) growth since Dami's first contribution — measured, not
              assumed. Annualised only once the flows span a year; under a year the tile shows
              the total return instead (no "/yr"). "—" until there's at least one recorded
              contribution to solve against. */}
          <div><span>Growth since you started</span><b>{d.growthSinceStart != null
            ? `${d.growthSinceStart >= 0 ? "+" : ""}${(d.growthSinceStart * 100).toFixed(1)}%/yr`
            : d.growthSinceStartTotal != null
              ? `${d.growthSinceStartTotal >= 0 ? "+" : ""}${(d.growthSinceStartTotal * 100).toFixed(1)}% total`
              : "—"}</b></div>
        </div>
      </section>

      {/* SBR snapshot-age warning — SBR is manual-snapshot-only (no IBKR sync),
          so a stale book has no sync to heal it. >=7 days is a hard warning. */}
      {hasBalance && d.snapshotAgeDays >= 7 && (
        <div className="mb-5 rounded-xl border border-warning/40 bg-warning/[0.06] px-5 py-4" role="alert">
          <p className="type-sub text-warning">
            Portfolio values are {d.snapshotAgeDays} days old — update them to see a current position
          </p>
          <p className="type-caption text-muted-foreground mt-0.5">
            Silicon Brick Road has no automatic sync; values only change when you update them
            {d.latestSnapshotDate ? ` (last update ${new Date(d.latestSnapshotDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}).` : "."}
            {" "}Use “Update Values” above — a screenshot or typed values — and the next-move and health figures will refresh.
          </p>
        </div>
      )}
      {hasBalance && d.snapshotAgeDays >= 3 && d.snapshotAgeDays < 7 && (
        <div className="mb-5 rounded-xl border border-border bg-card/75 px-5 py-3">
          <p className="type-caption text-muted-foreground">
            Last update was {d.snapshotAgeDays} days ago. Values are still usable, but update them before the dealing window if you plan to act.
          </p>
        </div>
      )}

      {/* Exceptional Market Event — EME detected (portfolio down ≥30% from peak) */}
      {hasBalance && d.emeActive && (
        <div className="mb-5 rounded-xl border border-red-500/40 bg-red-500/[0.06] px-5 py-4 space-y-3">
          <div>
            <p className="type-sub text-red-400">
              Exceptional Market Event — portfolio down {d.drawdownPct !== undefined ? Math.abs(d.drawdownPct).toFixed(0) : "30"}% from peak
            </p>
            <p className="type-caption text-muted-foreground mt-0.5 leading-relaxed">
              The EME circuit breaker is active. The monthly contribution still follows the Decision Engine.
              But no discretionary sell is permitted until a committee minute is filed (both parties must agree in writing).
            </p>
          </div>
          {d.emeMinuteFiled
            ? <p className="type-caption text-green-400 font-semibold">✓ Committee minute on file — circuit breaker satisfied for this period.</p>
            : <CommitteeMinuteForm defaultArticle="EME protocol — panic circuit breaker" />
          }
        </div>
      )}

      {/* Terminal state — shown when the dealing window is closed (Dami is done for this month) */}
      {hasBalance && !d.windowOpen && d.nextWindowOpens && (
        <div className="mb-5 rounded-xl border border-sky-500/30 bg-sky-500/[0.06] px-5 py-4">
          <p className="type-sub text-sky-400">
            You&apos;re done for {d.dealingWindow.contributionDay.toLocaleDateString("en-SG", { month: "long" })}.
          </p>
          <p className="type-caption text-muted-foreground mt-0.5">
            The road doesn&apos;t need you until{" "}
            <span className="font-semibold text-foreground">
              {d.nextWindowOpens.toLocaleDateString("en-SG", { day: "numeric", month: "long" })}
            </span>
            . Your next buying window opens then — come back and run the Decision Engine.
          </p>
        </div>
      )}

      {/* Dealing window open — remind Dami to act before the window closes */}
      {hasBalance && d.windowOpen && (
        <div className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-5 py-4">
          <p className="type-sub text-amber-400">
            Buying window is open — act before{" "}
            {d.dealingWindow.closes.toLocaleDateString("en-SG", { day: "numeric", month: "long" })}.
          </p>
          <p className="type-caption text-muted-foreground mt-0.5">
            Follow &ldquo;This month&rdquo; below. Once you&apos;ve bought, you&apos;re done until next month.
          </p>
        </div>
      )}

      <div className="grid gap-5">
        <div className="space-y-5 min-w-0 reveal-stack">

          {/* Position ledger follows the command hierarchy without repeating the hero KPIs —
              promoted here, directly under the hero + alert banners, so your funds and their
              performance are visible at first glance. */}
          {hasBalance && <HoldingsTable positions={d.holdingsRows} totalValue={d.totalValue} priceStale={d.marketStale} contributionCurrency="SGD" plainEnglish />}

          {/* WHAT'S NEXT — a real action card, not a repeat of the hero's command line.
              Replaces the old "WHAT TO DO"/"WHY" cards, which only re-stated d.nextMove
              already shown above. Built from the same computeNextMovePlan() the /next
              screen uses, so the two can never disagree about this month's move. */}
          <NextMovePreviewCard
            action={nextPlan.move.action}
            what={nextPlan.move.what}
            ticker={nextPlan.buyTicker}
            shares={nextPlan.shares}
            sgdPrice={nextPlan.selectedSgdPrice > 0 ? nextPlan.selectedSgdPrice : null}
            amountPrimary={nextPlan.amountPrimary}
            amountSecondary={nextPlan.amountSecondary}
            windowOpen={nextPlan.windowOpen}
            windowLabel={nextPlan.windowLabel}
            planBlockedReason={nextPlan.planBlockedReason}
            accent="sky"
          >
            {nextPlan.buyTicker && nextPlan.shares !== null && nextPlan.shares > 0 && (
              <LogExecutionButton
                ticker={nextPlan.buyTicker}
                shares={nextPlan.shares}
                alreadyLogged={nextPlan.alreadyLogged}
                canLog={canMutateOwner}
                accent="sky"
              />
            )}
          </NextMovePreviewCard>

          {/* Governance seal: ring score + per-dimension breakdown, click-through to full compliance page */}
          <GovernanceSeal
            overall={d.health.overall}
            overallLabel={d.health.overallLabel}
            constitutionLabel="SILICON BRICK ROAD"
            dimensions={sealDimensions}
            href="/compliance"
            hrefLabel="View full status →"
          />

          {/* WHERE WE ARE GOING — shrunk to a one-line teaser now that the holdings table
              above already shows every current target; this used to repeat the full mix. */}
          <a href={SBR.docPath} target="_blank" rel="noopener noreferrer" className="group flex items-center gap-3 rounded-2xl border border-border bg-card/75 backdrop-blur-md px-5 py-4 card-elevated hover:bg-accent/40 hover:border-sky-500/30 hover:-translate-y-0.5 transition-all">
            <div className="flex-1 min-w-0">
              <p className="type-sub">Flexible medium-term compounding</p>
              <p className="type-caption text-muted-foreground">Read the full constitution ↗</p>
            </div>
            <span className="type-caption font-semibold text-muted-foreground/60 group-hover:text-sky-500 transition-colors shrink-0">Open →</span>
          </a>

          {isAdmin && !d.emeActive && <section className="atlas-command-band"><div><span>DECISION JOURNAL</span><h2>Record a governed exception</h2><p>Use this only after a rule has triggered a decision. The minute records the authority and audit trail.</p></div><CommitteeMinuteForm /></section>}

          {/* 7. Flexible-horizon mode */}
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/[0.04] p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <span className="type-label text-sky-400">Flexible growth mode — active</span>
                </div>
                <p className="type-caption text-muted-foreground leading-relaxed">There is no automatic value phase or spending deadline. De-risk only after Dami records a real SGD use, amount and date. Stale look-through data blocks concentration-led trades until refreshed.</p>
              </div>
              <a href="/compliance" className="flex items-center gap-1 type-caption font-semibold text-sky-400 hover:text-sky-300 shrink-0">
                Read rules <ChevronRight className="h-3 w-3" />
              </a>
            </div>
          </div>

          {/* 8. Road Report — full analysis page */}
          <Link href="/reports" className="group flex items-center gap-3 rounded-2xl border border-border bg-card/75 backdrop-blur-md px-5 py-4 card-elevated hover:bg-accent/40 hover:border-sky-500/30 hover:-translate-y-0.5 transition-all">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/10 shrink-0">
              <TrendingUp className="h-4 w-4 text-sky-500" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="type-sub">Road Report</p>
              <p className="type-caption text-muted-foreground">Flexible-horizon scenarios · constitution checks · health scorecard</p>
            </div>
            <span className="type-caption font-semibold text-muted-foreground/60 group-hover:text-sky-500 transition-colors shrink-0">Open →</span>
          </Link>

          {/* 9. Download report */}
          {hasBalance && <DownloadReportCard endpoint="/api/reports/sbr" accent="sky" title="Download Your Plan Report" subtitle="A premium PDF — what's happening, what's changed, what's owned, and what to do next." />}

        </div>
      </div>
    </Shell>
  )
}
