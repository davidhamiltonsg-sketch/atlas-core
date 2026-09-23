import { db } from "@/lib/db"
import { getCashBalanceSgd } from "@/lib/holdings-sync"
import { totalNav } from "@/lib/portfolio-value"
import { foldDuplicateHoldings } from "@/lib/holding-duplicates"
import { applyEconomicSleeves, withDynamicBtcCap, type PositionInput } from "@/lib/next-best-move"
import { computeLadder, type LadderInstruction } from "@/lib/ladder"
import { computeLookThrough, worstLookThroughBreach, worstLookThroughApproach, type LookThroughResult } from "@/lib/look-through"
import { refreshedLookThroughData } from "@/lib/look-through-data"
import { computePortfolioHealth, type PortfolioHealth } from "@/lib/health"
import { evaluateGovernance, type GovAlignment } from "@/lib/governance-status"
import { economicSleeveTicker } from "@/lib/instrument-identity"
import { judgeAtlasSleeves } from "@/lib/atlas-sleeves"
import { isActuallyUsSited } from "@/lib/approved-alternatives"
import { getCachedUsdSgdRate } from "@/lib/fx-cache"
import { CORE_DEFAULTS } from "@/lib/core-holdings"
import { PERIOD_MONTHS, PERIOD_LABEL, formatPeriodLabel, formatGeneratedOn, type ReportPeriod } from "@/lib/reports/pdf-theme"
import { buildPortfolioTimeline } from "@/lib/portfolio-metrics"

export interface AtlasReportPosition {
  ticker: string
  name: string
  color: string
  value: number
  actualPct: number
  targetPct: number
  drift: number
  status: "healthy" | "soft" | "hard"
  hardCapPct: number | null
}

export interface AtlasReportData {
  period: ReportPeriod
  periodLabel: string
  generatedOn: string
  totalValue: number
  periodAgoValue: number | null
  valueChangeAbs: number | null
  valueChangePct: number | null
  positions: AtlasReportPosition[]
  driftAlerts: number
  hardBreaches: number
  softBreaches: number
  maxDrift: number
  health: PortfolioHealth
  governance: GovAlignment
  lookThrough: LookThroughResult
  nextMove: LadderInstruction
}

/**
 * Aggregates everything an Atlas Core periodic report needs, reusing the same engines the
 * live dashboard uses (computeLadder, computeLookThrough, computePortfolioHealth,
 * evaluateGovernance) so the report can never disagree with what the app itself says.
 *
 * Simplification vs. the live dashboard: this does not fetch live market prices (Finnhub),
 * so the ladder recommendation here reflects allocation/drift/concentration/drawdown but not
 * the "near 52-week high, skip this month" market-timing nuance — acceptable for a periodic
 * summary rather than a real-time trading surface.
 */
