import { NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { getSession } from "@/lib/session"
import { fetchFlexPositions } from "@/lib/ibkr-flex"
import { ibkrCredentialsFor } from "@/lib/ibkr-config"
import { db } from "@/lib/db"
import { activePortfolioContext } from "@/lib/active-portfolio"
import { instrumentIdentity } from "@/lib/instrument-identity"
import { assertCanMutateOwner } from "@/lib/mutation-auth"
import { canSyncWithIbkr, recordIbkrSync, getTimeUntilNextIbkrSync, formatTimeRemaining } from "@/lib/ibkr-rate-limiter"
import { recordSyncAttempt } from "@/lib/sync-status"
import { applyFlexPositionsForUser, positionsClosedByReport } from "@/lib/holdings-sync"
import { getCachedUsdSgdRate, getCachedEurSgdRate, convertToSgd, isConvertibleToSgd } from "@/lib/fx-cache"
import { cacheFlexPreview, takeFlexPreview } from "@/lib/ibkr-flex-preview-cache"
import type { FlexPosition, FlexCashBalance } from "@/lib/ibkr-flex"

// lib/ibkr-flex.ts's own retry budget for ONE report is up to 3 SendRequest attempts (waits
// 5s/12s) then up to 3 GetStatement polls (waits 5s/7s/7s) — roughly 40-45s worst case. 30s
// here was shorter than that: a genuinely-transient IBKR hiccup the retry logic is designed to
// absorb could instead get this whole function killed mid-retry by Vercel's platform timeout,
// which surfaces to the user as a bare "Network error" rather than the actual IBKR message.
// 60 comfortably covers that ~45s worst case for the single Flex round-trip this route makes
// (unlike app/api/cron/sync-holdings/route.ts, which fetches multiple books/reports
// sequentially and needs more).
export const maxDuration = 60

export async function POST() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 })
  const active = await activePortfolioContext(session)
  // Portfolio switching is owner-aware: use the active portfolio's IBKR account,
  // not merely the signed-in user's default portfolio.
  const { token, positionsQuery: queryId } = ibkrCredentialsFor(active.constitutionId)

  if (!token || !queryId) {
    // Name the RIGHT variables for the active portfolio — SBR runs on its own IBKR
    // account (IBKR_SBR_FLEX_*), and telling Dami to set the Atlas vars is a trap.
    const isSbr = active.constitutionId === "silicon-brick-road"
    return NextResponse.json(
      {
        error: `The IBKR connection for this portfolio isn't set up yet. Add ${
          isSbr ? "IBKR_SBR_FLEX_TOKEN and IBKR_SBR_FLEX_QUERY_ID" : "IBKR_FLEX_TOKEN and IBKR_FLEX_QUERY_ID"
        } in the server settings, then try again.`,
      },
      { status: 503 }
    )
  }

  // The preview costs exactly as much IBKR quota as the commit does — a SendRequest plus up
  // to three GetStatement polls — so it is gated on the same 6-hour window. Leaving it open
  // let an unlimited number of previews run between two rate-limited commits, which is how a
  // token reaches IBKR error 1018 ("Too many requests have been made from this token")
  // without anyone appearing to sync.
  const previewGate = await canSyncWithIbkr(active.owner.id)
  if (!previewGate) {
    const remaining = formatTimeRemaining(await getTimeUntilNextIbkrSync(active.owner.id))
    return NextResponse.json(
      { error: `IBKR sync rate limited: Please wait ${remaining} before syncing again` },
      { status: 429 },
    )
  }

  const result = await fetchFlexPositions(token, queryId)
  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 502 })
  }

  // Handed to the commit below, so confirming this preview costs one Flex request instead
  // of two — see lib/ibkr-flex-preview-cache.ts for why this exists and why a miss is safe.
  cacheFlexPreview<FlexPosition[]>("positions", active.owner.id, active.constitutionId, result.positions)
  cacheFlexPreview<FlexCashBalance[]>("cash", active.owner.id, active.constitutionId, result.cashBalances)

  // Fetch user holdings to match symbols
  const holdings = await db.holding.findMany({
    where: { userId: active.owner.id },
    include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
  })

  const holdingMap = new Map(holdings.map((h) => [h.ticker.toUpperCase(), h]))

  // positionValue/costBasis/unrealizedPnl arrive in the position's OWN trading currency, not
  // pre-converted to SGD despite the field names (see convertToSgd's doc comment) — convert
  // here so the confirm-preview modal shows the same true SGD figures the PUT handler saves.
  const usdSgdRate = await getCachedUsdSgdRate()
  // DBMFE (SBR's managed-futures sleeve) is IBKR's "R EUR" share class — the one governed
  // fund actually reported in EUR by the brokerage. See convertToSgd's doc comment.
  const eurSgdRate = await getCachedEurSgdRate()

  // Build preview payload — let the client confirm before writing
  const positions = result.positions.map((pos) => {
    // Venue-ambiguous symbols (e.g. SMH US vs SMH UCITS) only resolve correctly via
    // ISIN/CUSIP/exchange — match on the identity-resolved ticker first, falling back to
    // the raw symbol for any row not yet self-healed onto its resolved ticker (see PUT
    // below, which already resolves identity the same way).
    const identity = instrumentIdentity({ symbol: pos.symbol, isin: pos.isin, cusip: pos.cusip, exchange: pos.exchange, conid: pos.conid })
    const holding = holdingMap.get(identity.ticker) ?? holdingMap.get(pos.symbol.toUpperCase())
    if (!isConvertibleToSgd(pos.currency, eurSgdRate)) {
      console.warn(`[sync-ibkr] ${pos.symbol} reported in unhandled currency "${pos.currency}" — preview value unconverted`)
    }
    return {
      symbol:        pos.symbol,
      units:         pos.units,
      markPrice:     pos.markPrice,
      positionValue: convertToSgd(pos.positionValue, pos.currency, usdSgdRate, eurSgdRate),
      currency:      pos.currency,
      costBasis:     pos.costBasis != null ? convertToSgd(pos.costBasis, pos.currency, usdSgdRate, eurSgdRate) : pos.costBasis,
      unrealizedPnl: pos.unrealizedPnl != null ? convertToSgd(pos.unrealizedPnl, pos.currency, usdSgdRate, eurSgdRate) : pos.unrealizedPnl,
      holdingId:     holding?.id ?? null,
      matched:       !!holding,
      prevUnits:     holding?.snapshots[0]?.units ?? null,
      prevPrice:     holding?.snapshots[0]?.price ?? null,
    }
  })

  // What the report does NOT contain is as much a fact as what it does: a Flex positions
  // report is the complete set of open positions, so a funded row no line claims has been
  // sold. Surface those here so the owner sees the closures BEFORE confirming — the commit
  // reaches this same verdict through the same function, so preview and write cannot drift.
  const closing = positionsClosedByReport(holdings, result.positions)

  return NextResponse.json({
    positions,
    closing,
    accountId:  result.accountId,
    reportDate: result.reportDate,
  })
}

