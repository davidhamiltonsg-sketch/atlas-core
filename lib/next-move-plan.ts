// ─────────────────────────────────────────────────────────────────────────────
// This month's constitution-permitted action — extracted from app/next/page.tsx so a
// second surface (Mission Control) can show the same plan without re-deriving it. Two
// copies of "what should this month's cash buy" is exactly the failure mode the rest of
// this codebase keeps finding and fixing under different names — one function, one job.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { computeNextBestMove, computeMarketAwareDca, type PositionInput, type NextMove, type DcaPlan } from "@/lib/next-best-move"
import { computeSbrNextMove, computeSbrDca, sbrRoute, sbrLadderStatuses, type SbrPosition, type SbrLadderStepStatus } from "@/lib/sbr-engine"
import { computeLadder, type LadderInstruction } from "@/lib/ladder"
import { computeLookThrough, worstLookThroughBreach, worstLookThroughApproach, largestContributor } from "@/lib/look-through"
import { refreshedLookThroughData } from "@/lib/look-through-data"
import { SILICON_BRICK_ROAD as SBR } from "@/lib/constitutions"
import { ATLAS_SPEC, SBR_SPEC } from "@/lib/portfolio-spec"
import { planWholeSharePurchases, type DcaPrice } from "@/lib/dca-cash-bank"
import { executionCostReserveSgd } from "@/lib/constants"
import { getCachedUsdSgdRate } from "@/lib/fx-cache"
import { getSbrMarketData } from "@/lib/sbr-market"
import { planPriceIsTrustworthy, priceDisagreementPct, planSnapshotAgeDays, resolveLatestPrice } from "@/lib/sbr-currency"
import { money, convert } from "@/lib/money"
import { formatCurrency } from "@/lib/utils"
import { sgtToday, sgtMonthKey, dealingWindowStatus } from "@/lib/sgt-date"
import { foldDuplicateHoldings } from "@/lib/holding-duplicates"

const SBR_FUND_TICKERS = SBR.funds.map((f) => f.ticker)

function fmtDay(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })
}