export async function getAtlasReportData(userId: string, period: ReportPeriod): Promise<AtlasReportData> {
  const [rawHoldings, brokerCashSgd] = await Promise.all([
    db.holding.findMany({
      where: { userId },
      include: { snapshots: { orderBy: { date: "desc" } } },
    }),
    getCashBalanceSgd(userId, "atlas-core"),
  ])

  // Dead rows — no units, no value, and no governed target — are dropped here, mirroring
  // app/page.tsx's getDashboardData / components/sbr/sbr-dashboard.tsx's getSbrData. This
  // page never had that filter, so a fully-closed run-off line (SMH.US zeroed once the §5.6
  // migration completed, VFEM/V/SMGB/GBTC/DBMF/DBMG/FWRA left over from earlier provisioning)
  // sat in the Look-through report's ledger forever at S$0 · 0.00% · 0%. A genuinely-held
  // out-of-plan position (real value) is untouched — only a truly dead row disappears.
  const holdings = foldDuplicateHoldings(rawHoldings)
    .filter((h) => (h.snapshots[0]?.value ?? 0) > 0 || (h.snapshots[0]?.units ?? 0) > 0 || h.targetPct > 0)

  // Settled brokerage cash is part of NAV everywhere else in the app (the cockpit, the
  // Position Ledger, the forecast pages) — this report was the one surface still summing
  // holdings alone, so its headline total silently disagreed with the cockpit's. totalNav is
  // the single shared formula now — see lib/portfolio-value.ts for why.
  const totalValue = totalNav(holdings.reduce((sum, h) => sum + (h.snapshots[0]?.value ?? 0), 0), brokerCashSgd)
  const hasBalance = totalValue > 0

  const rawPositions: PositionInput[] = holdings.map((h) => {
    const value = h.snapshots[0]?.value ?? 0
    const actualPct = totalValue > 0 ? (value / totalValue) * 100 : 0
    return {
      ticker: h.ticker,
      name: h.name,
      color: CORE_DEFAULTS[h.ticker]?.color ?? h.color,
      value,
      actualPct,
      targetPct: h.targetPct,
      hardCapPct: h.hardCapPct,
      toleranceBand: h.toleranceBand,
      latestPrice: h.snapshots[0]?.price ?? 0,
    }
  })
  const sleeved = withDynamicBtcCap(applyEconomicSleeves(rawPositions, "atlas-core"))

  // Thresholds judge the ECONOMIC SLEEVE, not the single row — mirroring app/page.tsx:116-137.
  // Judging rows would flag a permanent phantom HARD breach on the empty BTC run-off line,
  // whose sleeve model deliberately drives target = actual = 0 while its floor is 2%, and
  // that phantom then feeds driftAlerts and deducts 25 points from portfolio health.
  const sleeveActualPct = new Map<string, number>()
  for (const p of sleeved) {
    const key = economicSleeveTicker(p.ticker, "atlas-core")
    sleeveActualPct.set(key, (sleeveActualPct.get(key) ?? 0) + p.actualPct)
  }

  // The sleeve verdicts, computed from ATLAS_SPEC rather than from whichever row is named
  // after the sleeve. The `p.ticker === sleeveKey` test this replaces could only find a
  // threshold through a row carrying the sleeve's own name — which the semiconductor sleeve
  // does not have, so the PDF silently stopped applying its 5–12% band.
  const sleeveVerdicts = judgeAtlasSleeves(sleeved.map((p) => ({ ticker: p.ticker, actualPct: p.actualPct })))

  const positions: AtlasReportPosition[] = sleeved.map((p) => {
    const sleeveKey = economicSleeveTicker(p.ticker, "atlas-core")
    const verdict = sleeveVerdicts.get(sleeveKey)
    const drift = p.actualPct - p.targetPct
    const isHard = hasBalance && (verdict?.isHard ?? false)
    const isSoft = hasBalance && !isHard && (verdict ? verdict.isSoft : Math.abs(drift) > p.toleranceBand)
    return {
      ticker: p.ticker, name: p.name, color: p.color, value: p.value,
      actualPct: p.actualPct, targetPct: p.targetPct, drift,
      status: isHard ? "hard" : isSoft ? "soft" : "healthy",
      hardCapPct: p.hardCapPct,
    }
  })

  const hardBreaches = positions.filter((p) => p.status === "hard").length
  const softBreaches = positions.filter((p) => p.status === "soft").length
  const driftAlerts = hardBreaches + softBreaches
  const maxDrift = positions.reduce((max, p) => Math.max(max, Math.abs(p.drift)), 0)

  // Period-ago comparison — nearest snapshot on or before the cutoff date, per holding.
  const cutoff = new Date()
  cutoff.setMonth(cutoff.getMonth() - PERIOD_MONTHS[period])
  let periodAgoValue: number | null = null
  if (holdings.some((h) => h.snapshots.some((s) => s.date <= cutoff))) {
    periodAgoValue = holdings.reduce((sum, h) => {
      const snap = h.snapshots.find((s) => s.date <= cutoff)
      return sum + (snap?.value ?? 0)
    }, 0)
  }
  const valueChangeAbs = periodAgoValue !== null ? totalValue - periodAgoValue : null
  const valueChangePct = periodAgoValue !== null && periodAgoValue > 0 ? (valueChangeAbs! / periodAgoValue) * 100 : null

  // Drawdown from the all-time-high snapshot total, for the ladder's crash-protocol step.
  // Both sides of this comparison must share the same (cash-EXCLUDED) basis as
  // buildPortfolioTimeline itself — matching app/page.tsx's own drawdown calc exactly. Using
  // the now-cash-inclusive totalValue as "current" against a cash-excluded peak would silently
  // mask a real holdings drawdown whenever settled cash is large enough to push totalValue back
  // above the holdings-only peak, disagreeing with the cockpit's own crash-protocol signal.
  const totalsByDate = buildPortfolioTimeline(holdings).map(point=>point.value)
  let portfolioDrawdownPct: number | undefined
  if (totalsByDate.length >= 2) {
    const peak = Math.max(...totalsByDate)
    const currentHoldingsValue = totalsByDate[totalsByDate.length - 1]
    if (peak > 0 && currentHoldingsValue < peak) portfolioDrawdownPct = ((currentHoldingsValue - peak) / peak) * 100
  }

  const refreshedLt = await refreshedLookThroughData()
  const lookThrough = computeLookThrough(positions,new Date(),refreshedLt.updatedAt,refreshedLt.weights)
  const lookThroughBreach = worstLookThroughBreach(lookThrough)
  const lookThroughHardBreach = lookThroughBreach
    ? { label: lookThroughBreach.label, pct: lookThroughBreach.pct, hard: lookThroughBreach.hard, trimTicker: null }
    : undefined
  const ltApproach = worstLookThroughApproach(lookThrough)
  const lookThroughSoftWarning = ltApproach
    ? { label: ltApproach.label, pct: ltApproach.pct, soft: ltApproach.soft }
    : undefined

  const companyHardBreaches = lookThrough.companies.filter((c) => c.status === "breach").length
  const sectorHardBreaches = lookThrough.sectors.filter((s) => s.status === "breach").length

  const [activeRules, totalRules] = await Promise.all([
    db.governanceRule.count({ where: { active: true } }),
    db.governanceRule.count(),
  ])
  const latestSnapshotDate = holdings.reduce<Date | null>((latest, h) => {
    const d = h.snapshots[0]?.date
    return d && (h.snapshots[0]?.value??0)>0 && (!latest || d < latest) ? d : latest
  }, null)
  const snapshotAgeDays = latestSnapshotDate ? Math.floor((Date.now() - latestSnapshotDate.getTime()) / 86_400_000) : 999

  const health = computePortfolioHealth({
    hardBreaches, softBreaches, maxDrift, companyHardBreaches, sectorHardBreaches,
    activeRules, totalRules, snapshotAgeDays,
  })

  // Article VII's two US-situs estate checks and the external-reserve check only exist when
  // these arguments are supplied. Previously only the dashboard supplied them — and the
  // dashboard is the one surface that never renders the check list — so a monitoring alert
  // the constitution mandates was computed nowhere anyone could see it. The PDF already maps
  // governance.checks, so passing them here surfaces the rows with no component change.
  const usdSgdRate = await getCachedUsdSgdRate()
  const usSitedValueUsd = usdSgdRate > 0
    ? positions.filter((p) => isActuallyUsSited(p.ticker)).reduce((s, p) => s + p.value / usdSgdRate, 0)
    : 0
  const reserveOwner = await db.user.findUnique({ where: { id: userId }, select: { externalReserveSgd: true } })
  const governance = evaluateGovernance({
    positions,
    bufferPct: 0,
    lookThrough,
    usSitedValueUsd,
    totalValueUsd: usdSgdRate > 0 ? totalValue / usdSgdRate : undefined,
    externalReserveSgd: reserveOwner?.externalReserveSgd ?? null,
  })

  const ladderInput: PositionInput[] = sleeved.map((p) => ({ ...p }))
  const nextMove = computeLadder(ladderInput, totalValue, {
    lookThroughHardBreach,
    lookThroughSoftWarning,
    portfolioDrawdownPct,
    lookThroughEvaluated: true,
  })

  const now = new Date()

  return {
    period,
    periodLabel: `${PERIOD_LABEL[period]} — ${formatPeriodLabel(period, now)}`,
    generatedOn: formatGeneratedOn(now),
    totalValue, periodAgoValue, valueChangeAbs, valueChangePct,
    positions, driftAlerts, hardBreaches, softBreaches, maxDrift,
    health, governance, lookThrough, nextMove,
  }
}