// Confirm endpoint — called after user reviews the preview
export async function PUT(req: Request) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 })
  const active = await activePortfolioContext(session)
  try { assertCanMutateOwner(session, active.owner.id) } catch { return NextResponse.json({ error: "Read-only portfolio access" }, { status: 403 }) }

  // ── Rate Limiting Check ──────────────────────────────────────────────────
  // Server-side enforcement: 6-hour minimum between IBKR syncs per user
  const canSync = await canSyncWithIbkr(active.owner.id)
  if (!canSync) {
    const timeUntilNext = await getTimeUntilNextIbkrSync(active.owner.id)
    const remaining = formatTimeRemaining(timeUntilNext)
    return NextResponse.json(
      { error: `IBKR sync rate limited: Please wait ${remaining} before syncing again` },
      { status: 429 }
    )
  }

  const body = await req.json() as {
    positions: Array<{ holdingId?: string | null; symbol?: string; units: number; markPrice: number; positionValue: number; costBasis?: number | null; unrealizedPnl?: number | null }>
  }

  if (!body.positions?.length) {
    return NextResponse.json({ error: "No positions provided" }, { status: 400 })
  }

  // Confirmation selects positions; it never authorises client-supplied money values.
  // Persist only server-side rows: the report cached from the preview that produced this
  // confirm, or — on a miss — a fresh fetch exactly as before this cache existed. Either way
  // the data below came from OUR server calling Flex, never from the request body.
  const {token,positionsQuery}=ibkrCredentialsFor(active.constitutionId)
  if(!token||!positionsQuery)return NextResponse.json({error:"IBKR positions query is not configured"},{status:503})
  const cached = takeFlexPreview<FlexPosition[]>("positions", active.owner.id, active.constitutionId)
  const cachedCash = takeFlexPreview<FlexCashBalance[]>("cash", active.owner.id, active.constitutionId)
  let freshPositions: FlexPosition[]
  let freshCash: FlexCashBalance[]
  if (cached) {
    freshPositions = cached
    // A cash-cache miss alongside a positions-cache hit shouldn't happen (both are cached
    // together in the GET above) but isn't fatal either way — cash simply doesn't update
    // this cycle rather than blocking the position write it has nothing to do with.
    freshCash = cachedCash ?? []
  } else {
    const fresh=await fetchFlexPositions(token,positionsQuery)
    if(!fresh.success){
      await recordSyncAttempt(active.owner.id,"positions","failure",fresh.error)
      return NextResponse.json({error:fresh.error},{status:502})
    }
    freshPositions = fresh.positions
    freshCash = fresh.cashBalances
  }
  const selected=new Map(body.positions.map(p=>[p.symbol?.trim().toUpperCase(),p.holdingId??null]))
  const authoritative=freshPositions.filter(p=>selected.has(p.symbol.trim().toUpperCase()))
  if(!authoritative.length)return NextResponse.json({error:"Selected positions were not present in the refreshed IBKR report"},{status:409})

  // The write is the SAME function the scheduled sync uses — including its auto-close pass,
  // which is the whole point of delegating. The bespoke loop this replaces only ever touched
  // positions the report CONTAINED, so a holding that had left the account kept its last
  // snapshot as the latest one forever: SMH.US sat at 19 units for weeks after the §5.6
  // migration, and no amount of refreshing could clear it, because "I sold this" was not a
  // thing any sync could say. Absence is the sale.
  //
  // It reconciles the WHOLE account rather than the previewed subset, deliberately — a sale
  // cannot be inferred from a subset. Nothing is lost: the modal has no per-position deselect
  // and always posts every previewed row, and `authoritative` above still proves the report
  // the owner reviewed is the report being written.
  //
  // Delegating also picks up three things this route never did: one broker line claims exactly
  // one holding row (the SMH / SMH.US double-match), ticker self-heal onto the identity-resolved
  // value with its occupied-key guard, and instrumentStatus maintenance. Forex rows are already
  // dropped at parse time (lib/ibkr-flex.ts), so no filter is needed here.
  const { snapshots: updated, created, closed } = await applyFlexPositionsForUser(active.owner.id, freshPositions, freshCash)

  for (const p of ["/", "/portfolio", "/compliance", "/contributions", "/next", "/reports", "/forecast", "/risk", "/mission-control"]) {
    revalidatePath(p)
  }

  // Record sync for rate limiting
  await recordIbkrSync(active.owner.id)
  await recordSyncAttempt(active.owner.id, "positions", "success")

  return NextResponse.json({ updated, created, closed })
}

