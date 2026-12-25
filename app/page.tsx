import { draftVersion } from "@/lib/atlas-shadow"
import { screenshotMode } from "@/lib/ibkr-config"
import Link from "next/link"
import { ATLAS_CORE } from "@/lib/constitutions"
import { Shell } from "@/components/shell"
import { Activity, AlertTriangle, FileBarChart2 } from "lucide-react"
import { db } from "@/lib/db"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import { judgeAtlasSleeves } from "@/lib/atlas-sleeves"
import { ensureRuntimeSchema } from "@/lib/db-schema-guard"
import { formatCurrency } from "@/lib/utils"
import { getSession } from "@/lib/session"
import { AllocationDonut } from "@/components/charts/allocation-donut"
import { PortfolioHistoryChart } from "@/components/charts/portfolio-history-chart"
import { GovernanceSeal, type SealDimension } from "@/components/cockpit/governance-seal"
import { computePortfolioHealth } from "@/lib/health"
import { snapshotDateBounds } from "@/lib/freshness-calc"
import { TICKER_TARGETS } from "@/lib/constants"
import { computeMarketAwareDca, applyEconomicSleeves, BITCOIN_SLEEVE_TARGET_PCT, type PositionInput } from "@/lib/next-best-move"
import { economicSleeveTicker } from "@/lib/instrument-identity"
import { foldDuplicateHoldings } from "@/lib/holding-duplicates"
import { getCashBalanceSgd } from "@/lib/holdings-sync"
import { totalNav } from "@/lib/portfolio-value"
import { computeSinceInceptionReturn, computeSinceInceptionTotalReturn } from "@/lib/since-inception-return"
import { resolveContributionSeries, hasTransferInSales } from "@/lib/contribution-ledger"
import { getCachedHkdSgdRate, getCachedAudSgdRate, convertRetirementToSgd } from "@/lib/retirement-fx"
import { computeLadder } from "@/lib/ladder"
import { getLiveMarketPositions } from "@/lib/finnhub"
import { withDeadline, DASHBOARD_RENDER_BUDGET_MS } from "@/lib/render-budget"
import { computeLookThrough, worstLookThroughBreach, worstLookThroughApproach, largestContributor } from "@/lib/look-through"
import { refreshedLookThroughData } from "@/lib/look-through-data"
import { evaluateGovernance } from "@/lib/governance-status"
import { isActuallyUsSited, isInScope } from "@/lib/approved-alternatives"
import { getRecentExecutions } from "@/lib/execution-actions"
import { RefreshPricesButton } from "@/components/portfolio/refresh-prices-button"
import { PortfolioUpdateButton } from "@/components/portfolio-update-button"
import { CORE_DEFAULTS } from "@/lib/core-holdings"
import { SbrDashboard } from "@/components/sbr/sbr-dashboard"
import { AnimatedNumber } from "@/components/animated-number"
import { blendedGrowthRates, planFlowsToSgd, projectPortfolio } from "@/lib/forecast"
import { vestExtraContributionsForUser } from "@/lib/external-awards"
import { activePortfolioContext } from "@/lib/active-portfolio"
import { openPositionValuation, COST_BASIS_STALE_DAYS } from "@/lib/valuation"
import { computeNextMovePlan } from "@/lib/next-move-plan"
import { NextMovePreviewCard } from "@/components/next-move/next-move-preview-card"
import { LogExecutionButton } from "@/components/next-move/log-execution-button"
import { BandBar } from "@/components/dashboard/band-bar"
import { redirect } from "next/navigation"
import { getCachedUsdSgdRate, getCachedUsdSgdRateInfo, type FxRateInfo } from "@/lib/fx-cache"
import { BitcoinCycleBadge } from "@/components/bitcoin-cycle-badge"
import { getBitcoinCyclePhase, getBitcoinSleeveHardCap } from "@/lib/bitcoin-cycle"
import { sgtToday, sgtDateOnly, dealingWindowStatus } from "@/lib/sgt-date"

// This is a personal, auth-gated dashboard whose server render includes live
// date maths (dealing-window and contribution countdowns). Pin it to dynamic so
// a countdown can never be frozen by an accidental static/edge cache.
export const dynamic = "force-dynamic"

// The current Atlas sleeves, derived from the single source of truth instead of a hardcoded
// list — a literal ticker array here previously went stale across a ratified amendment (still
// named the pre-migration SMH/VFEM/BTC/V, plus two tickers that were never Atlas's — EQAC and
// DBMFE are Silicon Brick Road's own funds), which excluded the real current holdings
// (SMHLN, VFEA) from the dashboard's own target ledger and donut while showing dead rows for
// tickers Atlas doesn't hold.
const CORE_TICKERS = ATLAS_SPEC.funds.map((f) => f.ticker)

// Fallback defaults (overridden by user DB settings)
const DEFAULT_MONTHLY = 3000
const DEFAULT_ANNUAL_LUMP_SUM = 20000
const DEFAULT_GROWTH_RATE = 0.05
const DEFAULT_RISK_FREE_RATE = 0.04

type ActionStatus = "healthy" | "soft" | "hard"