export async function computeNextMovePlan(userId: string, constitutionId: string) {
  const isSbr = constitutionId === "silicon-brick-road"
  const [rawHoldings, owner, cashBank] = await Promise.all([
    db.holding.findMany({ where: { userId }, include: { snapshots: { orderBy: { date: "desc" }, take: 1 } } }),
    db.user.findUnique({ where: { id: userId }, select: { monthlyContribution: true } }),
    db.dcaCashBank.findUnique({ where: { userId_constitutionId_currency: { userId, constitutionId, currency: "SGD" } } }),
  ])
  // Duplicate same-ticker rows fold into one row (units/value summed) — keeps the
  // whole-share planner's per-ticker price map coherent. See lib/holding-duplicates.ts.
  const holdings = foldDuplicateHoldings(rawHoldings)
  const totalValue = holdings.reduce((s, h) => s + (h.snapshots[0]?.value ?? 0), 0)
  const bankBalance = cashBank?.balance ?? 0

  // Plan amount. Atlas: the owner setting is USD (Art. III — US$3,000/month; reporting is
  // SGD), converted once at the declared money boundary. SBR: the plan is SGD natively.
  const planAmount = owner?.monthlyContribution ?? (isSbr ? SBR_SPEC.monthlyContribution : ATLAS_SPEC.monthlyContribution)
  const usdSgdRate = isSbr ? 1 : await getCachedUsdSgdRate()
  const amountSgd = isSbr ? planAmount : convert(money(planAmount, "USD"), "SGD", usdSgdRate).amount
  const amountPrimary = formatCurrency(planAmount, isSbr ? "SGD" : "USD")
  const amountSecondary = isSbr ? null : `≈ ${formatCurrency(amountSgd, "SGD")} at ${usdSgdRate.toFixed(4)}`

  let move: NextMove
  let dca: DcaPlan
  let ladder: LadderInstruction | null = null
  let sbrStepStatuses: Record<number, SbrLadderStepStatus> | null = null
  if (isSbr) {
    // Mirror the SBR dashboard/digest position build (registry ranges over DB bands).
    const positions: SbrPosition[] = holdings
      .filter((h) => SBR_FUND_TICKERS.includes(h.ticker))
      .map((h) => {
        const f = SBR.funds.find((x) => x.ticker === h.ticker)
        const value = h.snapshots[0]?.value ?? 0
        return {
          ticker: h.ticker, name: h.name, color: f?.color ?? h.color, value,
          actualPct: totalValue > 0 ? (value / totalValue) * 100 : 0,
          targetPct: h.targetPct,
          rangeLow: f?.rangeLow ?? h.targetPct - h.toleranceBand,
          rangeHigh: f?.rangeHigh ?? h.targetPct + h.toleranceBand,
          hardCap: h.hardCapPct, floor: f?.floor,
          // No live quote is fetched here — this price IS the snapshot price, so it
          // carries snapshot provenance with the fund's native currency (EUR for
          // DBMFE), never a bare "SGD" label. See lib/sbr-currency.ts.
          ...resolveLatestPrice(undefined, h.snapshots[0]?.price ?? 0, h.ticker), hi52: 0,
        }
      })
    move = computeSbrNextMove(positions, totalValue)
    dca = computeSbrDca(positions, amountSgd)
    // Which of SBR's six documented decision-ladder rules governs this month's routing —
    // mirrors sbrRoute's own real control flow (lib/sbr-engine.ts), so a step can never be
    // shown as checked/clear when the engine never actually evaluated it.
    const branch = sbrRoute(positions, totalValue)
    sbrStepStatuses = sbrLadderStatuses(branch.tag)
  } else {
    // Mirror how app/page.tsx builds engine inputs (Bitcoin-sleeve merge happens inside).
    const moveInputs: PositionInput[] = holdings.map((h) => {
      const value = h.snapshots[0]?.value ?? 0
      return {
        ticker: h.ticker, name: h.name, color: h.color, value,
        actualPct: totalValue > 0 ? (value / totalValue) * 100 : 0,
        targetPct: h.targetPct, hardCapPct: h.hardCapPct ?? null,
        toleranceBand: h.toleranceBand ?? 2.5,
        latestPrice: h.snapshots[0]?.price ?? 0,
      }
    })
    // Look-through must be evaluated HERE, not just on the dashboard: this is the only
    // surface that prints every ladder rung, and it hosts the execution-logging button.
    // Without it, step 1 ("Hard limits and look-through") rendered CLEAR during a live §4
    // hard breach, because the breach branch in computeNextBestMove was unreachable.
    const refreshedLt = await refreshedLookThroughData()
    const lookThrough = computeLookThrough(
      moveInputs.map((p) => ({ ticker: p.ticker, actualPct: p.actualPct })),
      new Date(), refreshedLt.updatedAt, refreshedLt.weights,
    )
    const ltBreach = worstLookThroughBreach(lookThrough)
    const lookThroughBreach = ltBreach
      ? {
          label: ltBreach.label, pct: ltBreach.pct, hard: ltBreach.hard,
          trimTicker: largestContributor(
            ltBreach.key,
            lookThrough.companies.some((c) => c.key === ltBreach.key) ? "company" : "sector",
            moveInputs,
          ),
        }
      : undefined
    const ltApproach = worstLookThroughApproach(lookThrough)
    const lookThroughSoftWarning = ltApproach
      ? { label: ltApproach.label, pct: ltApproach.pct, soft: ltApproach.soft }
      : undefined

    move = computeNextBestMove(moveInputs, planAmount, { lookThroughBreach })
    dca = computeMarketAwareDca(moveInputs, amountSgd, { lookThroughBreach })
    // Same ladder build as the monthly reminder cron — allocation/drift view, no market overlay.
    ladder = computeLadder(moveInputs, totalValue, { lookThroughHardBreach: lookThroughBreach, lookThroughSoftWarning, lookThroughEvaluated: true })
  }

  // Whole-share plan: bank + this month's cash against SGD prices. Snapshot prices are
  // quoted in each instrument's trading currency (USD/EUR), so the robust SGD price per
  // unit is the snapshot's SGD value divided by units.
  const sgdPriceOf = new Map<string, number>(
    holdings.map((h) => {
      const s = h.snapshots[0]
      return [h.ticker, s && s.units > 0 && s.value > 0 ? s.value / s.units : 0]
    }),
  )
  // fxToBank stays 1 because sgdPriceOf is ALREADY SGD (snapshot value / units), so the
  // exchange rate is baked into the price. What was missing is the cost of EXECUTING the
  // order — commission plus the SGD-to-trading-currency conversion — which this passed as 0.
  //
  // At zero the planner bought as many whole units as the raw cash allowed and produced an
  // instruction the account could not settle: the debit landed over budget by exactly the
  // fees, and the shortfall came out of the following month. planWholeSharePurchases has
  // taken a commission since it was written; Atlas was the one caller passing nothing.
  const prices: DcaPrice[] = [...sgdPriceOf].map(([ticker, price]) => ({
    ticker,
    price,
    fxToBank: 1,
    commission: executionCostReserveSgd(bankBalance + amountSgd),
  }))
  const plan = planWholeSharePurchases(dca, prices, bankBalance, amountSgd)
  const instruction = plan.instructions.find((i) => i.ticker === move.ticker) ?? plan.instructions[0] ?? null

  // The ticker the cash actually buys. When a cap/ceiling fires, move.ticker names the
  // paused fund while the DCA plan routes the money to the eligible destination — the
  // share tile, plan line and log button must all follow the destination.
  const buyTicker = instruction?.ticker ?? (dca.allocations.find((a) => a.amount > 0)?.ticker ?? move.ticker)
  const selectedSgdPrice = instruction
    ? instruction.securityCost / Math.max(1, instruction.units)
    : buyTicker ? (sgdPriceOf.get(buyTicker) ?? 0) : 0
  let shares: number | null = instruction ? instruction.units : selectedSgdPrice > 0 ? 0 : null

  // ── Mixing guard (16 Nov 2026, issue #120) ──────────────────────────────
  // The plan's share count is built from snapshot SGD prices (value / units).
  // A snapshot price carries no currency guarantee — DBMFE's €132.76 quote was
  // once stored as S$132.76, which would have produced 106 units instead of 2.
  // Cross-check the buy ticker's snapshot price against the live SGD-converted
  // quote before publishing a share count: a stale snapshot, or a live price
  // that disagrees with the snapshot by more than 20%, blocks the count
  // (shares: null + a reason) instead of mixing the two sources into one number.
  // A stale live feed alone does not block — the plan is then snapshot-only and
  // labelled as such. Atlas (USD book) is exempt: its snapshots are IBKR-synced,
  // not hand-entered, and its prices are USD-denominated throughout.
  let planBlockedReason: string | null = null
  let planStaleNote: string | null = null
  let priceSource: "snapshot" | "blocked" = "snapshot"
  let priceDisagreement: number | null = null
  let snapshotAgeDays: number | null = null
  if (isSbr && buyTicker) {
    // The guard judges the BUY ticker's own snapshot age — the freshest holding's
    // date (the previous read) let a stale buy-ticker price pass whenever any other
    // holding had been updated recently.
    snapshotAgeDays = planSnapshotAgeDays(
      holdings.map((h) => ({ ticker: h.ticker, date: h.snapshots[0]?.date ?? null })),
      buyTicker,
    )
    let marketStale = true
    let liveSgd = 0
    try {
      const market = await getSbrMarketData()
      marketStale = market.stale
      liveSgd = market.positions[buyTicker]?.price ?? 0
    } catch {
      // Live feed unreachable: fall through with marketStale=true — the plan
      // stays snapshot-only and is labelled, never silently live.
      marketStale = true
    }
    const snapshotSgd = sgdPriceOf.get(buyTicker) ?? 0
    priceDisagreement = liveSgd > 0 ? priceDisagreementPct(snapshotSgd, liveSgd) : null
    const trust = planPriceIsTrustworthy({ snapshotAgeDays, marketStale, disagreementPct: priceDisagreement })
    planStaleNote = trust.staleNote
    if (!trust.ok) {
      planBlockedReason = trust.reason
      priceSource = "blocked"
      shares = null
    }
    // No "live" branch: the share count is always computed from snapshot SGD
    // prices — a live quote that agrees only confirms the snapshot, it does
    // not become the price the count was computed from. Calling the source
    // "live" would re-introduce the mixing this guard exists to prevent.
  }

  let planLine: string | null = null
  if (planBlockedReason) {
    planLine = null
  } else if (buyTicker && selectedSgdPrice > 0 && shares !== null) {
    const carry = formatCurrency(plan.closingBank, "SGD")
    planLine = isSbr
      ? `Set-aside cash ${formatCurrency(bankBalance, "SGD")} + this month's ${formatCurrency(amountSgd, "SGD")} buys ${shares} whole share${shares === 1 ? "" : "s"} of ${buyTicker}; ${carry} waits for next time.`
      : `Cash bank ${formatCurrency(bankBalance, "SGD")} + this month ${formatCurrency(amountSgd, "SGD")} ≈ ${shares} whole share${shares === 1 ? "" : "s"} of ${buyTicker} at ${formatCurrency(selectedSgdPrice, "SGD")}; ${carry} carries forward.`
  }

  // Dealing window — Singapore-anchored, from the one canonical getDealingWindow.
  const today = sgtToday()
  const window = dealingWindowStatus(today)
  let windowLabel: string
  if (window.isOpen) {
    windowLabel = `Closes ${fmtDay(window.closes)}`
  } else if (window.daysUntilOpen !== null) {
    windowLabel = `Opens in ${window.daysUntilOpen} day${window.daysUntilOpen === 1 ? "" : "s"} — ${fmtDay(window.opens)}`
  } else {
    const next = dealingWindowStatus({ y: today.y, m: today.m + 1, d: 1 })
    windowLabel = `This month's window has closed — next opens ${fmtDay(next.opens)}`
  }

  // Execution loop — has this month's purchase already been logged?
  const monthMarker = `[this-month:${sgtMonthKey(new Date())}]`
  const logged = await db.governanceLog.findFirst({
    where: { userId, event: "TRADE_EXECUTED", details: { contains: monthMarker } },
    select: { id: true },
  })

  return {
    move, ladder, sbrStepStatuses, amountPrimary, amountSecondary, shares, selectedSgdPrice, planLine, buyTicker,
    windowOpen: window.isOpen, windowLabel,
    daysToWindow: window.isOpen ? null : window.daysUntilOpen,
    windowClosesLabel: window.windowClosesLabel,
    planAmount, alreadyLogged: logged !== null,
    // Price provenance for the share count (SBR only; null for Atlas).
    planBlockedReason, planStaleNote, priceSource, priceDisagreementPct: priceDisagreement, snapshotAgeDays,
  }
}

export type NextMovePlan = Awaited<ReturnType<typeof computeNextMovePlan>>
