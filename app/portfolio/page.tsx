import { AtlasShadow } from "@/components/atlas-shadow"
import { screenshotMode } from "@/lib/ibkr-config"
import { Shell } from "@/components/shell"
import { db } from "@/lib/db"
import { formatCurrency } from "@/lib/utils"
import { AlertTriangle, XCircle, Activity } from "lucide-react"
import { getSession } from "@/lib/session"
import { redirect } from "next/navigation"
import { PortfolioUpdateButton } from "@/components/portfolio-update-button"
import { AllocationDonut } from "@/components/charts/allocation-donut"
import { HoldingsTableInteractive } from "@/components/portfolio/holdings-table-interactive"
import { RefreshPricesButton } from "@/components/portfolio/refresh-prices-button"
import { ReconcileButton } from "@/components/portfolio/reconcile-button"
import { DataCorrectionPanel } from "@/components/portfolio/data-correction-panel"
import { ManualCostBasisPanel } from "@/components/portfolio/manual-cost-basis-panel"
import { ExternalAwardCard, type AwardCardData } from "@/components/cockpit/external-award-card"
import { getAwardPipeline } from "@/lib/external-awards"
import { getSyncStatus, formatSyncStatus } from "@/lib/sync-status"
import { money, convert } from "@/lib/money"
import { AutoRefresh } from "@/components/auto-refresh"
import { DriftNotifications } from "@/components/drift-notifications"
import { applyEconomicSleeves } from "@/lib/next-best-move"
import { economicSleeveTicker, BITCOIN_VEHICLES, type SleeveScope } from "@/lib/instrument-identity"
import { judgeAtlasSleeves, sleeveMandateTicker, type SleeveVerdict } from "@/lib/atlas-sleeves"
import { isDivergentVehicle } from "@/lib/ratified/divergence"
import { findDuplicateGroups, findSharedIdentityWarnings, foldDuplicateHoldings } from "@/lib/holding-duplicates"
import { activePortfolioContext } from "@/lib/active-portfolio"
import { openPositionValuation } from "@/lib/valuation"
import { getConstitution } from "@/lib/constitutions"
import { getCachedUsdSgdRate } from "@/lib/fx-cache"
import { getCashBalanceSgd } from "@/lib/holdings-sync"
import { totalNav } from "@/lib/portfolio-value"

// Live refresh can poll IBKR Flex (~25s) to sync share counts — allow headroom.
export const maxDuration = 60