async function getDashboardData(userId: string) {
  await ensureRuntimeSchema()
  const [user, rawHoldings, usdSgdRate, fxInfo, trades, cashBank, brokerCashSgd, contributionRecords, retirementAccounts, hkdSgdRate, audSgdRate] = await Promise.all([
    db.user.findUnique({ where: { id: userId } }),
    db.holding.findMany({
      where: { userId },
      include: { snapshots: { orderBy: { date: "desc" }, take: 8 } },
    }),
    getCachedUsdSgdRate(),
    getCachedUsdSgdRateInfo(),
    db.trade.findMany({ where: { userId }, orderBy: { date: "asc" } }),
    db.dcaCashBank.findUnique({ where: { userId_constitutionId_currency: { userId, constitutionId: "atlas-core", currency: "SGD" } } }),
    getCashBalanceSgd(userId, "atlas-core"),
    db.contributionRecord.findMany({ where: { userId }, orderBy: { date: "asc" } }),
    db.retirementAccount.findMany({ where: { userId } }),
    getCachedHkdSgdRate(),
    getCachedAudSgdRate(),
  ])

  // Duplicate same-ticker rows fold into one canonical row (units/value summed) so the
  // cockpit can't render colliding rows or double sleeves — see lib/holding-duplicates.ts.
  //
  // Dead rows — no units, no value, and no (effective) governed target: a run-off line
  // that fully closed, or a zeroed erroneous row. Dropped here, at the source, so every
  // downstream consumer (the ledger, the donut, the Closing Refresh update list) is clean
  // without each one re-deriving the same check — mirrors the equivalent filter in
  // app/portfolio/page.tsx's getPortfolioData. A governed placeholder (0 units, live
  // target) still stays visible; only a truly dead, off-mandate row is removed. DB rows
  // and their history are untouched — this only affects what renders.
  const holdings = foldDuplicateHoldings(rawHoldings)
    .filter((h) => (h.snapshots[0]?.value ?? 0) > 0 || (h.snapshots[0]?.units ?? 0) > 0 || h.targetPct > 0)

  // Weighted-average cost basis per ticker from trades
  const avgCost: Record<string, { units: number; sgd: number; usd: number }> = {}
  for (const t of trades) {
    if (!avgCost[t.ticker]) avgCost[t.ticker] = { units: 0, sgd: 0, usd: 0 }
    const a = avgCost[t.ticker]
    if (t.type === "BUY") { a.units += t.units; a.sgd += t.amount; a.usd += t.units * t.price }
    else { const su = a.units > 0 ? a.sgd / a.units : 0; const uu = a.units > 0 ? a.usd / a.units : 0; const rem = Math.max(0, a.units - t.units); a.units = rem; a.sgd = rem * su; a.usd = rem * uu }
  }

  // Portfolio value history (deduplicated, last 8 complete dates)
  const holdingDateMaps = new Map<string, Map<string, number>>()
  for (const h of holdings) {
    const dm = new Map<string, number>()
    for (const s of h.snapshots) dm.set(s.date.toISOString().split("T")[0], s.value)
    holdingDateMaps.set(h.id, dm)
  }
  const holdingsWithData = holdings.filter(h => holdingDateMaps.get(h.id)!.size > 0)
  const allDates = [...new Set(holdingsWithData.flatMap(h => [...holdingDateMaps.get(h.id)!.keys()]))].sort()
  const completeDates = allDates.filter(date =>
    holdingsWithData.every(h => holdingDateMaps.get(h.id)!.has(date))
  ).slice(-8)
  const historyPoints = completeDates.map(date => ({
    label: new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
    value: holdingsWithData.reduce((sum, h) => sum + holdingDateMaps.get(h.id)!.get(date)!, 0),
  }))

  // Settled brokerage cash (SGD, from IBKR Flex's CashReport — see getCashBalanceSgd) is part
  // of NAV: every sleeve weight and drift band below is computed against totalValue, and
  // excluding real cash from it understates NAV and overstates every invested sleeve's %.
  const totalValue = totalNav(holdings.reduce((sum, h) => sum + (h.snapshots[0]?.value ?? 0), 0), brokerCashSgd)

  // Money-weighted (XIRR) since-inception return — what actually happened, separate from the
  // forward-looking growth-rate assumption below. See lib/since-inception-return.ts.
  // The flow series is RESOLVED first (lib/contribution-ledger.ts): the raw table mixes
  // cash deposits with trade-proxy records, and annualising that mix is what produced the
  // live −86.5%/yr. A sale of units never bought also means the series is missing
  // transfer-in inflows (ACAT), so the rate is withheld rather than shown overstated.
  const resolvedContributions = resolveContributionSeries(contributionRecords)
  const flowsIncomplete = hasTransferInSales(trades)
  const sinceInceptionReturn = computeSinceInceptionReturn(resolvedContributions.series, totalValue, new Date(), { incompleteFlows: flowsIncomplete })
  const sinceInceptionTotal = sinceInceptionReturn == null
    ? computeSinceInceptionTotalReturn(resolvedContributions.series, totalValue, { incompleteFlows: flowsIncomplete })
    : null

  // Combined net worth: Atlas Core NAV plus the manually-entered retirement accounts (Sun Life
  // HK MPF, Australian Retirement Trust super — see app/retirement/page.tsx). NOT an Atlas/SBR
  // merge — those two governed books stay isolated per the constitution's own principle; this
  // combines Atlas with accounts that were never inside any governed book to begin with.
  const retirementSgd = retirementAccounts.reduce(
    (s, a) => s + convertRetirementToSgd(a.balance, a.currency, hkdSgdRate, audSgdRate), 0,
  )
  const combinedNetWorthSgd = totalValue + retirementSgd
  const hasBalance = totalValue > 0
  const valueChange = historyPoints.length >= 2
    ? historyPoints[historyPoints.length - 1].value - historyPoints[historyPoints.length - 2].value
    : null

  // Economic-sleeve view (identity over ticker): alternate exchange lines of a governed
  // instrument (EQQQ→EQAC, SEMI→SMH) hold in place while the governed line accumulates
  // toward the remainder of the sleeve target, and §3 hard thresholds judge the sleeve's
  // COMBINED weight — a second line of the same ISIN can never read as its own drift.
  const preSleeve = holdings.map((h) => ({
    ticker: h.ticker,
    actualPct: totalValue > 0 ? ((h.snapshots[0]?.value ?? 0) / totalValue) * 100 : 0,
    targetPct: h.targetPct,
  }))
  // Atlas scope is unconditional here: Dashboard hands an SBR book to SbrDashboard and
  // returns before getDashboardData is ever called.
  const effTargetMap = new Map(applyEconomicSleeves(preSleeve, "atlas-core").map((p) => [p.ticker, p.targetPct]))
  const sleeveActualMap = new Map<string, number>()
  for (const p of preSleeve) {
    const key = economicSleeveTicker(p.ticker, "atlas-core")
    sleeveActualMap.set(key, (sleeveActualMap.get(key) ?? 0) + p.actualPct)
  }
  // Judged from ATLAS_SPEC, so an unheld sleeve is still measured against its floor and a
  // sleeve whose key is not any row's ticker still gets its hard band applied.
  const sleeveVerdicts = judgeAtlasSleeves(preSleeve)

  const positions = holdings.map((h) => {
    const value = h.snapshots[0]?.value ?? 0
    const actualPct = totalValue > 0 ? (value / totalValue) * 100 : 0
    const sleeveKey = economicSleeveTicker(h.ticker, "atlas-core")
    const effTarget = effTargetMap.get(h.ticker) ?? h.targetPct
    const driftPct = actualPct - effTarget
    const absDrift = Math.abs(driftPct)
    // The sleeve's verdict, computed from ATLAS_SPEC rather than from whichever row happens
    // to be named after the sleeve. The `h.ticker === sleeveKey` test this replaces could only
    // ever find a hard band through a row carrying the sleeve's own name — which the
    // semiconductor sleeve does not have, since it is SMHLN and its instrument is SMH.
    // Bitcoin's halving-cycle cap is resolved inside the verdict, so this row can never
    // disagree with the compliance page.
    const verdict = sleeveVerdicts.get(sleeveKey)
    const liveHardCapPct = verdict ? verdict.hardCapPct : h.hardCapPct
    const isHardDrift = totalValue > 0 && (verdict?.isHard ?? false)
    const isSoftDrift = totalValue > 0 && !isHardDrift && (verdict ? verdict.isSoft : absDrift > h.toleranceBand)
    const status: ActionStatus = isHardDrift ? "hard" : isSoftDrift ? "soft" : "healthy"
    const latestPrice = h.snapshots[0]?.price ?? 0
    const prevPrice = h.snapshots[1]?.price ?? 0
    const priceChangePct = prevPrice > 0 ? ((latestPrice - prevPrice) / prevPrice) * 100 : null
    const priceHistory = [...h.snapshots].reverse().map(s => s.price).filter(p => p > 0)
    const latestSnapshot = h.snapshots[0]
    const cb = avgCost[h.ticker]
    // IBKR's open-position report is authoritative for live cost basis and unrealised P/L.
    // Reconstructing from the full trade table can double-count re-imported or partial history,
    // so the trade ledger is used only when the latest IBKR snapshot omitted these fields.
    const valuation = openPositionValuation({value,units:latestSnapshot?.units??0,snapshotCostBasis:latestSnapshot?.costBasis,snapshotUnrealizedPnl:latestSnapshot?.unrealizedPnl,reconstructedCostBasis:cb?.sgd,reconstructedAveragePrice:cb&&cb.units>0?cb.usd/cb.units:null,reportingFxRate:usdSgdRate,costBasisAsOf:latestSnapshot?.costBasisAsOf,costBasisSource:latestSnapshot?.costBasisSource,costBasisFxRate:latestSnapshot?.costBasisFxRate})
    return { ticker: h.ticker, name: h.name, color: CORE_DEFAULTS[h.ticker]?.color ?? h.color, value, actualPct, targetPct: effTarget, driftPct, status, hardCapPct: liveHardCapPct, hardFloorPct: verdict?.hardFloorPct ?? null, toleranceBand: h.toleranceBand, latestPrice, priceChangePct, priceHistory, avgCostUsd:valuation.averagePriceInstrumentCurrency, costBasisSgd:valuation.costBasis??0, unrealisedSgd:valuation.reconciles?valuation.unrealizedPnl:null, unrealisedPct:valuation.reconciles?valuation.unrealizedReturnPct:null, valuationSource:valuation.source, valuationReconciles:valuation.reconciles, valuationStale:valuation.costBasisStale, fxEffectSgd:valuation.reconciles?valuation.fxEffectSgd:null, priceReturnSgd:valuation.reconciles?valuation.priceReturnSgd:null, units: h.snapshots[0]?.units ?? 0 }
  })

  // Bitcoin sleeve consolidation — BTC in run-off, IBIT is accumulation vehicle
  {
    const btcPos = positions.find(p => p.ticker === "BTC")
    const ibitPos = positions.find(p => p.ticker === "IBIT")
    if (btcPos && ibitPos && totalValue > 0) {
      const sleevePct = btcPos.actualPct + ibitPos.actualPct
      // HARD_THRESHOLDS has no "IBIT" key (it's keyed by ATLAS_SPEC.funds tickers), so this
      // always fell through to the literal 8 fallback regardless of cycle phase — the exact
      // disguised-static-cap bug Article II's halving-cycle overlay is meant to prevent.
      const sleeveCap = getBitcoinSleeveHardCap("atlas-core")
      btcPos.targetPct = btcPos.actualPct; btcPos.driftPct = 0; btcPos.status = "healthy"
      const ibitTarget = Math.max(0, BITCOIN_SLEEVE_TARGET_PCT - btcPos.actualPct)
      const ibitBand = ibitPos.toleranceBand ?? 1
      ibitPos.targetPct = ibitTarget
      ibitPos.driftPct = ibitPos.actualPct - ibitTarget
      ibitPos.status = sleevePct >= sleeveCap ? "hard" : Math.abs(ibitPos.driftPct) > ibitBand ? "soft" : "healthy"
    }
  }

  const order: Record<ActionStatus, number> = { hard: 0, soft: 1, healthy: 2 }
  positions.sort((a, b) => order[a.status] - order[b.status])

  const hardBreaches = positions.filter(p => p.status === "hard").length
  const softBreaches = positions.filter(p => p.status === "soft").length
  const driftAlerts  = hardBreaches + softBreaches
  const maxDrift     = hasBalance ? positions.reduce((max, p) => Math.max(max, Math.abs(p.driftPct)), 0) : 0

  // Newest vs oldest split (lib/freshness-calc.ts: snapshotDateBounds). The display
  // "Prices last updated X days ago" reads the NEWEST snapshot; the health score's
  // snapshotAgeDays reads the OLDEST, so one stale holding still depresses the
  // freshness score. The previous code kept the minimum in a variable called
  // latestSnapshotDate and rendered it as the last-update date.
  const { latest: latestSnapshotDate, oldest: oldestSnapshotDate } = snapshotDateBounds(
    holdings.filter((h) => (h.snapshots[0]?.value ?? 0) > 0).map((h) => h.snapshots[0]?.date),
  )
  const daysSinceUpdate = latestSnapshotDate
    ? Math.floor((Date.now() - new Date(latestSnapshotDate).getTime()) / 86_400_000)
    : null

  const [activeRules, totalRules] = await Promise.all([
    db.governanceRule.count({ where: { active: true } }),
    db.governanceRule.count(),
  ])
  // Health judges the OLDEST holding's snapshot (conservative): a stale holding
  // must still depress the freshness score even when another holding synced today.
  const snapshotAgeDays = oldestSnapshotDate
    ? Math.floor((Date.now() - new Date(oldestSnapshotDate).getTime()) / 86_400_000)
    : 999
  const refreshedLt = await refreshedLookThroughData()
  const lookThrough = computeLookThrough(positions,new Date(),refreshedLt.updatedAt,refreshedLt.weights)
  const companyHardBreaches = lookThrough.companies.filter(c => c.status === "breach").length
  const sectorHardBreaches  = lookThrough.sectors.filter(s => s.status === "breach").length
  const health = computePortfolioHealth({ hardBreaches, softBreaches, maxDrift, companyHardBreaches, sectorHardBreaches, activeRules, totalRules, snapshotAgeDays })

  // Owner plan settings are USD (Art. III: US$3,000/month + US$20,000 January; reporting is SGD).
  // The raw USD values stay as-is for the DCA routing below, which displays in USD —
  // only the projection inputs are converted, once, here.
  const monthlyContribution = user?.monthlyContribution ?? DEFAULT_MONTHLY
  const annualLumpSum = user?.annualLumpSum ?? DEFAULT_ANNUAL_LUMP_SUM
  const contributionGrowthRate = user?.contributionGrowthRate ?? DEFAULT_GROWTH_RATE
  const riskFreeRate = user?.riskFreeRate ?? DEFAULT_RISK_FREE_RATE

  // Growth-rate assumption blended from the portfolio's ACTUAL current holdings (post
  // Bitcoin-sleeve merge) — single source shared with the Forecast page, so this tile and
  // that page can never quote a different rate for the same portfolio.
  const allocMap: Record<string, number> = {}
  for (const p of positions) allocMap[p.ticker] = p.actualPct
  const { rates } = blendedGrowthRates(allocMap, riskFreeRate)

  const yearsTo2045 = Math.max(1, 2045 - new Date().getFullYear())
  // Outside-Atlas RSU vests count as planned contributions (sell-on-vest SOP) — plan
  // currency (USD after tax), same units as the monthly plan and January boost. The
  // award itself never enters NAV, targets or look-through.
  const vestExtras = await vestExtraContributionsForUser(userId)
  // Projection inputs are SGD (lib/forecast.ts contract): convert the USD plan flows
  // at the live rate already fetched above — passing the raw USD amounts understated
  // every future contribution by the USD/SGD rate.
  const planFlows = planFlowsToSgd(monthlyContribution, annualLumpSum, vestExtras, usdSgdRate)
  const base2045 = projectPortfolio(totalValue, planFlows.monthlySgd, planFlows.annualLumpSgd, rates.base, yearsTo2045, contributionGrowthRate, planFlows.extrasSgd)

  const startOfYear = new Date(new Date().getFullYear(), 0, 1)
  const dayOfYear = Math.floor((Date.now() - startOfYear.getTime()) / 86_400_000)
  const monthsElapsed = Math.min(12, Math.max(0, Math.round(dayOfYear / 30.44)))
  const soySnaps = await Promise.all(
    holdings.map((h) => db.snapshot.findFirst({ where: { holdingId: h.id, date: { lt: startOfYear } }, orderBy: { date: "desc" } }))
  )
  const startOfYearValue = soySnaps.reduce((s, snap) => s + (snap?.value ?? 0), 0)
  let targetNow: number | null = null
  if (startOfYearValue > 0 && monthsElapsed > 0) {
    let v = startOfYearValue + planFlows.annualLumpSgd
    const mRate = rates.base / 12
    for (let m = 0; m < monthsElapsed; m++) v = v * (1 + mRate) + planFlows.monthlySgd
    targetNow = v
  }
  const onTrackPct = targetNow && targetNow > 0 ? (totalValue / targetNow) * 100 : null

  // Contribution countdown — anchored to the Singapore calendar day (see lib/sgt-date).
  const today = sgtToday()
  const todayMidnight = sgtDateOnly(today)
  const day15ThisMonth = new Date(today.y, today.m, 15)
  const nextContribution = todayMidnight < day15ThisMonth
    ? day15ThisMonth
    : new Date(today.y, today.m + 1, 15)
  const daysToContribution = Math.ceil((nextContribution.getTime() - todayMidnight.getTime()) / 86_400_000)
  const nextContributionLabel = nextContribution.toLocaleDateString("en-GB", { day: "numeric", month: "short" })

  // economicSleeveTicker, not a literal ticker match: CORE_TICKERS holds sleeve identifiers
  // (SMHLN, ...), and the semiconductor sleeve's actual instrument row is SMH, not SMHLN — a
  // raw `CORE_TICKERS.includes(h.ticker)` silently drops it (and drops an aggregated bitcoin
  // row, ticker "BTC", the same way, since neither string is a key CORE_TICKERS carries).
  const donutData = holdings.filter(h=>CORE_TICKERS.includes(economicSleeveTicker(h.ticker,"atlas-core"))).map((h) => {
    const value = h.snapshots[0]?.value ?? 0
    const actualPct = totalValue > 0 ? (value / totalValue) * 100 : 0
    return { ticker: h.ticker, name: h.name, actualPct, targetPct: h.targetPct, color: CORE_DEFAULTS[h.ticker]?.color ?? h.color, value }
  }).sort((a, b) => b.actualPct - a.actualPct)

  // Surface ONE slice per economic sleeve (identity over ticker) — Bitcoin (BTC+IBIT+GBTC)
  // and the alternate exchange lines EQQQ→EQAC / SEMI→SMH. Instrument history stays
  // separate in Activity; this is a display grouping only.
  {
    const SLEEVE_SLICES: Record<string, { name: string; target: number }> = {
      BTC:  { name: "Bitcoin sleeve · IBIT target", target: BITCOIN_SLEEVE_TARGET_PCT },
      EQAC: { name: "EQAC sleeve · EQAC + EQQQ (retiring, v11)", target: TICKER_TARGETS["EQAC"] ?? 0 },
      SMH:  { name: "SMH sleeve · SMH + SEMI",      target: TICKER_TARGETS["SMH"] ?? 13.1 },
    }
    for (const [key, meta] of Object.entries(SLEEVE_SLICES)) {
      const members = donutData.filter((d) => economicSleeveTicker(d.ticker, "atlas-core") === key)
      if (members.length < 2) continue
      const merged = {
        ticker: key, name: meta.name,
        actualPct: members.reduce((sum, row) => sum + row.actualPct, 0), targetPct: meta.target,
        color: members[0].color, value: members.reduce((sum, row) => sum + row.value, 0),
      }
      const rest = donutData.filter((d) => economicSleeveTicker(d.ticker, "atlas-core") !== key)
      rest.push(merged)
      rest.sort((a, b) => b.actualPct - a.actualPct)
      donutData.length = 0
      donutData.push(...rest)
    }
  }

  const moveInputs: PositionInput[] = positions.map(p => ({
    ticker: p.ticker, name: p.name, color: p.color, value: p.value,
    actualPct: p.actualPct, targetPct: p.targetPct,
    hardCapPct: p.hardCapPct ?? null, toleranceBand: p.toleranceBand ?? 2.5,
    latestPrice: p.latestPrice ?? 0,
  }))

  // Determine current Bitcoin cycle phase for UI display
  const btcCyclePhase = getBitcoinCyclePhase(new Date())

  // Render budget (lib/render-budget.ts): cached NAV (DB snapshots, fetched
  // above) renders first; only the live-price overlay is deadline-bound.
  // Each Finnhub fetch is already bounded at 8s, but a slow Finnhub + a slow
  // Yahoo together could still hold first paint — so the whole live-price
  // step shares one 20s budget and degrades to a stale-marked snapshot
  // instead of holding the page. Live prices are refreshed client-side
  // afterwards via RefreshPricesButton; nothing here blocks on them.
  const [marketSnapshot, recentExecutions] = await Promise.all([
    withDeadline(getLiveMarketPositions(), DASHBOARD_RENDER_BUDGET_MS, {
      positions: {}, asOf: new Date().toISOString(), stale: true, liveTickers: [],
      note: "Live market fetch exceeded the render budget — showing last verified figures.",
    }),
    getRecentExecutions(userId, 1),
  ])

  const ltBreach = worstLookThroughBreach(lookThrough)
  const lookThroughBreach = ltBreach
    ? {
        label: ltBreach.label, pct: ltBreach.pct, hard: ltBreach.hard,
        trimTicker: largestContributor(ltBreach.key, lookThrough.companies.some(c => c.key === ltBreach.key) ? "company" : "sector", positions),
      }
    : undefined

  let portfolioDrawdownPct: number | undefined
  if (historyPoints.length >= 2) {
    let peakIdx = 0
    for (let i = 1; i < historyPoints.length; i++) if (historyPoints[i].value > historyPoints[peakIdx].value) peakIdx = i
    const peak = historyPoints[peakIdx].value
    const current = historyPoints[historyPoints.length - 1].value
    if (peak > 0 && current < peak) portfolioDrawdownPct = ((current - peak) / peak) * 100
  }

  // A look-through exposure over its soft cap but under its hard cap → Step-4 "review, don't
  // sell" warning (non-terminal). Kept distinct from the hard breach, which is a Step-1 trim.
  const ltApproach = worstLookThroughApproach(lookThrough)
  const lookThroughSoftWarning = ltApproach
    ? { label: ltApproach.label, pct: ltApproach.pct, soft: ltApproach.soft }
    : undefined

  // Art. III: Decision Ladder
  const ladder = computeLadder(moveInputs, totalValue, {
    market: marketSnapshot.positions,
    lookThroughHardBreach: lookThroughBreach,
    lookThroughEvaluated: true,
    lookThroughSoftWarning,
    portfolioDrawdownPct,
  })

  // Market-aware DCA for holdings table thisMonth column
  const dcaPlan = computeMarketAwareDca(moveInputs, monthlyContribution, { market: marketSnapshot.positions, lookThroughBreach })
  const dcaByTicker = new Map(dcaPlan.allocations.map((a) => [a.ticker, { amount: a.amount, tag: a.tag, reason: a.reason }]))
  const holdingsRows = positions.map((p) => ({
    ticker: p.ticker, name: p.name, color: p.color, units: p.units, value: p.value,
    latestPrice: p.latestPrice ?? 0, priceChangePct: p.priceChangePct, priceHistory: p.priceHistory,
    avgCostUsd: p.avgCostUsd, unrealisedSgd: p.unrealisedSgd, unrealisedPct: p.unrealisedPct,
    actualPct: p.actualPct, targetPct: p.targetPct, toleranceBand: p.toleranceBand ?? 2.5,
    hardCapPct: p.hardCapPct ?? null, hardFloorPct: p.hardFloorPct ?? null, status: p.status,
    thisMonth: dcaByTicker.get(p.ticker) ?? null,
    aggregate: false as boolean,
    // The instruments a synthetic sleeve row is made of. Empty for a real instrument row,
    // which IS its own single position.
    parts: undefined as Array<{ ticker: string; units: number; value: number }> | undefined,
    valuationStale: p.valuationStale,
  }))

  // Collapse Bitcoin instruments into one economic sleeve. Instrument history remains
  // separate in storage; the aggregate is reconciled only when every positive row has basis.
  // not, so the row is flagged `aggregate` and the table renders "—" for those cells.
  {
    const bitcoinRows = holdingsRows.filter((r) => ["BTC", "IBIT", "GBTC"].includes(r.ticker))
    if (bitcoinRows.length > 1) {
      const value = bitcoinRows.reduce((sum,r)=>sum+r.value,0)
      const reconciled = bitcoinRows.filter(r=>r.value>0).every(r=>r.unrealisedSgd!==null)
      const unrealisedSgd = reconciled ? bitcoinRows.reduce((sum,r)=>sum+(r.unrealisedSgd ?? 0),0) : null
      const costBasis = reconciled ? bitcoinRows.reduce((sum,r)=>sum+r.value-(r.unrealisedSgd ?? 0),0) : 0
      const unrealisedPct = unrealisedSgd !== null && costBasis > 0 ? (unrealisedSgd / costBasis) * 100 : null
      const sleevePct = bitcoinRows.reduce((sum,r)=>sum+r.actualPct,0)
      const cap = getBitcoinSleeveHardCap("atlas-core")
      // Inclusive (>=) — matches evaluateGovernance/evaluateFundLimits (lib/governance-engine.ts).
      const status: ActionStatus = sleevePct >= cap ? "hard" : Math.abs(sleevePct - BITCOIN_SLEEVE_TARGET_PCT) > 1 ? "soft" : "healthy"
      const sleeve = {
        ticker: "BTC", name: `Bitcoin sleeve · ${bitcoinRows.map(r=>r.ticker).join(" + ")}`, color: bitcoinRows[0].color,
        units: 0, value, latestPrice: 0, priceChangePct: null, priceHistory: [] as number[],
        avgCostUsd: null as number | null, unrealisedSgd, unrealisedPct,
        actualPct: sleevePct, targetPct: BITCOIN_SLEEVE_TARGET_PCT, toleranceBand: 1,
        hardCapPct: cap, hardFloorPct: sleeveVerdicts.get("IBIT")?.hardFloorPct ?? null, status,
        thisMonth: dcaByTicker.get("IBIT") ?? dcaByTicker.get("BTC") ?? null,
        aggregate: true as boolean,
        // Carry the constituents so the ledger can still show a live share count and share
        // price per instrument. The sleeve has neither — see SleeveParts.
        parts: bitcoinRows.filter((r) => r.units > 0 && r.value > 0).map((r) => ({ ticker: r.ticker, units: r.units, value: r.value })),
        valuationStale: reconciled ? bitcoinRows.some(r => r.valuationStale) : false,
      }
      const rest = holdingsRows.filter((r) => !["BTC", "IBIT", "GBTC"].includes(r.ticker))
      rest.push(sleeve)
      const ord: Record<ActionStatus, number> = { hard: 0, soft: 1, healthy: 2 }
      rest.sort((a, b) => ord[a.status] - ord[b.status])
      holdingsRows.length = 0
      holdingsRows.push(...rest)
    }
  }

  const usSitedValueUsd = usdSgdRate > 0
    ? positions.filter(p => isActuallyUsSited(p.ticker)).reduce((s, p) => s + p.value / usdSgdRate, 0)
    : 0
  const totalValueUsdForGov = usdSgdRate > 0 ? totalValue / usdSgdRate : undefined
  const outOfScopeTickers = positions.filter((p) => p.value > 0 && !isInScope(p.ticker)).map((p) => p.ticker.toUpperCase())
  const govAlignment = evaluateGovernance({ positions, bufferPct: 0, lookThrough, usSitedValueUsd, totalValueUsd: totalValueUsdForGov, externalReserveSgd: user?.externalReserveSgd ?? null })

  const dealingWindow = dealingWindowStatus(today)

  const updateHoldings = holdings.map((h) => ({
    id: h.id, ticker: h.ticker, name: h.name,
    latestUnits: h.snapshots[0]?.units ?? 0, latestPrice: h.snapshots[0]?.price ?? 0,
  }))

  return {
    totalValue, hasBalance, positions, holdingsRows, driftAlerts, maxDrift,
    activeRules, totalRules, snapshotAgeDays, health, hardBreaches, softBreaches,
    donutData, daysSinceUpdate, latestSnapshotDate: latestSnapshotDate?.toISOString() ?? null,
    base2045, baseRate: rates.base, yearsTo2045, daysToContribution, nextContributionLabel, historyPoints,
    valueChange, monthlyContribution, annualLumpSum, usdSgdRate, fxInfo, onTrackPct,
    marketStale: marketSnapshot.stale,
    govAlignment, outOfScopeTickers, updateHoldings,
    ladder, dealingWindow,
    lastDone: recentExecutions[0] ?? null,
    cashBankBalance: cashBank?.balance ?? 0,
    btcCyclePhase,
    sinceInceptionReturn,
    sinceInceptionTotal,
    sinceInceptionIncomplete: flowsIncomplete,
    retirementSgd,
    combinedNetWorthSgd,
    hasRetirementAccounts: retirementAccounts.length > 0,
  }
}

