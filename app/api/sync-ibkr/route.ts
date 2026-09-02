import { NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { getSession } from "@/lib/session"
import { fetchFlexPositions, isForexRow } from "@/lib/ibkr-flex"
import { ibkrCredentialsFor } from "@/lib/ibkr-config"
import { db } from "@/lib/db"
import { activePortfolioContext } from "@/lib/active-portfolio"
import { instrumentIdentity } from "@/lib/instrument-identity"
import { assertCanMutateOwner } from "@/lib/mutation-auth"
import { canSyncWithIbkr, recordIbkrSync, getTimeUntilNextIbkrSync, formatTimeRemaining } from "@/lib/ibkr-rate-limiter"
import { recordSyncAttempt } from "@/lib/sync-status"
import { upsertSnapshotToday } from "@/lib/holdings-sync"
import { getCachedUsdSgdRate, convertToSgd, isConvertibleToSgd } from "@/lib/fx-cache"

// Allow up to 30s for the FLEX polling loop
export const maxDuration = 30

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

  // Build preview payload — let the client confirm before writing
  const positions = result.positions.map((pos) => {
    // Venue-ambiguous symbols (e.g. SMH US vs SMH UCITS) only resolve correctly via
    // ISIN/CUSIP/exchange — match on the identity-resolved ticker first, falling back to
    // the raw symbol for any row not yet self-healed onto its resolved ticker (see PUT
    // below, which already resolves identity the same way).
    const identity = instrumentIdentity({ symbol: pos.symbol, isin: pos.isin, cusip: pos.cusip, exchange: pos.exchange, conid: pos.conid })
    const holding = holdingMap.get(identity.ticker) ?? holdingMap.get(pos.symbol.toUpperCase())
    if (!isConvertibleToSgd(pos.currency)) {
      console.warn(`[sync-ibkr] ${pos.symbol} reported in unhandled currency "${pos.currency}" — preview value unconverted`)
    }
    return {
      symbol:        pos.symbol,
      units:         pos.units,
      markPrice:     pos.markPrice,
      positionValue: convertToSgd(pos.positionValue, pos.currency, usdSgdRate),
      currency:      pos.currency,
      costBasis:     pos.costBasis != null ? convertToSgd(pos.costBasis, pos.currency, usdSgdRate) : pos.costBasis,
      unrealizedPnl: pos.unrealizedPnl != null ? convertToSgd(pos.unrealizedPnl, pos.currency, usdSgdRate) : pos.unrealizedPnl,
      holdingId:     holding?.id ?? null,
      matched:       !!holding,
      prevUnits:     holding?.snapshots[0]?.units ?? null,
      prevPrice:     holding?.snapshots[0]?.price ?? null,
    }
  })

  return NextResponse.json({
    positions,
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
  // Re-fetch the Flex report and persist only the fresh server-side rows.
  const {token,positionsQuery}=ibkrCredentialsFor(active.constitutionId)
  if(!token||!positionsQuery)return NextResponse.json({error:"IBKR positions query is not configured"},{status:503})
  const fresh=await fetchFlexPositions(token,positionsQuery)
  if(!fresh.success){
    await recordSyncAttempt(active.owner.id,"positions","failure",fresh.error)
    return NextResponse.json({error:fresh.error},{status:502})
  }
  const selected=new Map(body.positions.map(p=>[p.symbol?.trim().toUpperCase(),p.holdingId??null]))
  const authoritative=fresh.positions.filter(p=>selected.has(p.symbol.trim().toUpperCase()))
  if(!authoritative.length)return NextResponse.json({error:"Selected positions were not present in the refreshed IBKR report"},{status:409})

  // positionValue/costBasis/unrealizedPnl arrive in the position's OWN trading currency, not
  // pre-converted to SGD despite the field names — see convertToSgd's doc comment.
  const usdSgdRate = await getCachedUsdSgdRate()

  let updated = 0
  let created = 0
  for (const pos of authoritative) {
    // Never persist a forex / cash balance as a holding (see isForexRow).
    if (pos.symbol && isForexRow(pos.symbol)) continue
    // Resolve the holding: by id, else by symbol, else CREATE it (new ticker like IBIT).
    let holdingId: string | null = null
    const requestedHoldingId=selected.get(pos.symbol.trim().toUpperCase())
    if (requestedHoldingId) {
      const h = await db.holding.findFirst({ where: { id: requestedHoldingId, userId: active.owner.id } })
      if (h) holdingId = h.id
    }
    if (!holdingId) {
      const identity=instrumentIdentity({symbol:pos.symbol,isin:pos.isin,cusip:pos.cusip,exchange:pos.exchange,conid:pos.conid})
      const sym = identity.ticker
      // No unique constraint on (userId, ticker) — find-first immediately before create
      // keeps a concurrent import/sync from minting a duplicate Holding row.
      const existing = await db.holding.findFirst({ where: { userId: active.owner.id, ticker: sym } })
      if (existing) {
        holdingId = existing.id
      } else {
        const h = await db.holding.create({
          data: { userId: active.owner.id, ticker: sym, displayTicker:identity.displayTicker,instrumentKey:identity.instrumentKey,isin:identity.isin,cusip:identity.cusip,exchange:identity.exchange,ibkrConid:identity.ibkrConid,name: sym, targetPct: 0, hardCapPct: null, toleranceBand: 2.5, color: "#64748b" },
        })
        holdingId = h.id
        created++
      }
    }

    if (!isConvertibleToSgd(pos.currency)) {
      console.warn(`[sync-ibkr] ${pos.symbol} reported in unhandled currency "${pos.currency}" — value/cost basis stored unconverted`)
    }
    // upsertSnapshotToday (not a raw create): keeps the one-snapshot-per-holding-per-day
    // invariant the value-history chart depends on, and carries cost-basis provenance
    // forward correctly when this specific position happens to omit it.
    await upsertSnapshotToday(holdingId, {
      units: pos.units,
      price: pos.markPrice,
      value: convertToSgd(pos.positionValue, pos.currency, usdSgdRate),
      costBasis: pos.costBasis != null ? convertToSgd(pos.costBasis, pos.currency, usdSgdRate) : null,
      unrealizedPnl: pos.unrealizedPnl != null ? convertToSgd(pos.unrealizedPnl, pos.currency, usdSgdRate) : null,
      ...(pos.costBasis != null ? { costBasisSource: "ibkr", costBasisAsOf: new Date() } : {}),
    })
    updated++
  }

  for (const p of ["/", "/portfolio", "/compliance", "/contributions", "/next", "/reports", "/forecast", "/risk", "/mission-control"]) {
    revalidatePath(p)
  }

  // Record sync for rate limiting
  await recordIbkrSync(active.owner.id)
  await recordSyncAttempt(active.owner.id, "positions", "success")

  return NextResponse.json({ updated, created })
}