async function getPortfolioData(userId: string, governedTickers: string[], scope: SleeveScope) {
  const governedSet = new Set(governedTickers)
  // This page renders for WHICHEVER constitution is active — unlike / and /forecast, which hand
  // an SBR book to a dedicated component and return. Every sleeve question below therefore has
  // to name its book, or SBR's own rows get judged against Atlas's sleeve names and bands.
  const isAtlas = scope === "atlas-core"
  const [rawHoldings, trades, usdSgdRate, brokerCashSgd] = await Promise.all([
    db.holding.findMany({
      where: { userId },
      include: { snapshots: { orderBy: { date: "desc" }, take: 8 } },
      orderBy: { targetPct: "desc" },
    }),
    db.trade.findMany({ where: { userId }, orderBy: { date: "asc" } }),
    getCachedUsdSgdRate(),
    getCashBalanceSgd(userId, scope),
  ])

  // Duplicate same-ticker rows (a legacy importer bug could mint them): detect for the
  // correction panel, then FOLD them into one canonical row per ticker for display and
  // status math — units/value summed so NAV is unchanged until the owner merges.
  const duplicateGroups = findDuplicateGroups(rawHoldings)
  const identityWarnings = findSharedIdentityWarnings(rawHoldings)
  const holdings = foldDuplicateHoldings(rawHoldings)

  // Weighted-average cost basis per ticker (SGD total, USD per unit)
  const avgCostMap: Record<string, { units: number; sgd: number; usd: number }> = {}
  for (const t of trades) {
    if (!avgCostMap[t.ticker]) avgCostMap[t.ticker] = { units: 0, sgd: 0, usd: 0 }
    const a = avgCostMap[t.ticker]
    if (t.type === "BUY") { a.units += t.units; a.sgd += t.amount; a.usd += t.units * t.price }
    else { const su = a.units > 0 ? a.sgd / a.units : 0; const uu = a.units > 0 ? a.usd / a.units : 0; const rem = Math.max(0, a.units - t.units); a.units = rem; a.sgd = rem * su; a.usd = rem * uu }
  }

  // Settled brokerage cash (SGD, from IBKR Flex) is part of NAV — see getCashBalanceSgd.
  const totalValue = totalNav(holdings.reduce((sum, h) => sum + (h.snapshots[0]?.value ?? 0), 0), brokerCashSgd)
  const hasBalance = totalValue > 0

  // Economic-sleeve effective targets (identity over ticker): BTC runs off while IBIT
  // accumulates, and alternate exchange lines of a governed instrument (EQQQ→EQAC,
  // SEMI→SMH — same ISIN) hold in place while the governed line accumulates toward
  // the remainder of the sleeve target. Keeps drift/instructions consistent app-wide.
  const effTarget: Record<string, number> = {}
  for (const p of applyEconomicSleeves(holdings.map(h => ({
    ticker: h.ticker,
    actualPct: hasBalance ? ((h.snapshots[0]?.value ?? 0) / totalValue) * 100 : 0,
    targetPct: h.targetPct,
  })), scope)) effTarget[p.ticker] = p.targetPct

  // Combined weight per economic sleeve — hard thresholds judge THIS, not a single line.
  const sleeveActual: Record<string, number> = {}
  for (const h of holdings) {
    const key = economicSleeveTicker(h.ticker, scope)
    sleeveActual[key] = (sleeveActual[key] ?? 0) + (hasBalance ? ((h.snapshots[0]?.value ?? 0) / totalValue) * 100 : 0)
  }
  // Every governed sleeve's verdict, computed from ATLAS_SPEC rather than from the rows.
  //
  // This replaces `h.ticker === sleeveKey ? HARD_THRESHOLDS[h.ticker] : undefined`, which made
  // a sleeve's hard band reachable only through a row that happened to be NAMED after the
  // sleeve. The semiconductor sleeve is SMHLN and its instrument is SMH, so no row ever
  // satisfies that test and the §5.2 hard band went unenforced on this page entirely.
  //
  // ATLAS ONLY. judgeAtlasSleeves iterates ATLAS_SPEC.funds, so running it over an SBR book
  // would judge SBR's bitcoin row against Atlas's IBIT band (8/10) instead of its own 5%.
  // SBR keeps the per-row tolerance-band comparison it has always used, below.
  const sleeveVerdicts = isAtlas
    ? judgeAtlasSleeves(
      holdings.map((h) => ({
        ticker: h.ticker,
        actualPct: hasBalance ? ((h.snapshots[0]?.value ?? 0) / totalValue) * 100 : 0,
      })),
    )
    : new Map<string, SleeveVerdict>()

  const rows = holdings.map((h) => {
      const latest = h.snapshots[0]
      const value = latest?.value ?? 0
      const actualPct = hasBalance ? (value / totalValue) * 100 : 0
      const sleeveKey = economicSleeveTicker(h.ticker, scope)
      const isGovernedExposure = governedSet.has(sleeveKey)
      // Genuine legacy: a valued holding OUTSIDE the governed universe (different
      // instrument). Stays in NAV/allocation but gets no target-drift advice.
      const isLegacy = !isGovernedExposure && value > 0
      const tgt = effTarget[h.ticker] ?? h.targetPct
      const drift = hasBalance && !isLegacy ? actualPct - tgt : 0
      const withinBand = !hasBalance || isLegacy || Math.abs(drift) <= h.toleranceBand
      const verdict = sleeveVerdicts.get(sleeveKey)
      // Hard thresholds judge the sleeve's COMBINED weight, and so does the soft band: the
      // constitution has an opinion about the sleeve, not about which line happens to carry
      // it. Every member row of a drifting sleeve therefore reports the same state.
      const judged = verdict?.actualPct ?? sleeveActual[sleeveKey] ?? actualPct
      const liveHardCapPct = verdict ? verdict.hardCapPct : h.hardCapPct
      const overCap = hasBalance && !isLegacy && (verdict?.overCap ?? false)
      const isHard = hasBalance && !isLegacy && (verdict?.isHard ?? false)
      const isSoft = hasBalance && !isLegacy && !isHard && (verdict ? verdict.isSoft : !withinBand)
      // §5.6: this line STANDS IN for the mandated vehicle, so its verdict is reached through
      // a documented mapping rather than measured on the mandate itself.
      // §5.6 is an Atlas article; SBR's constitution names one vehicle per sleeve and holds it,
      // so no SBR row is ever a stand-in.
      const provisional = isAtlas && isDivergentVehicle(h.ticker) && value > 0
      const contributionEligible = verdict?.contributionEligible ?? true
      const sparklineValues = h.snapshots.map(s => s.value)

      const cb = avgCostMap[h.ticker]
      const valuation=openPositionValuation({value,units:latest?.units??0,snapshotCostBasis:latest?.costBasis,snapshotUnrealizedPnl:latest?.unrealizedPnl,reconstructedCostBasis:cb?.sgd,reconstructedAveragePrice:cb&&cb.units>0?cb.usd/cb.units:null,reportingFxRate:usdSgdRate,costBasisAsOf:latest?.costBasisAsOf,costBasisSource:latest?.costBasisSource,costBasisFxRate:latest?.costBasisFxRate})
      const avgCostUsd=valuation.averagePriceInstrumentCurrency, unrealisedSgd=valuation.reconciles?valuation.unrealizedPnl:null, unrealisedPct=valuation.reconciles?valuation.unrealizedReturnPct:null
      const fxEffectSgd=valuation.reconciles?valuation.fxEffectSgd:null, priceReturnSgd=valuation.reconciles?valuation.priceReturnSgd:null

      return { ...h, targetPct: tgt, hardCapPct: liveHardCapPct, latestSnapshot: latest ?? null, value, actualPct, drift, withinBand, overCap, isHard, isSoft, sparklineValues, avgCostUsd, unrealisedSgd, unrealisedPct, fxEffectSgd, priceReturnSgd, sleeveKey, isLegacy, provisional, contributionEligible, judged }
    })
    // Dead rows — no units, no value, and no (effective) governed target: SGOV, IWQU,
    // IMID, a run-off line that fully closed, or a zeroed erroneous row. Removed from
    // display entirely; the DB rows and their history remain untouched. Governed
    // placeholder rows (0 units but a live target) stay visible as the architecture.
    .filter((h) => h.value > 0 || (h.latestSnapshot?.units ?? 0) > 0 || h.targetPct > 0)

  return {
    holdings: rows, brokerCashSgd, totalValue, hasBalance, sleeveActual,
    duplicates: duplicateGroups.map((g) => ({
      ticker: g.ticker,
      rows: g.close.length + 1,
      totalUnits: g.totalUnits,
      totalValueSgd: g.totalValueSgd,
    })),
    identityWarnings,
  }
}