/**
 * Share count / share price for a synthetic SLEEVE row in the target ledger.
 *
 * The Bitcoin sleeve is one economic position held through two different funds — the Grayscale
 * trust in run-off and IBIT accumulating — so it genuinely has no single share count and no
 * single share price. Printing "—" was truthful about the sleeve but read as missing data, and
 * the underlying figures were never missing: each constituent has its own live price. Show
 * those, labelled, rather than summarising them away or inventing a blended number by dividing
 * a combined value by a meaningless sum of two funds' units.
 *
 * Per-unit price is derived as value/units, exactly as the instrument rows in this table do
 * (and for the same reason — see lib/unit-price.ts: Snapshot.price carries no currency
 * guarantee, while value is always SGD).
 */
function SleeveParts({ parts, field }: { parts: Array<{ ticker: string; units: number; value: number }>; field: "units" | "price" }) {
  return (
    <div className="sleeve-parts">
      {parts.map((p) => (
        <div key={p.ticker}>
          <span>{field === "units" ? p.units.toLocaleString("en-SG", { maximumFractionDigits: 4 }) : formatCurrency(p.value / p.units, "SGD")}</span>
          <small>{p.ticker}</small>
        </div>
      ))}
    </div>
  )
}

export default async function Dashboard() {
  const session = await getSession()
  if (!session) redirect("/login")

  const active = await activePortfolioContext(session)
  if (active.constitutionId === "silicon-brick-road") {
    return <SbrDashboard userId={active.owner.id} name={session.name} isAdmin={session.role === "admin"} canMutateOwner={session.role === "admin" || session.userId === active.owner.id} />
  }

  const d = await getDashboardData(active.owner.id)
  const canMutateOwner = session.role === "admin" || session.userId === active.owner.id
  const nextPlan = await computeNextMovePlan(active.owner.id, "atlas-core")

  const costedRows = d.holdingsRows.filter((p) => p.unrealisedSgd !== null)
  const totalCostBasis = costedRows.reduce((sum, p) => sum + p.value - (p.unrealisedSgd ?? 0), 0)
  const costedMarketValue = costedRows.reduce((sum,p)=>sum+p.value,0)
  const valuationComplete = d.holdingsRows.filter(p=>p.value>0).every(p=>p.unrealisedSgd!==null)
  const totalUnrealised = totalCostBasis > 0 && valuationComplete ? costedMarketValue - totalCostBasis : null
  const totalReturnPct = totalCostBasis > 0 && totalUnrealised !== null ? (totalUnrealised / totalCostBasis) * 100 : null
  // Distinct from "Needs reconciliation" (costBasis missing entirely): this is present but
  // hasn't been re-confirmed against IBKR in a while — a plain price refresh carries it
  // forward unchanged (see upsertSnapshotToday), so it can go quietly stale without ever
  // becoming null.
  const costBasisStale = d.holdingsRows.some(p => p.value > 0 && p.valuationStale)

  return (
  <Shell title="Cockpit" subtitle={`Atlas Core — Constitution v${ATLAS_CORE.version}`} userName={session.name} isAdmin={session.role === "admin"}>

    {/* Toolbar — ONE uniform plate grid (.cockpit-toolbar): the two action
        buttons and the two status badges are four equal cells (2×2 on
        phones, 1×4 on desktop), same width, same height, same radius and
        same baseline. The old flex-wrap row sized each plate to its own
        content, so the row was ragged and the first button's label clipped. */}
    <div className="cockpit-toolbar cockpit-enter cockpit-enter-d1">
      {screenshotMode ? <a className="deck-button-refresh" href="/portfolio#shadow">v{draftVersion} · Shadow</a> : <RefreshPricesButton />}
      <PortfolioUpdateButton label={screenshotMode ? "Upload screenshot" : "Closing Refresh"} disableIbkr={screenshotMode} defaultMode={screenshotMode ? "screenshot" : "ibkr"} holdings={d.updateHoldings} />
      <BitcoinCycleBadge phase={d.btcCyclePhase} scope="atlas-core" />
      {/* Same card type as the cycle badge beside it (.cycle-badge) — this used to be either a
          solid-fill StatusChip pill or a plain bordered span, two more shapes in a row that
          already had two different button styles. */}
      {d.dealingWindow.isOpen ? (
        <div className="cycle-badge is-bull">
          <span className="dot" aria-hidden="true" />
          <div>
            <p>Dealing window open</p>
            <p>Closes {d.dealingWindow.windowClosesLabel}.</p>
          </div>
        </div>
      ) : d.dealingWindow.daysUntilOpen !== null && (
        <div className="cycle-badge is-normal">
          <span className="dot" aria-hidden="true" />
          <div>
            <p>Window opens in {d.dealingWindow.daysUntilOpen}d</p>
            <p>Closed until then.</p>
          </div>
        </div>
      )}
    </div>

    {/* Stale data warning — semantic tokens (danger ≥7d, warning 3–6d) so the banner
        re-skins with the theme instead of hardcoding the red/amber palette. */}
    {d.hasBalance && d.daysSinceUpdate !== null && d.daysSinceUpdate >= 3 && (
      <a href="/portfolio" className={`mb-6 flex items-center gap-3 rounded-xl border border-l-4 px-5 py-3 transition-colors group ${
        d.daysSinceUpdate >= 7
          ? "border-danger/30 border-l-danger bg-danger/[0.07] hover:bg-danger/[0.11]"
          : "border-warning/30 border-l-warning bg-warning/[0.07] hover:bg-warning/[0.11]"
      }`}>
        <Activity className={`h-4 w-4 shrink-0 ${d.daysSinceUpdate >= 7 ? "text-danger" : "text-warning"}`} />
        <p className={`type-caption flex-1 ${d.daysSinceUpdate >= 7 ? "text-danger" : "text-warning"}`}>
          <span className="font-bold">Prices last updated {d.daysSinceUpdate} day{d.daysSinceUpdate !== 1 ? "s" : ""} ago</span>
          {d.latestSnapshotDate && ` · ${new Date(d.latestSnapshotDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`}
          {d.daysSinceUpdate >= 7 ? " — portfolio values may be significantly out of date." : ""}
        </p>
        <span className={`shrink-0 type-caption font-semibold transition-colors ${d.daysSinceUpdate >= 7 ? "text-danger/70 group-hover:text-danger" : "text-warning/70 group-hover:text-warning"}`}>
          Update now →
        </span>
      </a>
    )}

    {/* FX rate provenance — a hardcoded fallback rate is never presented as live.
        When Finnhub, Yahoo and er-api are all down, NAV in SGD is indicative. */}
    {d.fxInfo.stale && (
      <div className="mb-6 flex items-center gap-3 rounded-xl border border-l-4 border-warning/30 border-l-warning bg-warning/[0.07] px-5 py-3" role="alert">
        <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
        <p className="type-caption flex-1 text-warning">
          <span className="font-bold">USD/SGD rate is stale — using fallback {d.fxInfo.rate.toFixed(2)}</span>
          {d.fxInfo.fallbackSince && ` since ${new Date(d.fxInfo.fallbackSince).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`}
          {d.fxInfo.fallbackAgeHours !== null && d.fxInfo.fallbackAgeHours >= 24 ? " (over 24 hours — check the live sources)." : "."}
          {" "}Portfolio values in SGD are indicative until a live rate returns.
        </p>
      </div>
    )}

    {/* Out-of-scope holding alert — warning tokens */}
    {d.hasBalance && d.outOfScopeTickers.length > 0 && (
      <a href="/portfolio" className="mb-6 flex items-center gap-4 rounded-xl border border-l-4 border-warning/40 border-l-warning bg-warning/10 px-5 py-3.5 hover:bg-warning/[0.14] transition-colors group">
        <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
        <div className="flex-1">
          <p className="type-sub text-warning">
            {d.outOfScopeTickers.join(", ")} {d.outOfScopeTickers.length > 1 ? "are" : "is"} held but not in your plan
          </p>
          <p className="type-caption text-warning/80 mt-0.5">
            Follow the migration: retain IBIT, keep each legacy row and cost basis intact, and use replacement cash only after IBKR confirms settlement.
          </p>
        </div>
        <span className="shrink-0 type-caption font-semibold text-warning/70 group-hover:text-warning transition-colors">Review →</span>
      </a>
    )}

    {/* ── ATLAS FLIGHT DECK — portfolio first, governance second ───────
        v3 "Constitution Ink": ink hero, gold kicker with the constitution's
        26px gold rule, serif headline and oversized serif total.
        BUG FIX (17 Nov): the FX line used to sit INSIDE .atlas-freshness as
        a nowrap flex item beside the snapshot text and ran across the hero
        total at ~390px. It now has its own full-width row (.atlas-fx-line)
        under the head, and the snapshot line wraps on its own. */}
    <section className="atlas-flightdeck mb-6 overflow-hidden rounded-[14px] border border-[var(--deck-line)]/20">
      <div className="atlas-flightdeck-head">
        {/* Cockpit entrance (Part 2): kicker rule draws + head rises first,
            snapshot line follows, FX line after it — see .cockpit-enter in
            app/globals.css. Pure CSS on server-rendered content: no data
            is gated behind the animation. */}
        <div className="cockpit-enter cockpit-enter-d1">
          <p className="atlas-kicker enter-rule">ATLAS CORE · LIVE PORTFOLIO POSITION</p>
          <h2>Where we are now.</h2>
          <p>Performance, ownership and the next constitution-permitted action in one view.</p>
        </div>
        <div className="atlas-freshness cockpit-enter cockpit-enter-d2">
          <span className={`atlas-freshness-dot ${d.daysSinceUpdate !== null && d.daysSinceUpdate > 3 ? "warn" : ""}`} aria-hidden="true" />
          <span>
            {d.daysSinceUpdate === null
              ? "Awaiting first sync"
              : `${screenshotMode ? "Saved" : "IBKR"} snapshot · ${d.daysSinceUpdate === 0 ? "today" : `${d.daysSinceUpdate}d old`}${
                  d.latestSnapshotDate ? ` · ${new Date(d.latestSnapshotDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""
                }`}
          </span>
        </div>
        {/* FX rate provenance — its own row, never beside the snapshot text
            and never over the hero total. A hardcoded fallback rate is never
            presented as live: when Finnhub, Yahoo and er-api are all down,
            NAV in SGD is indicative. */}
        <div className="atlas-fx-line cockpit-enter cockpit-enter-d2" role="note">
          <span>USD/SGD</span>
          <b>{d.fxInfo.rate.toFixed(4)}</b>
          {d.fxInfo.stale ? (
            <span className="atlas-fx-stale">STALE fallback</span>
          ) : (
            <span className="atlas-fx-live">live ({d.fxInfo.source})</span>
          )}
          {d.fxInfo.asOf ? <span>· {new Date(d.fxInfo.asOf).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span> : null}
        </div>
      </div>

      <div className="atlas-flightdeck-grid">
        <div className="atlas-value-bay cockpit-enter cockpit-enter-d3">
          <p className="atlas-kicker">TOTAL PORTFOLIO VALUE</p>
          {/* Hero total counts up after the bay lands (delay 250ms) — the
              number resolves as its bay arrives, not before it. */}
          <strong className="atlas-total"><AnimatedNumber value={d.totalValue} currency="SGD" delay={250} /></strong>
          <div className="atlas-value-stats">
            <div><span>Cost basis</span><b>{valuationComplete && totalCostBasis > 0 ? formatCurrency(totalCostBasis, "SGD") : <Link href="/portfolio#reconcile" className="underline decoration-dotted underline-offset-2">Reconcile now →</Link>}</b>{valuationComplete && costBasisStale && <em className="block type-caption font-normal not-italic text-muted-foreground mt-0.5">Not confirmed via IBKR in {COST_BASIS_STALE_DAYS}+ days — <Link href="/portfolio#reconcile" className="underline decoration-dotted underline-offset-2">reconcile</Link></em>}</div>
            <div><span>Unrealised P&amp;L</span><b className={totalUnrealised !== null && totalUnrealised < 0 ? "down" : "up"}>{totalUnrealised === null ? "—" : `${totalUnrealised >= 0 ? "+" : "−"}${formatCurrency(Math.abs(totalUnrealised), "SGD")}`}</b></div>
            <div><span>Unrealised return</span><b className={totalReturnPct !== null && totalReturnPct < 0 ? "down" : "up"}>{totalReturnPct === null ? <Link href="/portfolio#reconcile" className="underline decoration-dotted underline-offset-2">Reconcile now →</Link> : `${totalReturnPct >= 0 ? "+" : ""}${totalReturnPct.toFixed(1)}%`}</b></div>
          </div>
        </div>

        <div className="atlas-chart-bay cockpit-enter cockpit-enter-d4">
          <div className="atlas-panel-title"><div><span>PERFORMANCE</span><b>Portfolio value history</b></div>{d.valueChange !== null && <strong className={d.valueChange >= 0 ? "up" : "down"}>{d.valueChange >= 0 ? "+" : "−"}{formatCurrency(Math.abs(d.valueChange), "SGD")}</strong>}</div>
          {d.historyPoints.length >= 2 ? <PortfolioHistoryChart data={d.historyPoints} /> : <div className="atlas-empty-chart"><Activity /><span>Performance history will appear after two complete portfolio snapshots.</span></div>}
        </div>

        <Link href="/portfolio" className="atlas-orbit-bay cockpit-enter cockpit-enter-d5">
          <div className="atlas-panel-title"><div><span>POSITION</span><b>Actual versus target</b></div><em>Open portfolio →</em></div>
          <AllocationDonut data={d.donutData} totalValue={d.totalValue} currency="SGD" />
        </Link>
      </div>

      <div className="atlas-flightdeck-foot cockpit-enter cockpit-enter-d6">
        <div><span>2045 base case</span><b>{d.base2045 >= 1_000_000 ? `S$${(d.base2045 / 1_000_000).toFixed(1)}M` : `S$${(d.base2045 / 1_000).toFixed(0)}K`}</b></div>
        {/* Cash-flow-adjusted (XIRR) since-inception return — measured, not assumed.
            Annualised only once the flows span a year; under a year the honest figure is
            the total return, so the tile shows that (no "/yr"). "—" when the flow series
            is known incomplete (transfer-in sales with no recorded buys) or there is
            nothing to solve against. */}
        <div><span>Since inception</span><b>{d.sinceInceptionReturn != null
          ? `${d.sinceInceptionReturn >= 0 ? "+" : ""}${(d.sinceInceptionReturn * 100).toFixed(1)}%/yr`
          : d.sinceInceptionTotal != null
            ? `${d.sinceInceptionTotal >= 0 ? "+" : ""}${(d.sinceInceptionTotal * 100).toFixed(1)}% total`
            : "—"}</b></div>
        {/* Atlas NAV + retirement accounts (HK MPF, AU super) — NOT an Atlas/SBR merge, those
            stay isolated. Only shown once a retirement account is actually recorded. */}
        {d.hasRetirementAccounts && (
          <div><span>Combined net worth</span><b>{formatCurrency(d.combinedNetWorthSgd, "SGD")}</b></div>
        )}
      </div>
      {d.sinceInceptionIncomplete && (
        <p className="cockpit-enter cockpit-enter-d6 text-xs text-muted-foreground mt-2">Since-inception return withheld: the trade log shows sales of units that were never bought, so some holdings arrived by transfer and the contribution history is incomplete. Record the transfer-ins and the rate will compute.</p>
      )}
    </section>

    <div className="grid gap-6">
      <div className="space-y-6 min-w-0 reveal-stack">

        {/* ── TARGET POSITION LEDGER — promoted directly under the hero: this + the hero
            above IS "portfolio target holdings and performance visible at first glance." ── */}
        <section className="deck-ledger" aria-labelledby="atlas-ledger-title"><div className="deck-ledger-head"><div><span>TARGET POSITION LEDGER</span><h2 id="atlas-ledger-title">Current target holdings</h2><p>Closed and migrating instruments remain in Activity, not in this target view.</p></div><Link href="/portfolio">Open history and activity →</Link></div><div className="deck-ledger-scroll"><table data-responsive="holdings"><thead><tr><th>Asset</th><th>Allocation</th><th>Position in band</th><th>Units</th><th>Current price</th><th>Market value</th><th>Cost basis</th><th>Unrealised P/L</th></tr></thead><tbody>{d.holdingsRows.filter(row=>CORE_TICKERS.includes(economicSleeveTicker(row.ticker,"atlas-core"))).map(row=>{const basis=row.unrealisedSgd===null?null:row.value-row.unrealisedSgd;return <tr key={row.ticker}><td data-label="Asset"><b>{row.ticker}</b><small>{row.name}</small></td><td data-label="Allocation">{row.actualPct.toFixed(1)}%</td><td data-label="Position in band"><BandBar actualPct={row.actualPct} targetPct={row.targetPct} toleranceBand={row.toleranceBand} hardCapPct={row.hardCapPct} hardFloorPct={row.hardFloorPct} status={row.status} /></td><td data-label="Units">{row.aggregate?(row.parts?.length?<SleeveParts parts={row.parts} field="units"/>:"—"):row.units.toLocaleString("en-SG",{maximumFractionDigits:4})}</td><td data-label="Current price">{row.aggregate?(row.parts?.length?<SleeveParts parts={row.parts} field="price"/>:"—"):(!(row.units>0&&row.value>0)?"—":formatCurrency(row.value/row.units,"SGD"))}</td><td data-label="Market value"><b>{formatCurrency(row.value,"SGD")}</b></td><td data-label="Cost basis">{basis===null?<Link href="/portfolio#reconcile" className="underline decoration-dotted underline-offset-2">Reconcile now →</Link>:formatCurrency(basis,"SGD")}</td><td data-label="Unrealised P/L" className={row.unrealisedSgd!==null&&row.unrealisedSgd<0?"down":"up"}>{row.unrealisedSgd===null?"—":`${row.unrealisedSgd>=0?"+":"−"}${formatCurrency(Math.abs(row.unrealisedSgd),"SGD")}`}</td></tr>})}</tbody></table></div></section>

        {/* ── WHAT'S NEXT — a real action card, not a repeat of the hero's command line.
            Replaces the old "WHERE IT STANDS"/"WHY" bands, which only re-stated the ladder
            headline already shown above. This adds what neither did: whole-share count,
            window countdown, and a one-tap log button, built from the exact same
            computeNextMovePlan() the full /next screen uses. ── */}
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
          accent="violet"
        >
          {nextPlan.buyTicker && nextPlan.shares !== null && nextPlan.shares > 0 && (
            <LogExecutionButton
              ticker={nextPlan.buyTicker}
              shares={nextPlan.shares}
              alreadyLogged={nextPlan.alreadyLogged}
              canLog={canMutateOwner}
              accent="violet"
            />
          )}
        </NextMovePreviewCard>

        {/* ── COMPLIANCE STATUS ─────────────────────────────────────── */}
        {/* Governance seal: ring score + per-dimension breakdown, click-through to full compliance page */}
        <GovernanceSeal
          overall={d.health.overall}
          overallLabel={`${d.health.overall >= 80 ? 'Compliant' : d.health.overall >= 60 ? 'Review needed' : 'Action required'} · ${d.snapshotAgeDays <= 1 ? "data current" : `${d.snapshotAgeDays} days old`}`}
          constitutionLabel="ATLAS CORE"
          dimensions={([d.health.structural, d.health.behavioural, d.health.concentration, d.health.freshness] as const).map((dim): SealDimension => ({
            label: dim.label,
            score: dim.score,
            maxScore: dim.label === "Structural" ? 40 : dim.label === "Freshness" ? 10 : 25,
            status: dim.status,
            citation: dim.citation,
          }))}
          href="/compliance"
          hrefLabel="View full status →"
        />

        {/* ── WHAT YOU OWN ─────────────────────────────────────────── */}
        <Link href="/reports" className="group flex items-center gap-3 rounded-[14px] border border-border bg-card/75 px-5 py-4 card-elevated hover:bg-accent/40 hover:border-[var(--deck-accent)]/30 hover:-translate-y-px transition-all">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--deck-accent)]/10 shrink-0">
            <FileBarChart2 className="h-4 w-4 text-[var(--deck-accent)]" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="type-sub">What You Own — Full Report</p>
            <p className="type-caption text-muted-foreground">Look-through · concentration · governance compliance · health scorecard · PDF export</p>
          </div>
          <span className="type-caption font-semibold text-muted-foreground/60 group-hover:text-[var(--deck-accent)] transition-colors shrink-0">Open →</span>
        </Link>

        {/* ── WHERE WE ARE GOING — shrunk to a one-line teaser now that the ledger above
            already shows every current target; this used to repeat the full target list. ── */}
        <Link href="/forecast" className="group flex items-center gap-3 rounded-[14px] border border-border bg-card/75 px-5 py-4 card-elevated hover:bg-accent/40 hover:border-[var(--deck-accent)]/30 hover:-translate-y-px transition-all">
          <div className="flex-1 min-w-0">
            <p className="type-sub">2045 disciplined accumulation</p>
            <p className="type-caption text-muted-foreground">See the 2045 base-case projection →</p>
          </div>
          <span className="type-caption font-semibold text-muted-foreground/60 group-hover:text-[var(--deck-accent)] transition-colors shrink-0">Open forecast →</span>
        </Link>

      </div>

    </div>
  </Shell>
  )
}