export default async function Portfolio() {
  const session = await getSession()
  if (!session) redirect("/login")
  const active = await activePortfolioContext(session)
  const isSbr = active.constitutionId === "silicon-brick-road"
  const constitutionFunds = getConstitution(active.constitutionId).funds
  const targetSleeveCount = constitutionFunds.length
  const canCorrect = session.role === "admin" || session.userId === active.owner.id
  const { holdings, brokerCashSgd, totalValue, hasBalance, sleeveActual, duplicates, identityWarnings } = await getPortfolioData(active.owner.id, constitutionFunds.map((f) => f.ticker), active.constitutionId)
  const syncStatus = await getSyncStatus(active.owner.id)
  // The cron route (app/api/cron/sync-holdings/route.ts) writes ONE combined ok/reason from
  // Atlas's own IBKR sync onto every owner's SyncStatus row, SBR's included — SBR's own sync
  // is always a no-op there (lib/holdings-sync.ts), so a genuine Atlas IBKR failure would
  // otherwise surface as a misleading "sync failed" banner on Dami's SBR page. Never show it
  // for SBR, which has no IBKR sync of its own to report on.
  const syncStatusLabel = !screenshotMode && !isSbr && syncStatus ? formatSyncStatus(syncStatus) : null

  // Outside-Atlas employer award pipeline — never part of NAV/targets/drift, but it
  // should still be visible somewhere holdings live rather than only on the dashboard.
  // Atlas-specific by design (the "Outside Atlas" framing); SBR's portfolio owner has no
  // such pipeline.
  const awardPipeline = isSbr ? null : await getAwardPipeline(active.owner.id)
  const usdSgdRate = await getCachedUsdSgdRate()
  const asOf = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Singapore" })
  // eslint-disable-next-line react-hooks/purity -- server-rendered at request time, see daysSinceUpdate above
  const nextVestDays = awardPipeline?.vests.length ? Math.max(0, Math.ceil((awardPipeline.vests[0].date.getTime() - Date.now()) / 86_400_000)) : null
  const awardCard: AwardCardData | null = awardPipeline
    ? {
        label: awardPipeline.award.label,
        ticker: awardPipeline.award.ticker,
        priceUsd: awardPipeline.priceUsd,
        priceIsLive: awardPipeline.priceIsLive,
        taxRatePct: awardPipeline.award.taxRatePct,
        vests: awardPipeline.vests.map((v) => ({
          dateLabel: v.date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
          units: v.units,
          grossUsd: v.grossUsd,
          afterTaxUsd: v.afterTaxUsd,
          grossSgd: convert(money(v.grossUsd, "USD"), "SGD", usdSgdRate).amount,
        })),
        nextVestDays,
        tranchesRaw: awardPipeline.award.tranches,
      }
    : null

  const snapshotDate = holdings[0]?.latestSnapshot
    ? new Date(holdings[0].latestSnapshot.date).toLocaleDateString("en-GB", {
        day: "numeric", month: "short", year: "numeric",
      })
    : "—"

  const latestDate = holdings.reduce<Date | null>((latest, h) => {
    const d = h.latestSnapshot?.date
    if (!d) return latest
    const dt = new Date(d)
    return latest === null || dt > latest ? dt : latest
  }, null)
  // Server-rendered freshness is intentionally evaluated at request time -- this is an async
  // Server Component, not a client render subject to React's memoization/concurrency purity rules.
  // eslint-disable-next-line react-hooks/purity
  const daysSinceUpdate = latestDate ? Math.floor((Date.now() - latestDate.getTime()) / 86_400_000) : null

  // Group rows by economic sleeve, in constitution order. A sleeve with more than one
  // exchange line (EQAC+EQQQ, SMH+SEMI, BTC+IBIT) renders under one sleeve header with
  // derived per-row targets; valued rows outside the governed universe render last as
  // LEGACY — AWAITING SALE (still full members of NAV and allocation).
  const sleeveGroups = constitutionFunds.map((f) => ({
    key: f.ticker,
    target: f.target,
    // Label by the INSTRUMENT, not the sleeve key. "SMHLN sleeve" is a header no owner can
    // read: SMHLN is an internal sleeve identifier and the fund they hold is called SMH. The
    // bitcoin test goes through BITCOIN_VEHICLES rather than a literal because the two books
    // key that sleeve differently — Atlas on IBIT, SBR on BTC — so a `=== "BTC"` check stopped
    // firing for Atlas at v1.2 and the header read "IBIT sleeve".
    label: BITCOIN_VEHICLES.has(f.ticker)
      ? "Bitcoin sleeve"
      : `${isSbr ? f.ticker : sleeveMandateTicker(f.ticker)} sleeve`,
    members: holdings.filter((h) => h.sleeveKey === f.ticker),
  })).filter((g) => g.members.length > 0)
  const legacyRows = holdings.filter((h) => h.isLegacy)

  // One display slot per sleeve (donut, bars, drift summary) — combined weight vs the
  // constitutional target, generalizing the previous BTC+IBIT-only merge.
  const displaySlots = [
    // Always aggregated, even for a one-row sleeve. The short-circuit this replaces returned
    // the row untouched, so the slot showed that row's REDISTRIBUTED target — 8.6 for a sleeve
    // whose constitutional target is 8 — and the donut, the bars and the drift summary all
    // reported a book measuring itself against itself, which can never show drift.
    ...sleeveGroups.map((g) => {
      const head = g.members.find((h) => h.ticker === sleeveMandateTicker(g.key)) ?? g.members[0]
      const actualPct = g.members.reduce((s, h) => s + h.actualPct, 0)
      const drift = hasBalance ? actualPct - g.target : 0
      const isHard = g.members.some((h) => h.isHard)
      // Atlas: the soft verdict is already on every member row, judged by judgeAtlasSleeves
      // against the ratified §5.2 band of the SLEEVE (asymmetric for IBIT, VFEA and MMLP).
      // The `head.toleranceBand` comparison this replaces re-judged the same sleeve with the
      // row's single symmetric number, so this summary flagged IBIT at 5.2% (band 5–10%) as a
      // soft drift while the row itself, the cockpit and the compliance page said it was in
      // band. SBR has no sleeve model, so its tolerance-band comparison is unchanged.
      const isSoft = isSbr
        ? !isHard && hasBalance && Math.abs(drift) > head.toleranceBand
        : !isHard && g.members.some((h) => h.isSoft)
      const withinBand = !hasBalance || (!isHard && !isSoft)
      return {
        ...head,
        // A single-member sleeve keeps the fund's own name — "MMLP sleeve" tells the owner less
        // than the fund does. Only a genuinely combined sleeve needs the collective label.
        name: g.members.length > 1 ? g.label : head.name,
        value: g.members.reduce((s, h) => s + h.value, 0),
        actualPct,
        targetPct: g.target,
        drift,
        withinBand,
        isHard,
        isSoft,
      }
    }),
    ...legacyRows,
  ]

  const withinCount = displaySlots.filter((h) => h.withinBand && !h.overCap).length
  const hardBreaches = displaySlots.filter((h) => h.isHard).length
  const softBreaches = displaySlots.filter((h) => h.isSoft).length
  // Same "reconciles" signal the ledger's own cost-basis column already reads (unrealisedSgd
  // stays null until openPositionValuation confirms IBKR-sourced cost basis) — surfaced here
  // as a count so the reconcile panel says something concrete instead of just "check yours".
  const needsReconcileCount = holdings.filter((h) => h.value > 0 && h.unrealisedSgd === null).length
  const needsReconcileRows = holdings
    .filter((h) => h.value > 0 && h.unrealisedSgd === null)
    .map((h) => ({ holdingId: h.id, ticker: h.ticker, name: h.name, valueSgd: h.value }))

  const donutData = displaySlots.map((h) => ({
    ticker: h.ticker,
    name: h.name,
    actualPct: h.actualPct,
    targetPct: h.targetPct,
    color: h.color,
    value: h.value,
  }))

  return (
    <Shell title="Position Ledger" subtitle={`${isSbr ? "Silicon Brick Road" : "Atlas Core"} · ownership, basis and governed bands`} userName={session.name} isAdmin={session.role === "admin"} constitutionId={active.constitutionId}>
    <div className="portfolio-deck">
    <section className="portfolio-deck-hero">
      <div><p>POSITION LEDGER</p><h1>{hasBalance ? "What you own, without the noise." : "Your governed portfolio is ready."}</h1><span>{hasBalance ? "Target holdings lead. Historic and migrating instruments remain in the audit trail without crowding today’s portfolio." : `The target architecture is in place. Your first confirmed ${isSbr || screenshotMode ? "portfolio update" : "IBKR snapshot"} will activate performance, basis and drift controls.`}</span></div>
      <dl><div><dt>Portfolio value</dt><dd>{formatCurrency(totalValue,"SGD")}</dd></div><div><dt>Target sleeves</dt><dd>{targetSleeveCount}</dd></div><div><dt>Governance</dt><dd className={hardBreaches ? "down" : "up"}>{hardBreaches ? `${hardBreaches} review` : "Clear"}</dd></div></dl>
    </section>

    {!isSbr && <AtlasShadow governing={getConstitution(active.constitutionId).version} book={{
      cash: brokerCashSgd, fx: usdSgdRate, today: asOf.format(new Date()),
      positions: holdings.filter(h=>h.value!==0 || h.latestSnapshot?.units).map(h=>({
        ticker:h.ticker, isin:h.isin, exchange:h.exchange, value:h.value, date:h.latestSnapshot?asOf.format(h.latestSnapshot.date):"Unknown",
      })),
    }} />}
    {/* Toolbar */}
    <div className="flex items-center gap-2 flex-wrap mb-4">
      {(isSbr || !screenshotMode) && <AutoRefresh intervalHours={24} />}
      <DriftNotifications alerts={[
        ...displaySlots.filter(h => h.isHard).map(h => ({
          ticker: h.ticker,
          severity: "hard" as const,
          direction: h.drift > 0 ? "over" as const : "under" as const,
          actualPct: h.actualPct,
          targetPct: h.targetPct,
        })),
        ...displaySlots.filter(h => h.isSoft).map(h => ({
          ticker: h.ticker,
          severity: "soft" as const,
          direction: h.drift > 0 ? "over" as const : "under" as const,
          actualPct: h.actualPct,
          targetPct: h.targetPct,
        })),
      ]} />
    </div>

    {/* Stale data warning */}
    {daysSinceUpdate !== null && daysSinceUpdate >= 3 && (
      <div className={`mb-4 flex items-center gap-3 rounded-xl border border-l-4 px-5 py-3 ${
        daysSinceUpdate >= 7
          ? "border-danger/30 border-l-danger bg-danger/[0.07]"
          : "border-warning/30 border-l-warning bg-warning/[0.07]"
      }`}>
        <Activity className={`h-4 w-4 shrink-0 ${daysSinceUpdate >= 7 ? "text-danger" : "text-warning"}`} />
        <p className={`text-xs flex-1 ${daysSinceUpdate >= 7 ? "text-danger dark:text-danger" : "text-warning dark:text-warning"}`}>
          <span className="font-bold">Prices last updated {daysSinceUpdate} day{daysSinceUpdate !== 1 ? "s" : ""} ago.</span>
          {daysSinceUpdate >= 7 ? " Values may be significantly out of date." : " Consider updating your prices."}
        </p>
      </div>
    )}

    {/* New user — no balance yet */}
    {!hasBalance && (
      <div className="mb-4 flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/[0.06] px-5 py-4">
        <div className="shrink-0 flex h-9 w-9 items-center justify-center rounded-full bg-primary/15">
          <Activity className="h-4 w-4 text-primary" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-bold text-primary">Welcome — enter your first snapshot to get started</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Target allocations are shown below. Once you add your holdings, drift alerts and instructions will appear automatically.
          </p>
        </div>
      </div>
    )}

    {/* Hard breach banner — only when portfolio has balance */}
    {hasBalance && hardBreaches > 0 && (() => {
      const firstHard = holdings.find(h => h.isHard)
      return (
        <a href={firstHard ? `#holding-${firstHard.ticker}` : "#holdings"} className="mb-4 flex items-center gap-3 rounded-xl border border-l-4 border-danger/40 border-l-danger bg-danger/10 dark:bg-danger/[0.12] px-5 py-3.5 flash-red cursor-pointer hover:bg-danger/[0.16] transition-colors group">
          <XCircle className="h-5 w-5 text-danger shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-bold text-danger dark:text-danger">
              {hardBreaches} hard breach{hardBreaches > 1 ? "es" : ""} detected
            </p>
            <p className="text-xs text-danger/80 dark:text-danger/80 mt-0.5">
              One or more positions have exceeded hard drift thresholds. Review allocation immediately.
            </p>
          </div>
          <span className="shrink-0 text-xs font-semibold text-danger/70 group-hover:text-danger transition-colors">Jump to row ↓</span>
        </a>
      )
    })()}

    {/* Soft breach banner */}
    {hasBalance && softBreaches > 0 && hardBreaches === 0 && (() => {
      const firstSoft = holdings.find(h => h.isSoft)
      return (
        <a href={firstSoft ? `#holding-${firstSoft.ticker}` : "#holdings"} className="mb-4 flex items-center gap-3 rounded-xl border border-l-4 border-warning/40 border-l-warning bg-warning/10 dark:bg-warning/[0.08] px-5 py-3.5 cursor-pointer hover:bg-warning/[0.14] transition-colors group">
          <AlertTriangle className="h-5 w-5 text-warning shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-bold text-warning dark:text-warning">
              {softBreaches} soft drift{softBreaches > 1 ? "s" : ""} — redirect contributions
            </p>
            <p className="text-xs text-warning/80 dark:text-warning/80 mt-0.5">
              Positions outside tolerance bands. Redirect next month&apos;s contributions to restore balance.
            </p>
          </div>
          <span className="shrink-0 text-xs font-semibold text-warning/70 group-hover:text-warning transition-colors">Jump to row ↓</span>
        </a>
      )
    })()}

    <div className="grid gap-4 min-[1500px]:grid-cols-[minmax(0,1fr)_320px]">

      {/* Left — table + allocation bar */}
      <div className="space-y-4">

        {/* KPI row */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(hasBalance ? [
            { label: "Total Value", value: formatCurrency(totalValue, "SGD"), sub: isSbr ? "SGD" : screenshotMode ? "SGD · saved values" : "SGD · IBKR", accent: "" },
            { label: "Holdings", value: String(holdings.length), sub: "Active positions", accent: "" },
            { label: "Within Tolerance", value: `${withinCount}/${displaySlots.length}`, sub: "Sleeves in band", accent: withinCount === displaySlots.length ? "text-success" : "text-warning" },
            { label: "Hard Breaches", value: String(hardBreaches), sub: hardBreaches === 0 ? "None — all clear" : "Immediate review", accent: hardBreaches > 0 ? "text-danger" : "text-success" },
          ] : [
            { label: "Holdings", value: String(holdings.length), sub: "Target allocations set", accent: "" },
            { label: "Largest Target", value: `${Math.max(...holdings.map(h => h.targetPct))}%`, sub: holdings.reduce((m, h) => h.targetPct > m.targetPct ? h : m, holdings[0])?.ticker ?? "—", accent: "" },
            { label: "Hard Caps Defined", value: String(holdings.filter(h => h.hardCapPct !== null).length), sub: "Governance guardrails", accent: "text-success" },
            { label: "Status", value: "Ready", sub: "Add first snapshot to begin", accent: "text-primary" },
          ]).map(({ label, value, sub, accent }) => (
            <div key={label} className="rounded-xl border border-border bg-card p-4 card-elevated flex flex-col gap-2">
              <p className="text-xs font-medium text-muted-foreground">{label}</p>
              <p className={`text-2xl font-black tabular-nums ${accent}`}>{value}</p>
              <p className="text-[11px] text-muted-foreground">{sub}</p>
            </div>
          ))}
        </div>

        {/* Update portfolio — four options */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-border bg-muted/20">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <h2 className="text-sm font-semibold mb-0.5">Update Your Portfolio</h2>
              {syncStatusLabel && (
                <span className={`text-[11px] font-medium ${syncStatus?.lastOutcome === "failure" ? "text-danger" : "text-muted-foreground"}`}>
                  {syncStatusLabel}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">Keep your holdings current — choose how you&apos;d like to enter new prices</p>
          </div>
          <div className={`grid sm:grid-cols-2 ${isSbr || screenshotMode ? "" : "lg:grid-cols-3"} gap-px bg-border`}>
            {/* IBKR closing refresh — Atlas only. SBR has no IBKR account wired to this app;
                it updates from manual entry or an uploaded screenshot (see lib/ibkr-config.ts). */}
            {!isSbr && !screenshotMode && (
              <div className="px-5 py-4 flex items-start gap-3 bg-card">
                <div className="shrink-0 h-8 w-8 rounded-lg bg-[var(--deck-accent)]/10 flex items-center justify-center mt-0.5">
                  <span className="text-sm">🔄</span>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold mb-1">Closing refresh</p>
                  <p className="text-xs text-muted-foreground mb-3 leading-relaxed">
                    Pulls positions, cost basis, units, dividends, tax, buys, sells, deposits and conversions from IBKR in one pass.
                  </p>
                  <PortfolioUpdateButton
                    defaultMode="ibkr"
                    label="Closing Refresh"
                    holdings={holdings.map((h) => ({
                      id: h.id,
                      ticker: h.ticker,
                      name: h.name,
                      latestUnits: h.latestSnapshot?.units ?? 0,
                      latestPrice: h.latestSnapshot?.price ?? 0,
                    }))}
                  />
                </div>
              </div>
            )}
            <div className="px-5 py-4 flex items-start gap-3 bg-card">
              <div className="shrink-0 h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center mt-0.5">
                <span className="text-sm font-black text-primary">✎</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold mb-1">Type it in manually</p>
                <p className="text-xs text-muted-foreground mb-3 leading-relaxed">
                  Click the pencil icon on any row below to edit that holding&apos;s units and price directly. Or use the button to update all holdings at once.
                </p>
                <PortfolioUpdateButton
                  defaultMode="manual"
                  label="Open Manual Entry"
                  disableIbkr={isSbr || screenshotMode}
                  holdings={holdings.map((h) => ({
                    id: h.id,
                    ticker: h.ticker,
                    name: h.name,
                    latestUnits: h.latestSnapshot?.units ?? 0,
                    latestPrice: h.latestSnapshot?.price ?? 0,
                  }))}
                />
              </div>
            </div>
            <div className="px-5 py-4 flex items-start gap-3 bg-card">
              <div className="shrink-0 h-8 w-8 rounded-lg bg-[var(--deck-accent)]/10 flex items-center justify-center mt-0.5">
                <span className="text-sm font-black text-[var(--deck-accent)]">📷</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold mb-1">Upload a screenshot</p>
                <p className="text-xs text-muted-foreground mb-3 leading-relaxed">
                  Take a screenshot of your IBKR portfolio and upload it — {isSbr ? "the app" : "Atlas"} reads the numbers automatically using AI and fills in all your holdings.
                </p>
                <PortfolioUpdateButton
                  defaultMode="screenshot"
                  label="Upload Screenshot"
                  disableIbkr={isSbr || screenshotMode}
                  holdings={holdings.map((h) => ({
                    id: h.id,
                    ticker: h.ticker,
                    name: h.name,
                    latestUnits: h.latestSnapshot?.units ?? 0,
                    latestPrice: h.latestSnapshot?.price ?? 0,
                  }))}
                />
              </div>
            </div>

            {/* Live prices panel — spans the full row on its own beneath the columns above,
                matching the reconciliation panel's full-width treatment. */}
            <div className={`sm:col-span-2 ${isSbr || screenshotMode ? "" : "lg:col-span-3"} px-5 py-4 flex items-start gap-3 bg-card`}>
              <div className="shrink-0 h-8 w-8 rounded-lg bg-success/10 flex items-center justify-center mt-0.5">
                <span className="text-sm">📡</span>
              </div>
              <div className="flex-1 min-w-0 flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-semibold mb-1">Refresh live prices</p>
                  <p className="text-xs text-muted-foreground leading-relaxed max-w-2xl">
                    Fetch current market prices automatically. Your existing unit counts are kept — only the price per unit is updated.
                  </p>
                </div>
                <div className="shrink-0">
                  <RefreshPricesButton />
                </div>
              </div>
            </div>

            {/* Reconciliation panel — Atlas only, since it works by re-checking IBKR's own
                activity feed (see reconcileCostBasisImpl), which SBR has none of. SBR's
                equivalent fallback is the manual cost-basis panel below (id="cost-basis"). */}
            {!isSbr && !screenshotMode && (
              <div id="reconcile" className="sm:col-span-2 lg:col-span-3 px-5 py-4 flex items-start gap-4 bg-card scroll-mt-24">
                <div className="shrink-0 h-8 w-8 rounded-lg bg-warning/10 flex items-center justify-center mt-0.5">
                  <span className="text-sm">🧮</span>
                </div>
                <div className="flex-1 min-w-0 flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold mb-1">Reconcile cost basis</p>
                    <p className="text-xs text-muted-foreground leading-relaxed max-w-2xl">
                      Re-checks every trade, dividend and cash entry against your broker in one pass, and confirms cost basis and unrealised return for any holding still showing &ldquo;Reconcile now&rdquo;.
                    </p>
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    {needsReconcileCount > 0 ? (
                      <span className="text-xs font-medium text-warning dark:text-warning whitespace-nowrap">
                        {needsReconcileCount} holding{needsReconcileCount === 1 ? "" : "s"} awaiting reconciliation
                      </span>
                    ) : hasBalance ? (
                      <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">All holdings reconciled</span>
                    ) : null}
                    <ReconcileButton />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* SBR's cost-basis fallback: since it has no IBKR reconcile above, this is its ONLY
            path to a confirmed cost basis, not a fallback to one — carries id="cost-basis" so
            the dashboard's "Enter cost basis" links land here instead of a dead #reconcile
            anchor. Atlas keeps the original id="reconcile" fallback wording and behaviour.
            Rendered unconditionally (not gated on needsReconcileRows) — gating on the very
            count a successful submission zeroes out would unmount this panel, and its own
            success message, the instant the fallback actually works. */}
        {canCorrect && (
          <div id={isSbr ? "cost-basis" : undefined} className={isSbr ? "scroll-mt-24" : undefined}>
            <ManualCostBasisPanel rows={needsReconcileRows} plainEnglish={isSbr} />
          </div>
        )}

        {/* Owner data correction — recovery from erroneous/phantom data. Snapshots carry
            no provenance marker (see correctPositions), so the fix is owner-entered truth. */}
        {canCorrect && (hasBalance || duplicates.length > 0) && (
          <DataCorrectionPanel
            plainEnglish={isSbr}
            duplicates={duplicates}
            identityWarnings={identityWarnings}
            rows={holdings.map((h) => ({
              holdingId: h.id,
              ticker: h.ticker,
              name: h.name,
              units: h.latestSnapshot?.units ?? 0,
              valueSgd: h.value,
            }))}
          />
        )}

        {!isSbr && (awardCard || canCorrect) && (
          <ExternalAwardCard data={awardCard} editable={canCorrect} />
        )}

        {/* Holdings table */}
        <div id="holdings" className="@container rounded-xl border border-border bg-card overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-border">
            <div>
              <h2 className="text-sm font-semibold">Holdings</h2>
              <p className="text-[11px] text-muted-foreground mt-0.5">Use the edit control on a row to update units and price</p>
            </div>
            <span className="text-xs text-muted-foreground">Snapshot: {snapshotDate}</span>
          </div>

          {/* Column headers */}
          <div className="hidden @min-[880px]:grid grid-cols-[84px_minmax(0,1fr)_80px_110px_90px_90px_90px_44px] gap-3 px-5 py-2.5 border-b border-border bg-muted/30">
            {["", "Name", "Trend", "Value / P&L", "Actual", "Target", "Drift", ""].map((h, i) => (
              <span key={i} className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{h}</span>
            ))}
          </div>

          <HoldingsTableInteractive
            hasBalance={hasBalance}
            sleeveActual={sleeveActual}
            sleeveGroups={sleeveGroups.map((g) => ({
              key: g.key,
              label: g.label,
              target: g.target,
              members: g.members.map((h) => ({
                id: h.id,
                ticker: h.ticker,
                name: h.name,
                color: h.color,
                value: h.value,
                actualPct: h.actualPct,
                targetPct: h.targetPct,
                hardCapPct: h.hardCapPct,
                drift: h.drift,
                withinBand: h.withinBand,
                overCap: h.overCap,
                isHard: h.isHard,
                isSoft: h.isSoft,
                latestSnapshot: h.latestSnapshot ? { units: h.latestSnapshot.units, price: h.latestSnapshot.price } : null,
                sparklineValues: h.sparklineValues,
                avgCostUsd: h.avgCostUsd,
                unrealisedSgd: h.unrealisedSgd,
                unrealisedPct: h.unrealisedPct,
                fxEffectSgd: h.fxEffectSgd,
                legacy: h.isLegacy,
                provisional: h.provisional,
                contributionEligible: h.contributionEligible,
                canRemove: h.isLegacy && canCorrect,
              })),
            }))}
            legacyRows={legacyRows.map((h) => ({
              id: h.id,
              ticker: h.ticker,
              name: h.name,
              color: h.color,
              value: h.value,
              actualPct: h.actualPct,
              targetPct: h.targetPct,
              hardCapPct: h.hardCapPct,
              drift: h.drift,
              withinBand: h.withinBand,
              overCap: h.overCap,
              isHard: h.isHard,
              isSoft: h.isSoft,
              latestSnapshot: h.latestSnapshot ? { units: h.latestSnapshot.units, price: h.latestSnapshot.price } : null,
              sparklineValues: h.sparklineValues,
              avgCostUsd: h.avgCostUsd,
              unrealisedSgd: h.unrealisedSgd,
              unrealisedPct: h.unrealisedPct,
              fxEffectSgd: h.fxEffectSgd,
              legacy: h.isLegacy,
              provisional: h.provisional,
              contributionEligible: h.contributionEligible,
              canRemove: h.isLegacy && canCorrect,
            }))}
          />

          {/* Stacked allocation bar */}
          <div className="px-5 py-4 border-t border-border bg-muted/20">
            <div className="flex items-center justify-between mb-2">
              <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">Allocation</p>
              <p className="text-[11px] text-muted-foreground">Target vs Actual</p>
            </div>
            {/* Actual bar */}
            <div className="mb-1">
              <span className="text-[11px] text-muted-foreground">Actual</span>
              <div className="flex h-3 rounded-lg overflow-hidden gap-px bg-muted mt-0.5">
                {displaySlots.map((h) => (
                  <div
                    key={h.ticker}
                    style={{ width: `${h.actualPct}%`, backgroundColor: h.color }}
                    title={`${h.ticker}: ${h.actualPct.toFixed(1)}%`}
                    className="transition-all"
                  />
                ))}
              </div>
            </div>
            {/* Target bar */}
            <div className="mb-3">
              <span className="text-[11px] text-muted-foreground">Target</span>
              <div className="flex h-2 rounded-lg overflow-hidden gap-px bg-muted mt-0.5">
                {displaySlots.map((h) => (
                  <div
                    key={h.ticker}
                    style={{ width: `${h.targetPct}%`, backgroundColor: h.color, opacity: 0.4 }}
                    title={`${h.ticker} target: ${h.targetPct}%`}
                  />
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {displaySlots.map((h) => (
                <div key={h.ticker} className="flex items-center gap-1.5">
                  <div className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: h.color }} />
                  <span className="text-[11px] text-muted-foreground">
                    <span className="font-semibold text-foreground">{h.name}</span> {h.actualPct.toFixed(1)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Right — donut chart */}
      <div className="rounded-xl border border-border bg-card p-5 card-elevated self-start min-[1500px]:sticky top-4">
        <h2 className="text-sm font-semibold mb-1">Allocation Chart</h2>
        <p className="text-[11px] text-muted-foreground mb-4">Outer ring = actual · Inner ring = target</p>
        <AllocationDonut
          data={donutData}
          totalValue={totalValue}
        />

        {/* Per-holding drift summary */}
        <div className="mt-5 space-y-2.5 border-t border-border pt-4">
          {displaySlots.map((h) => {
            const driftColor = h.isHard
              ? "#ff8f8f"                                 // red-500 — hard breach always red
              : h.isSoft
              ? (h.drift < 0 ? "#e0ac6c" : "#ff8f8f")   // yellow-400 / orange-500
              : "#5fd9c0"                                 // green-500
            return (
              <div key={h.ticker}>
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-1.5">
                    <div className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: h.color }} />
                    <span className="text-[11px] font-bold">{h.ticker}</span>
                  </div>
                  <span className="text-[11px] tabular-nums" style={{ color: driftColor }}>
                    {h.actualPct.toFixed(1)}% / {h.targetPct.toFixed(1)}%
                  </span>
                </div>
                <div className="relative h-1.5 rounded-full bg-muted overflow-hidden">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bar-fill transition-all"
                    style={{ width: `${Math.min(100, (h.actualPct / 70) * 100)}%`, backgroundColor: driftColor }}
                  />
                  {/* Target marker */}
                  <div
                    className="absolute inset-y-0 w-0.5 bg-foreground/40"
                    style={{ left: `${Math.min(100, (h.targetPct / 70) * 100)}%` }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
    </div>
  </Shell>
    )
}
