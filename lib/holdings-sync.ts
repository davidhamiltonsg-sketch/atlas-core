import { db } from "@/lib/db"
import { CORE_TICKERS } from "@/lib/approved-alternatives"
import { fetchFlexPositions, fetchFlexActivity, isForexRow, type FlexPosition, type FlexCashBalance } from "@/lib/ibkr-flex"
import { constitutionIdForEmail, SILICON_BRICK_ROAD } from "@/lib/constitutions"
import { CORE_DEFAULTS } from "@/lib/core-holdings"
import { instrumentIdentity, GOVERNED_LINE_ALIASES, type SleeveScope, type InstrumentIdentity } from "@/lib/instrument-identity"
import { mandatedSleeveFor } from "@/lib/ratified/divergence"
import { recordDcaBankMovement } from "@/lib/dca-bank-service"
import { portfolioOwner } from "@/lib/active-portfolio"
import { ibkrCredentialsFor } from "@/lib/ibkr-config"
import { getCachedUsdSgdRate, getCachedEurSgdRate, convertToSgd, isConvertibleToSgd, sgdRateFor } from "@/lib/fx-cache"
import { canSyncWithIbkr } from "@/lib/ibkr-rate-limiter"
import { sgtDayKey } from "@/lib/sgt-date"
import {
  parseFlexDate, naturalKey, executionNaturalKey,
  selectExecutionsToImport, selectStaleDuplicateTrades, type ExistingTradeRow,
} from "@/lib/ingest-dedup"

// CORE_DEFAULTS (the governed-ticker seed metadata) lives in lib/core-holdings.ts so the
// contract checks can import it db-free and assert it matches the constitution's caps.

/**
 * True for a duplicate-key failure on Holding's @@unique([userId, ticker]).
 *
 * Holding DOES carry that constraint (prisma/schema.prisma). Three call sites here used to
 * claim it did not, and relied on a find-first immediately before create to stay safe. That
 * is a check-then-act race, not a guard: when the twice-daily sync-holdings cron and a page
 * render both look for the same missing row, both see nothing, both insert, and the loser
 * threw a 500 out of the render — which is what took the home page down (digest 655063161).
 *
 * The loser's insert failing is the correct outcome; crashing on it is not. The row it wanted
 * now exists, seeded identically by the winner, so the work is done and the failure is a no-op.
 *
 * Matched on both shapes because Prisma's libSQL adapter does not reliably normalise this to
 * P2002 — in production it surfaced as a raw DriverAdapterError carrying the SQLite text.
 */
export function isDuplicateHoldingError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false
  if ((err as { code?: unknown }).code === "P2002") return true
  const own = err instanceof Error ? err.message : ""
  const causeMessage = (err as { cause?: { message?: unknown } }).cause?.message
  const text = `${own} ${typeof causeMessage === "string" ? causeMessage : ""}`
  return text.includes("UNIQUE constraint failed") && text.includes("Holding.userId")
}

/**
 * Make sure every Atlas Core governed ticker exists as a holding for a user (creating any gaps
 * at 0 units), and keep each existing row's PRESENTATION (name, colour) in sync with the seed —
 * so a rebrand of the fund palette self-heals rows seeded under the old colours. Rule numbers
 * (targets/caps) are never touched here. Atlas Core ONLY — silently returns 0 for SBR users to
 * prevent cross-contamination. Idempotent.
 */
export async function ensureCoreHoldings(userId: string): Promise<number> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } })
  if (!user || constitutionIdForEmail(user.email) !== "atlas-core") return 0

  let created = 0
  for (const ticker of CORE_TICKERS) {
    // Fast path: the common case is fully provisioned and in sync, so it must cost one read
    // and zero writes. The create below handles the case where a concurrent caller wins.
    const existing = await db.holding.findFirst({ where: { userId, ticker } })
    const d = CORE_DEFAULTS[ticker] ?? { name: ticker, targetPct: 0, hardCapPct: null, toleranceBand: 2.5, color: "#64748b" }
    if (existing) {
      if (existing.color !== d.color || existing.name !== d.name || existing.targetPct !== d.targetPct || existing.hardCapPct !== d.hardCapPct || existing.toleranceBand !== d.toleranceBand) {
        await db.holding.update({ where: { id: existing.id }, data: { color: d.color, name: d.name, targetPct: d.targetPct, hardCapPct: d.hardCapPct, toleranceBand: d.toleranceBand, instrumentStatus: "ACTIVE" } })
      }
      continue
    }
    try {
      const h = await db.holding.create({ data: { userId, ticker, ...d } })
      await upsertSnapshotToday(h.id, { units: 0, price: 0, value: 0 })
      created++
    } catch (err) {
      if (!isDuplicateHoldingError(err)) throw err
      // A concurrent caller created it from the same CORE_DEFAULTS seed. Deliberately no
      // snapshot write: the winner may already have synced real units, and a zero snapshot
      // here would overwrite them.
    }
  }
  // Former governed rows must not receive new contributions under the current constitution.
  //
  // TWO conditions, not one. The v11 version demoted every ACTIVE row outside CORE_TICKERS to
  // LEGACY regardless of whether it held anything — so a real, funded position could be
  // relabelled a migration remnant by a single edit to a ticker list, and the legacy branch of
  // computeNextBestMove then returns with no contribution destination at all. ensureSbrPresentation
  // in this same file already gets this right; this is the same check, applied to Atlas.
  //
  // A VALUED row keeps its ACTIVE status and only loses its rule numbers: it stays in NAV,
  // stays visible at original cost basis, and simply stops being a contribution target. Only a
  // dead row — no units and no value — is demoted to LEGACY.
  const demotable = await db.holding.findMany({
    where: { userId, ticker: { notIn: [...CORE_TICKERS] }, instrumentStatus: "ACTIVE" },
    include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
  })
  for (const h of demotable) {
    const latest = h.snapshots[0]
    const dead = !latest || ((latest.units ?? 0) === 0 && (latest.value ?? 0) === 0)
    await db.holding.update({
      where: { id: h.id },
      data: dead
        ? { targetPct: 0, hardCapPct: null, instrumentStatus: "LEGACY" }
        : { targetPct: 0, hardCapPct: null },
    })
  }
  return created
}

/**
 * Keep an SBR user's holding rows in sync with the Silicon Brick Road registry:
 * presentation (name, colour) self-heals after a palette rebrand, and any governed fund
 * missing a row is CREATED at zero units with its constitutional target — so a fund added
 * by amendment (IBKR, v1.0) exists before the first IBKR sync instead of being minted by
 * the sync with a zero target. SBR ONLY (silently returns for Atlas users). Idempotent.
 */
export async function ensureSbrPresentation(userId: string): Promise<void> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } })
  if (!user || constitutionIdForEmail(user.email) !== "silicon-brick-road") return
  // One read up front: the common render-path case (everything already provisioned and
  // in sync) must cost a single query and zero writes.
  const rows = await db.holding.findMany({ where: { userId }, select: { id: true, ticker: true, name: true, color: true, targetPct: true, hardCapPct: true, toleranceBand: true } })
  const byTicker = new Map(rows.map((r) => [r.ticker, r]))
  for (const f of SILICON_BRICK_ROAD.funds) {
    // Constitutional soft band, per fund — NOT a hardcoded default: VWRA's wide 60–70
    // band (±5) is a deliberate constitutional choice and must survive seeding.
    const band = f.rangeHigh !== undefined && f.rangeLow !== undefined ? (f.rangeHigh - f.rangeLow) / 2 : 2.5
    const existing = byTicker.get(f.ticker)
    if (existing) {
      // Heal rule numbers as well as presentation (mirrors ensureCoreHoldings) — an
      // amendment that moves a target must reach rows seeded under the old numbers.
      if (
        existing.color !== f.color || existing.name !== f.name || existing.targetPct !== f.target ||
        existing.hardCapPct !== (f.hardCap ?? null) || existing.toleranceBand !== band
      ) {
        await db.holding.update({
          where: { id: existing.id },
          data: { color: f.color, name: f.name, targetPct: f.target, hardCapPct: f.hardCap ?? null, toleranceBand: band },
        })
      }
      continue
    }
    try {
      const h = await db.holding.create({
        data: {
          userId, ticker: f.ticker, name: f.name, targetPct: f.target,
          hardCapPct: f.hardCap ?? null, toleranceBand: band, color: f.color,
        },
      })
      await upsertSnapshotToday(h.id, { units: 0, price: 0, value: 0 })
    } catch (err) {
      if (!isDuplicateHoldingError(err)) throw err
      // As in ensureCoreHoldings: the winner seeded the same row, and writing a zero
      // snapshot now could clobber units it has already synced.
    }
  }

  // Retire redundant rows seeded under an OLD SBR mix (e.g. EQQQ 25% / SEMI 15%): a dead
  // row (no units, no value) outside the governed fund list must not keep a target — the
  // ledger hides dead rows only when their target is 0, so a stale target resurrects them
  // with phantom "underweight, redirect contributions" advice. Valued rows are never
  // touched (out-of-plan money stays visible in NAV), and snapshots/history are never
  // deleted — this only zeroes the rule numbers.
  const governedTickers = new Set<string>(SILICON_BRICK_ROAD.funds.map((f) => f.ticker))
  const staleRows = await db.holding.findMany({
    where: { userId, ticker: { notIn: [...governedTickers] }, OR: [{ targetPct: { not: 0 } }, { hardCapPct: { not: null } }] },
    include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
  })
  for (const h of staleRows) {
    const latest = h.snapshots[0]
    const dead = !latest || ((latest.units ?? 0) === 0 && (latest.value ?? 0) === 0)
    if (dead) {
      await db.holding.update({ where: { id: h.id }, data: { targetPct: 0, hardCapPct: null } })
    }
  }
}

/**
 * Write at most ONE snapshot per holding per day. If today's snapshot exists, update it
 * in place; otherwise create one. Keeps the value-history chart and the DB clean instead
 * of accumulating dozens of intraday rows from refresh-on-open.
 *
 * CURRENCY DISCIPLINE — `value` is authoritative SGD; `price` carries no currency
 * guarantee (instrument-currency marks, trading-currency quotes, or historical
 * SGD-conflated imports all exist in the column). Displays must derive S$ per-unit
 * from value/units, and writers whose price/value pairs can disagree (screenshot
 * import, IBKR-position refresh) must pass the price through valueConsistentPrice
 * (lib/unit-price.ts) so a misread price can never contradict the stored value.
 */
export async function upsertSnapshotToday(
  holdingId: string,
  data: {
    units: number; price: number; value: number
    costBasis?: number | null; unrealizedPnl?: number | null
    // Provenance for costBasis/unrealizedPnl — set only by an authoritative write (the IBKR
    // positions sync). Omitted (not explicit null) by every other caller, so it carries
    // forward below exactly like costBasis/unrealizedPnl themselves.
    costBasisSource?: string | null; costBasisAsOf?: Date | null
    // The SGD rate in effect when costBasis was captured (see lib/fx-cache.ts's sgdRateFor) —
    // must move in lockstep with costBasis itself, so it carries forward under the same rule.
    costBasisFxRate?: number | null
  },
): Promise<void> {
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const existing = await db.snapshot.findFirst({
    where: { holdingId, date: { gte: startOfDay } },
    orderBy: { date: "desc" },
  })
  if (existing) {
    await db.snapshot.update({
      where: { id: existing.id },
      data: { ...data, currency: "SGD", date: new Date() },
    })
  } else {
    // Cost basis / unrealised P&L don't move on a plain price refresh. When the caller
    // omits them (e.g. refreshLivePrices only ever passes units/price/value), carry
    // forward the prior snapshot's values instead of letting Prisma default a brand-new
    // row to null — otherwise the first refresh of every calendar day wiped cost basis
    // to null and the UI permanently read "Needs reconciliation" until the next full
    // IBKR sync. An explicitly-passed value (including null, e.g. zeroing a closed
    // position) is never overridden.
    const carryForward: { costBasis?: number | null; unrealizedPnl?: number | null; costBasisSource?: string | null; costBasisAsOf?: Date | null; costBasisFxRate?: number | null } = {}
    const carriesAny = !("costBasis" in data) || !("unrealizedPnl" in data) || !("costBasisSource" in data) || !("costBasisAsOf" in data) || !("costBasisFxRate" in data)
    if (carriesAny) {
      const prior = await db.snapshot.findFirst({ where: { holdingId }, orderBy: { date: "desc" } })
      if (prior) {
        if (!("costBasis" in data)) carryForward.costBasis = prior.costBasis
        if (!("unrealizedPnl" in data)) carryForward.unrealizedPnl = prior.unrealizedPnl
        if (!("costBasisSource" in data)) carryForward.costBasisSource = prior.costBasisSource
        if (!("costBasisAsOf" in data)) carryForward.costBasisAsOf = prior.costBasisAsOf
        if (!("costBasisFxRate" in data)) carryForward.costBasisFxRate = prior.costBasisFxRate
      }
    }
    await db.snapshot.create({
      data: { holdingId, ...carryForward, ...data, currency: "SGD", date: new Date() },
    })
  }
}

export interface IbkrSyncResult { ok: boolean; reason?: string; users: number; snapshots: number }

async function brokerPortfolioOwners(){
  const [atlas,sbr]=await Promise.all([portfolioOwner("atlas-core"),portfolioOwner("silicon-brick-road")])
  return [...new Map([atlas,sbr].filter((u):u is NonNullable<typeof u>=>!!u).map(u=>[u.id,{id:u.id,email:u.email}])).values()]
}

/**
 * Given an already-fetched (or already-parsed, e.g. from an emailed Flex report) set of
 * open positions, write them into one user's holdings. Idempotent (one snapshot per
 * holding per day, via upsertSnapshotToday). A complete open-position report is
 * authoritative: a previously open holding absent from it is closed at zero so stale
 * snapshots cannot inflate NAV after a full sale. Only matched tickers are updated; this
 * never creates or removes holdings. Returns the number of snapshots written.
 *
 * Factored out of syncIbkrSnapshotsAllUsers so both the polling cron AND the Flex
 * email-delivery webhook (app/api/webhooks/ibkr-flex-email) share one persistence path —
 * the webhook has no SendRequest/GetStatement round trip to make, it already has the XML.
 */
/**
 * Is this line genuinely outside the book, as opposed to a governed sleeve's stand-in?
 *
 * Atlas derives it: §5.6's map is the single statement of which vehicles belong to a sleeve,
 * so anything it does not recognise — and that is not an alternate exchange line — is legacy.
 * The v11 list this replaces was hardcoded, and after v1.2 it was wrong about three of its
 * five entries.
 *
 * SBR keeps that hardcoded list unchanged, so SBR behaviour is provably untouched. None of its
 * instruments appear in it, which is why it has always been effectively "always ACTIVE" there.
 */
const V11_LEGACY_TICKERS = ["VT", "QQQM", "VWO", "SMH.US", "GBTC"] as const
function legacyForScope(scope: SleeveScope, ticker: string): boolean {
  const t = ticker.trim().toUpperCase()
  if (scope !== "atlas-core") return (V11_LEGACY_TICKERS as readonly string[]).includes(t)
  return mandatedSleeveFor(t) === null && !GOVERNED_LINE_ALIASES[t]
}

/** The holding shape the position→row assignment needs: an id, a ticker, latest snapshot units. */
export interface AssignableHolding { id: string; ticker: string; snapshots: Array<{ units: number }> }
/** A broker line paired with the instrument it resolves to. */
export interface IdentifiedPosition { p: FlexPosition; identity: InstrumentIdentity }

/**
 * Claim each broker position for EXACTLY ONE holding row.
 *
 * The map this replaces registered both identity.ticker AND displayTicker as keys, then
 * iterated holdings — so one broker line could match two rows. That is not hypothetical: a
 * NASDAQ SMH position resolves to identity "SMH.US" with display "SMH", and both are
 * provisioned tickers. Both rows matched, and the loop then wrote `ticker: identity.ticker`
 * on each — renaming the SMH row onto the SMH.US row that already existed. With the
 * (userId, ticker) unique constraint live that is an uncaught UNIQUE violation that kills
 * the sync; without it, both rows take the full position value and NAV double-counts.
 *
 * Preference order is deliberate: the FUNDED row wins over an exact identity match. Picking
 * identity-first would claim an empty SMH.US row and leave a funded SMH row unmatched — and
 * an unmatched row with units is read as SOLD by the callers below, which would overwrite an
 * authoritative cost basis with an authoritative ZERO. Never trade a real position's history
 * for a naming preference.
 *
 * Exported because the interactive sync's PREVIEW must reach the same verdict the commit
 * will: it shows the owner which rows a refresh is about to close, and a preview that
 * disagreed with the write would be worse than no preview at all.
 */
export function assignPositionsToHoldings(
  holdings: readonly AssignableHolding[],
  positions: readonly FlexPosition[],
): { assignment: Map<string, IdentifiedPosition>; unclaimed: IdentifiedPosition[] } {
  const byTicker = new Map(holdings.map((h) => [h.ticker.toUpperCase(), h]))
  const assignment = new Map<string, IdentifiedPosition>()
  const unclaimed: IdentifiedPosition[] = []
  for (const p of positions) {
    const identity = instrumentIdentity({ symbol: p.symbol, isin: p.isin, cusip: p.cusip, exchange: p.exchange, conid: p.conid })
    const candidates = [byTicker.get(identity.ticker.toUpperCase()), byTicker.get(identity.displayTicker.toUpperCase())]
      .filter((h): h is AssignableHolding => h !== undefined)
    // No row at all is a position with nowhere to land — the caller provisions one. A row that
    // exists but is already claimed is a second broker line for the same instrument; minting
    // another row for it would deepen the duplicate rather than fix it.
    if (candidates.length === 0) { unclaimed.push({ p, identity }); continue }
    const row = candidates.find((c) => (c.snapshots[0]?.units ?? 0) > 0) ?? candidates[0]
    if (assignment.has(row.id)) continue
    assignment.set(row.id, { p, identity })
  }
  return { assignment, unclaimed }
}

/**
 * Rows this report says are GONE: funded holdings that no broker line claimed.
 *
 * A Flex positions report is the COMPLETE set of open positions for the account, so a row's
 * absence from it is a SALE, not a gap in the data. Reading absence as "no news" is what let a
 * sold position sit in the book indefinitely — its last snapshot stayed the latest one, and no
 * amount of refreshing could clear it.
 */
export function positionsClosedByReport(
  holdings: readonly AssignableHolding[],
  positions: readonly FlexPosition[],
): Array<{ id: string; ticker: string; units: number }> {
  const { assignment } = assignPositionsToHoldings(holdings, positions)
  return holdings
    .filter((h) => !assignment.has(h.id) && (h.snapshots[0]?.units ?? 0) > 0)
    .map((h) => ({ id: h.id, ticker: h.ticker, units: h.snapshots[0]?.units ?? 0 }))
}

export async function applyFlexPositionsForUser(userId: string, positions: FlexPosition[], cashBalances: FlexCashBalance[] = []): Promise<{ snapshots: number; created: number; closed: number }> {
  let snapshots = 0
  let created = 0
  let closed = 0
  // Scope from the owner's own constitution — the same pattern ensureCoreHoldings and
  // ensureSbrPresentation already use in this file. Sleeve names are book-specific from v1.2.
  const owner = await db.user.findUnique({ where: { id: userId }, select: { email: true } })
  const scope: SleeveScope = owner && constitutionIdForEmail(owner.email) === "silicon-brick-road"
    ? "silicon-brick-road"
    : "atlas-core"
  const usdSgdRate = await getCachedUsdSgdRate()
  // DBMFE (SBR's managed-futures sleeve) is IBKR's "R EUR" share class — the one governed
  // fund actually reported in EUR. Fetched unconditionally rather than gated on scope, since
  // this function serves both books and a future EUR-denominated Atlas line should convert
  // correctly too without someone remembering to wire the rate in here again.
  const eurSgdRate = await getCachedEurSgdRate()
  let holdings = await db.holding.findMany({ where: { userId }, include: { snapshots: { orderBy: { date: "desc" }, take: 1 } } })

  // Provision a row for any broker line no existing holding can claim. A position the account
  // really holds must land SOMEWHERE, or it is invisible to NAV and to every governance cap —
  // and an unprovisioned instrument is exactly the "not in plan" case the scope rules are
  // written to surface, not to hide. The interactive commit path did this on its own; folding
  // it in here is what lets that path delegate to this function without losing the behaviour.
  const { unclaimed } = assignPositionsToHoldings(holdings, positions)
  for (const { identity } of unclaimed) {
    try {
      await db.holding.create({ data: {
        userId, ticker: identity.ticker, name: identity.ticker,
        displayTicker: identity.displayTicker, instrumentKey: identity.instrumentKey,
        isin: identity.isin, cusip: identity.cusip, exchange: identity.exchange, ibkrConid: identity.ibkrConid,
        targetPct: 0, hardCapPct: null, toleranceBand: 2.5, color: "#64748b",
      } })
      created++
    } catch (err) {
      // Holding DOES carry @@unique([userId, ticker]) (see isDuplicateHoldingError). Leaning on
      // it beats a find-first-then-create, which is a check-then-act race: the twice-daily cron
      // and an interactive commit can both see the row missing and both insert. The loser's
      // insert failing is the correct outcome — the row now exists — so this is a no-op, not an
      // error. Deliberately no snapshot write either: the winner may already have synced real
      // units, and the loop below writes this position's units anyway.
      if (!isDuplicateHoldingError(err)) throw err
    }
  }
  // Re-read whenever anything was unclaimed, not just when THIS call created a row: losing the
  // create race still means the row now exists and must be picked up, or the position it was
  // provisioned for silently gets no snapshot.
  if (unclaimed.length > 0) {
    holdings = await db.holding.findMany({ where: { userId }, include: { snapshots: { orderBy: { date: "desc" }, take: 1 } } })
  }

  const heldTickers = new Set(holdings.map((h) => h.ticker.toUpperCase()))
  const { assignment } = assignPositionsToHoldings(holdings, positions)

  const matchedHoldingIds = new Set<string>()
  for (const h of holdings) {
    const matched = assignment.get(h.id)
    if (!matched) continue
    const { p: pos, identity } = matched
    matchedHoldingIds.add(h.id)
    // Self-heal the ticker itself, not just presentation — a row seeded under an ambiguous
    // symbol (e.g. "SMH" before its venue was known) must converge on the identity-resolved
    // value once brokerage data confirms it, or every downstream consumer keyed off
    // holding.ticker keeps reading the wrong instrument forever.
    //
    // UNLESS another row already holds that ticker. Renaming into an occupied key is the
    // collision above; leaving the row where it is costs nothing (sleeve bucketing goes
    // through economicSleeveTicker, which handles both spellings) and loses no data.
    const wantsRename = identity.ticker.toUpperCase() !== h.ticker.toUpperCase()
    const renameBlocked = wantsRename && heldTickers.has(identity.ticker.toUpperCase())
    if (renameBlocked) {
      console.warn(`[holdings-sync] ${h.ticker} resolves to ${identity.ticker}, which another row already holds — keeping the current ticker rather than colliding`)
    }
    await db.holding.update({ where: { id: h.id }, data: {
      ...(renameBlocked ? {} : { ticker: identity.ticker }),
      displayTicker: identity.displayTicker, instrumentKey: identity.instrumentKey,
      isin: identity.isin, cusip: identity.cusip, exchange: identity.exchange, ibkrConid: identity.ibkrConid,
      // A vehicle §5.6 maps into a governed sleeve is a DIVERGENT MEMBER of that sleeve, not a
      // migration remnant. The v11 list hardcoded here marked VWO, SMH.US and GBTC legacy on
      // every sync while ensureCoreHoldings set them back to ACTIVE — whichever ran last won.
      // Scope-gated because this function serves both books; SBR keeps its existing behaviour.
      instrumentStatus: legacyForScope(scope, identity.ticker) ? "LEGACY" : "ACTIVE",
    } })
    if (!renameBlocked && wantsRename) {
      heldTickers.delete(h.ticker.toUpperCase())
      heldTickers.add(identity.ticker.toUpperCase())
    }
    // positionValue/costBasis/unrealizedPnl are in the position's OWN trading currency, not
    // pre-converted to the account base currency despite the field names — confirmed against
    // a live account balance breakdown and real Flex XML (positionValue reproduces units ×
    // markPrice exactly, no FX factor applied). SGD/USD/EUR convert correctly; anything else
    // is passed through unconverted with a warning rather than silently guessed.
    if (!isConvertibleToSgd(pos.currency, eurSgdRate)) {
      console.warn(`[holdings-sync] ${pos.symbol} reported in unhandled currency "${pos.currency}" — value/cost basis stored unconverted`)
    }
    await upsertSnapshotToday(h.id, {
      units: pos.units, price: pos.markPrice, value: convertToSgd(pos.positionValue, pos.currency, usdSgdRate, eurSgdRate),
      costBasis: pos.costBasis != null ? convertToSgd(pos.costBasis, pos.currency, usdSgdRate, eurSgdRate) : pos.costBasis,
      unrealizedPnl: pos.unrealizedPnl != null ? convertToSgd(pos.unrealizedPnl, pos.currency, usdSgdRate, eurSgdRate) : pos.unrealizedPnl,
      // IBKR's Flex report doesn't always carry cost basis for every position (see
      // lib/valuation.ts) — only mark this as an authoritative, freshly-confirmed source
      // when it actually supplied one, not on every sync regardless of what came back.
      ...(pos.costBasis != null ? { costBasisSource: "ibkr", costBasisAsOf: new Date(), costBasisFxRate: sgdRateFor(pos.currency, usdSgdRate, eurSgdRate) } : {}),
    })
    snapshots++
  }
  // Absence is information: a funded row no broker line claimed has been SOLD (see
  // positionsClosedByReport). Zero it and close it, so the position leaves NAV, the allocation
  // and the display filter instead of sitting in the book at its last-known units forever.
  for (const h of holdings) {
    if (!matchedHoldingIds.has(h.id) && (h.snapshots[0]?.units ?? 0) > 0) {
      await upsertSnapshotToday(h.id, { units: 0, price: 0, value: 0, costBasis: 0, unrealizedPnl: 0, costBasisSource: "ibkr", costBasisAsOf: new Date(), costBasisFxRate: null })
      await db.holding.update({ where: { id: h.id }, data: { instrumentStatus: "CLOSED" } })
      snapshots++
      closed++
    }
  }
  if (cashBalances.length > 0) {
    await upsertCashBalanceForUser(userId, scope, cashBalances, usdSgdRate, eurSgdRate)
  }
  return { snapshots, created, closed }
}

/**
 * Persist the book's settled brokerage cash, converted to SGD at write time — the same
 * ground-truth convention every Snapshot.value already uses (lib/unit-price.ts), so NAV can
 * add cash to invested value without a second currency system to reconcile.
 *
 * Sums every row in a currency convertToSgd can actually handle (SGD/USD/EUR, the same set
 * position values are restricted to); a currency it can't convert is logged and excluded from
 * the total rather than guessed — the same rule already applied to position values above.
 * Stored as a single row per (userId, constitutionId) under currency "SGD", since the value is
 * already converted; a future genuinely multi-currency need can still add more currency rows
 * without a schema change (@@unique includes currency for exactly that reason).
 */
async function upsertCashBalanceForUser(userId: string, constitutionId: string, cashBalances: FlexCashBalance[], usdSgdRate: number, eurSgdRate?: number): Promise<void> {
  let totalSgd = 0
  for (const c of cashBalances) {
    if (!isConvertibleToSgd(c.currency, eurSgdRate)) {
      console.warn(`[holdings-sync] cash balance in unhandled currency "${c.currency}" (${c.endingCash}) excluded from NAV`)
      continue
    }
    totalSgd += convertToSgd(c.endingCash, c.currency, usdSgdRate, eurSgdRate)
  }
  await db.cashBalance.upsert({
    where: { userId_constitutionId_currency: { userId, constitutionId, currency: "SGD" } },
    create: { userId, constitutionId, currency: "SGD", balance: totalSgd, source: "ibkr_flex" },
    update: { balance: totalSgd, source: "ibkr_flex", asOf: new Date() },
  })
}

/** The book's current settled cash (SGD, converted), for NAV/allocation math. Zero when never
 *  synced — absence is "not yet known," not license to guess, but zero is the correct additive
 *  identity for a sum this feeds into. */
export async function getCashBalanceSgd(userId: string, constitutionId: string): Promise<number> {
  const row = await db.cashBalance.findUnique({ where: { userId_constitutionId_currency: { userId, constitutionId, currency: "SGD" } } })
  return row?.balance ?? 0
}

/**
 * Automated snapshot refresh from IBKR Flex — for the scheduled cron, so the portfolio
 * never silently ages when the owner forgets to update it manually. No-op (ok:false)
 * when IBKR isn't configured.
 */
export async function syncIbkrSnapshotsAllUsers(): Promise<IbkrSyncResult> {
  const users = await brokerPortfolioOwners()
  const reports = new Map<string, Awaited<ReturnType<typeof fetchFlexPositions>>>()
  let snapshots = 0
  let usersSynced = 0
  let configured = 0
  const errors: string[] = []
  for (const u of users) {
    const isSbr = constitutionIdForEmail(u.email) === "silicon-brick-road"
    // Route through the single source of truth (lib/ibkr-config.ts) rather than reading
    // env vars directly — this used to duplicate that resolution, which is how SBR could
    // drift out of sync with the "manual snapshot only" rule enforced there.
    const { token, positionsQuery: queryId } = ibkrCredentialsFor(isSbr ? "silicon-brick-road" : "atlas-core")
    if (!token || !queryId) continue
    configured++
    // The same per-user 6h(success)/30min(failure) window every interactive Flex path already
    // respects (lib/ibkr-rate-limiter.ts) — applied here too so this function is safe to call
    // as often as a caller likes (a frequent backstop trigger, a retried cron invocation)
    // without duplicating a sync that already ran or burning the book's shared IBKR token
    // quota. A skip here is neither a success nor a failure worth recording; see `configured`
    // below, which distinguishes it from "not configured" and "genuinely errored."
    if (!(await canSyncWithIbkr(u.id))) continue
    const reportKey = `${isSbr ? "sbr" : "atlas"}:${queryId}`
    let result = reports.get(reportKey)
    if (!result) {
      result = await fetchFlexPositions(token, queryId)
      reports.set(reportKey, result)
    }
    if (!result.success) {
      errors.push(`${isSbr ? "SBR" : "Atlas"}: ${result.error}`)
      continue
    }
    snapshots += (await applyFlexPositionsForUser(u.id, result.positions, result.cashBalances)).snapshots
    usersSynced++
  }
  if (configured === 0) return { ok: false, reason: "IBKR not configured", users: 0, snapshots: 0 }
  // Every configured book errored — a real failure, distinct from "nothing was due yet" (which
  // reaches here with usersSynced === 0 AND errors.length === 0, and reports ok:true below).
  if (errors.length > 0 && usersSynced === 0) return { ok: false, reason: errors.join("; "), users: 0, snapshots: 0 }
  return { ok: true, reason: errors.length ? errors.join("; ") : undefined, users: usersSynced, snapshots }
}

/**
 * Make a holding reflect the trade log so every buy/sell feeds through the whole app.
 *
 * Net units for a ticker = Σ BUY units − Σ SELL units across ALL recorded trades. Creates the
 * holding if it's a new ticker (e.g. IBIT), then writes a fresh now-dated snapshot so the unit
 * count and value propagate to the dashboard, portfolio, governance caps, allocations, reports
 * and YTD. Idempotent: derives from the full trade log, so it stays correct after edits/deletes.
 */
export async function syncHoldingFromTrades(userId: string, ticker: string, fxRate?: number): Promise<void> {
  const fx = fxRate ?? (await getCachedUsdSgdRate())
  const sym = ticker.toUpperCase()

  const trades = await db.trade.findMany({ where: { userId, ticker: sym }, orderBy: { date: "asc" } })
  const netUnits = Math.max(0, trades.reduce((s, t) => s + (t.type === "BUY" ? t.units : -t.units), 0))

  let holding = await db.holding.findFirst({ where: { userId, ticker: sym } })
  if (!holding) {
    if (netUnits <= 0) return
    try {
      holding = await db.holding.create({
        data: { userId, ticker: sym, name: sym, targetPct: 0, hardCapPct: null, toleranceBand: 2.5, color: "#64748b" },
      })
    } catch (err) {
      if (!isDuplicateHoldingError(err)) throw err
      // Lost the create race. Re-read rather than bail: the snapshot rebuild below is the
      // point of this function, and it needs the row the winner just made.
      holding = await db.holding.findFirst({ where: { userId, ticker: sym } })
      if (!holding) throw err
    }
  }

  const latest = await db.snapshot.findFirst({ where: { holdingId: holding.id }, orderBy: { date: "desc" } })
  const lastTradePrice = trades.length ? trades[trades.length - 1].price : 0
  const markPrice = latest?.price && latest.price > 0 ? latest.price : lastTradePrice

  await upsertSnapshotToday(holding.id, { units: netUnits, price: markPrice, value: netUnits * markPrice * fx })
}

// ─── IBKR activity (trades + dividends) import ────────────────────────────────

export interface FlexExecution {
  tradeID: string; symbol: string; buySell: "BUY" | "SELL"
  quantity: number; price: number; fxRate: number; tradeDate: string
  commission?: number; realizedPnl?: number | null; netCash?: number | null
  isin?: string; cusip?: string; exchange?: string; conid?: string
}
export interface FlexDividend {
  transactionID: string; symbol: string; amount: number
  payDate: string; description: string; holdingId?: string | null
}
export interface FlexLedgerEntry {
  externalId: string; category: string; symbol: string; amount: number; currency: string
  amountBase: number | null; fxRate: number | null; date: string; description: string; rawType: string
}
export interface ActivityImportResult { trades: number; dividends: number; ledger: number; contributions: number; tickers: string[] }

/**
 * Write a set of IBKR executions + dividends to ONE user's trade/contribution/dividend log,
 * then reflect the affected tickers into holdings. Idempotent — dedupes on the IBKR id
 * embedded in each note ([ibkr:<id>]), so re-running never double-imports. Shared by the
 * manual "Import Activity" modal (PUT) and the scheduled cron, so a monthly contribution is
 * captured automatically instead of only when the owner remembers to click Import.
 */
export async function importIbkrActivityForUser(
  userId: string,
  executions: FlexExecution[],
  dividends: FlexDividend[] = [],
  ledgerEntries: FlexLedgerEntry[] = [],
): Promise<ActivityImportResult> {
  // The cash-vs-proxy decision is per USER HISTORY, not per batch. The old gate
  // asked only whether THIS report contained a cash row, so whenever cash and
  // non-cash imports interleaved — a cash report one month, a trades-only report
  // the next — the same dollars were recorded twice: once as a deposit and again
  // as the buys they funded. That interleaving is what inflated the Atlas ledger
  // to S$595,042 all-time against a S$148,068 book. Once any cash contribution
  // exists for the user, trade-proxy records are never created again.
  // (SGT day, amount) keys of the cash already on record — the Flex import must
  // not create a second contribution for a deposit the backfill already recorded
  // (the backfill script guards this in one direction only; see the ledger loop).
  const existingContributions = await db.contributionRecord.findMany({
    where: { userId },
    select: { date: true, amount: true, note: true },
  })
  const existingCashKeys = new Set(
    existingContributions
      .filter((c) => !(c.note ?? "").includes("[trade:"))
      .map((c) => `${sgtDayKey(c.date)}|${c.amount}`),
  )
  const hasAuthoritativeCash =
    ledgerEntries.some((e) => e.category === "DEPOSIT" || e.category === "WITHDRAWAL") ||
    existingCashKeys.size > 0
  const holdings = await db.holding.findMany({ where: { userId }, select: { id: true, ticker: true } })
  const holdingMap = new Map(holdings.map((h) => [h.ticker.toUpperCase(), h.id]))

  // Only ingest the Atlas Core governed universe. The IBKR account can also hold currency
  // conversions (e.g. SGD.HKD) and other instruments that are not part of the plan; importing
  // those pollutes the trade log, invents bogus contributions, and adds ghost holdings.
  const owner = await db.user.findUnique({ where: { id: userId }, select: { email: true } })
  const constitutionId = owner ? constitutionIdForEmail(owner.email) : "atlas-core"
  const governed = constitutionId === "silicon-brick-road"
    ? SILICON_BRICK_ROAD.funds.map((f) => f.ticker)
    : CORE_TICKERS
  const ALLOWED = new Set<string>([...governed, ...holdingMap.keys()])
  const inScope = (sym: string) => ALLOWED.has(sym.trim().toUpperCase())

  // Load the existing trade log ONCE and dedup in memory: by IBKR tradeID (normal re-run) AND by
  // natural key with multiplicity (safe when IBKR reissues tradeIDs for the same executions — see
  // selectExecutionsToImport). This is what stops a reconfigured Flex query from doubling the log.
  const existingTrades = await db.trade.findMany({
    where: { userId }, select: { id: true, note: true, ticker: true, type: true, units: true, price: true, date: true },
  })
  const existingTradeIDs = new Set<string>()
  const existingNaturalCounts = new Map<string, number>()
  const existingByKey = new Map<string, ExistingTradeRow[]>()
  for (const t of existingTrades) {
    const ibkrId = t.note?.match(/\[ibkr:([^\]]+)\]/)?.[1] ?? null
    if (ibkrId) existingTradeIDs.add(ibkrId)
    const k = naturalKey(t.ticker, t.type, t.units, t.price, t.date)
    existingNaturalCounts.set(k, (existingNaturalCounts.get(k) ?? 0) + 1)
    const arr = existingByKey.get(k) ?? []
    arr.push({ id: t.id, ibkrId, date: t.date })
    existingByKey.set(k, arr)
  }
  const scoped = executions.filter((e) => !isForexRow(e.symbol) && inScope(e.symbol))
  const toImport = selectExecutionsToImport(scoped, existingTradeIDs, existingNaturalCounts)

  let trades = 0
  let divs = 0
  let ledgerImported = 0
  let contributionsImported = 0
  const affected = new Set<string>()
  const bankMovements: Array<Parameters<typeof recordDcaBankMovement>[0]> = []

  // Heal any already-doubled trades using this report as the source of truth (removes the
  // duplicates a prior re-import under new tradeIDs left behind). Only keys the report covers are
  // touched, so trades outside its window are safe.
  const batchNaturalCounts = new Map<string, number>()
  const batchTradeIDs = new Set<string>()
  for (const e of scoped) {
    batchNaturalCounts.set(executionNaturalKey(e), (batchNaturalCounts.get(executionNaturalKey(e)) ?? 0) + 1)
    batchTradeIDs.add(e.tradeID)
  }
  const staleIds = selectStaleDuplicateTrades(existingByKey, batchNaturalCounts, batchTradeIDs)
  if (staleIds.length > 0) {
    const removed = existingTrades.filter((t) => staleIds.includes(t.id))
    for (const t of removed) affected.add(t.ticker.toUpperCase())
    for (const id of staleIds) {
      await db.contributionRecord.deleteMany({ where: { userId, note: { contains: `[trade:${id}]` } } })
    }
    await db.trade.deleteMany({ where: { id: { in: staleIds } } })
  }

  for (const e of toImport) {
    const identity = instrumentIdentity({ symbol: e.symbol, isin: e.isin, cusip: e.cusip, exchange: e.exchange, conid: e.conid })
    affected.add(identity.ticker)
    const tradeDate = parseFlexDate(e.tradeDate)
    const amountSgd = e.quantity * e.price * e.fxRate
    const trade = await db.trade.create({
      data: {
        userId, ticker: identity.ticker, type: e.buySell,
        instrumentKey: identity.instrumentKey, isin: identity.isin, cusip: identity.cusip,
        exchange: identity.exchange, ibkrConid: identity.ibkrConid,
        units: e.quantity, price: e.price, amount: amountSgd, fxRate: e.fxRate,
        commission: e.commission ?? 0,
        realizedPnl: e.realizedPnl ?? null,
        netCash: e.netCash ?? null,
        date: tradeDate, note: `[ibkr:${e.tradeID}]`,
      },
    })
    // A purchase debits the carry-forward bank and a sale credits it back — this must be
    // symmetric. It used to debit BUY only ("sale proceeds remain brokerage cash until a
    // separately reported cash movement authoritatively credits it"), which sounded safe but
    // wasn't: a rebalance (sell X to fund buy Y, same sync batch, no new external cash either
    // side) still has its BUY leg debit the bank with nothing crediting it back, so an active
    // rebalance drains whatever REAL leftover contribution cash the bank was carrying for the
    // next DCA purchase. This is exactly what froze Atlas's closing balance at S$0 from mid-
    // July 2026 onward — the September VWRA/VWO/QQQM-to-VFEA/IBIT/MMLP/SMH rebalance kept
    // debiting a bank that had no matching sale credits, even though the trades themselves
    // were fully funded by the sales. A commission is a real cost on both legs.
    const bankAmount = amountSgd + (e.commission ?? 0) * e.fxRate
    if (e.buySell === "BUY" || e.buySell === "SELL") bankMovements.push({
      userId, constitutionId, currency: "SGD", type: e.buySell === "BUY" ? "PURCHASE" : "SALE",
      amount: e.buySell === "BUY" ? -bankAmount : amountSgd - (e.commission ?? 0) * e.fxRate,
      externalId: `ibkr-trade:${e.tradeID}`,
      description: `${e.buySell} ${e.quantity} ${identity.displayTicker}`, date: tradeDate,
    })
    // A "contribution" is new cash put to work, not any security purchase — buying with
    // proceeds from a same/recent sale (a rebalance) isn't new money. SELL trades create an
    // offsetting NEGATIVE contribution so net BUY-minus-SELL is what the Contributions page
    // totals, instead of gross BUY value alone (which double-counts every rebalance).
    if (!hasAuthoritativeCash && (e.buySell === "BUY" || e.buySell === "SELL")) {
      const sign = e.buySell === "BUY" ? 1 : -1
      await db.contributionRecord.create({
        data: {
          userId,
          // SGD — the contributions view and the monthly target are SGD, so the linked
          // contribution is stored in SGD (settled amount), not the USD trade notional.
          amount: sign * amountSgd,
          date: tradeDate,
          note: `[trade:${trade.id}] [ibkr:${e.tradeID}] ${e.buySell} ${e.quantity} ${e.symbol} @ $${e.price}`,
        },
      })
    }
    trades++
  }

  for (const d of dividends) {
    if (!inScope(d.symbol)) continue // dividends only for Atlas Core governed holdings
    const exists = await db.dividend.findFirst({
      where: { userId, note: { contains: `[ibkr:${d.transactionID}]` } },
    })
    if (exists) continue
    const holdingId = d.holdingId ?? holdingMap.get(d.symbol.toUpperCase()) ?? null
    let units = 0
    if (holdingId) {
      const snap = await db.snapshot.findFirst({ where: { holdingId }, orderBy: { date: "desc" } })
      units = snap?.units ?? 0
    }
    await db.dividend.create({
      data: {
        userId, holdingId, ticker: d.symbol.toUpperCase(), amount: d.amount, units,
        paymentDate: parseFlexDate(d.payDate), note: `[ibkr:${d.transactionID}] ${d.description}`,
      },
    })
    divs++
  }

  // Cash movements and adjustments are a separate immutable ledger. Actual deposits and
  // withdrawals—not security purchases—are the authoritative contribution source.
  for (const entry of ledgerEntries) {
    const exists = await db.ibkrLedgerEntry.findUnique({
      where: { userId_externalId: { userId, externalId: entry.externalId } },
    })
    if (exists) continue
    const amountBase = entry.amountBase ?? (entry.fxRate ? entry.amount * entry.fxRate : null)
    await db.ibkrLedgerEntry.create({
      data: {
        userId, externalId: entry.externalId, category: entry.category,
        symbol: entry.symbol || null, amount: entry.amount, currency: entry.currency || "",
        amountBase, fxRate: entry.fxRate, date: parseFlexDate(entry.date),
        description: entry.description || null, rawType: entry.rawType || null,
      },
    })
    ledgerImported++
    if (entry.category === "DEPOSIT" || entry.category === "WITHDRAWAL") {
      const signed = entry.category === "WITHDRAWAL" ? -Math.abs(amountBase ?? entry.amount) : Math.abs(amountBase ?? entry.amount)
      const entryDate = parseFlexDate(entry.date)
      // Same deposit, second source: the backfill records a deposit by (date,
      // amount) and the Flex import must not create it again — otherwise the
      // deposit counts twice in the cash series. The bank movement below still
      // goes through: recordDcaBankMovement dedupes on externalId, so the bank
      // is credited once either way.
      const cashKey = `${sgtDayKey(entryDate)}|${signed}`
      if (!existingCashKeys.has(cashKey)) {
        await db.contributionRecord.create({
          data: {
            userId, amount: signed, date: entryDate,
            note: `[ibkr-cash:${entry.externalId}] ${entry.description || entry.category}`,
          },
        })
        existingCashKeys.add(cashKey)
        contributionsImported++
      }
      bankMovements.push({
        userId, constitutionId, currency: "SGD", type: "CONTRIBUTION", amount: signed,
        externalId: `ibkr-cash:${entry.externalId}`, description: entry.description || entry.category,
        date: entryDate,
      })
    }
  }

  // Replay the immutable sub-ledger in economic order, independent of which Flex section
  // happened to be parsed first. Same-day credits (a deposit, or a sale funding the very
  // purchase it pairs with in a rebalance) precede debits — otherwise a same-day rebalance
  // processed purchase-first would have its debit clamp against a bank that hasn't seen the
  // matching sale credit yet (recordDcaBankMovement never lets the bank go negative), then
  // the later sale credit lands with nothing to offset, inflating the bank instead of netting
  // the rebalance to ~zero.
  const isCredit = (t: string) => t === "CONTRIBUTION" || t === "SALE"
  bankMovements.sort((a,b) => {
    const time=(a.date?.getTime()??0)-(b.date?.getTime()??0)
    if(time!==0)return time
    return isCredit(a.type)&&!isCredit(b.type)?-1:isCredit(b.type)&&!isCredit(a.type)?1:0
  })
  for(const movement of bankMovements) await recordDcaBankMovement(movement)

  if (affected.size > 0) {
    const fx = await getCachedUsdSgdRate()
    for (const t of affected) await syncHoldingFromTrades(userId, t, fx)
  }
  // Permanently remove any currency-conversion rows imported before the forex filter existed,
  // then heal any BUY trades that never got a linked contribution — so the trade log and the
  // Contributions page are both correct after an import, not just going forward.
  await cleanupForexTrades(userId)
  if (!hasAuthoritativeCash) await backfillContributionsFromTrades(userId, ALLOWED)
  return { trades, dividends: divs, ledger: ledgerImported, contributions: contributionsImported, tickers: [...affected] }
}

/**
 * Delete currency-conversion rows (e.g. SGD.HKD) and their auto-linked contributions from a
 * user's log. Safe: isForexRow only matches CCC.CCC symbols / CASH category, never a real ETF
 * ticker. Returns how many trades were removed.
 */
export async function cleanupForexTrades(userId: string): Promise<number> {
  const all = await db.trade.findMany({ where: { userId }, select: { id: true, ticker: true } })
  const forexIds = all.filter((t) => isForexRow(t.ticker)).map((t) => t.id)
  if (forexIds.length === 0) return 0
  for (const id of forexIds) {
    await db.contributionRecord.deleteMany({ where: { userId, note: { contains: `[trade:${id}]` } } })
  }
  await db.trade.deleteMany({ where: { id: { in: forexIds } } })
  const divs = await db.dividend.findMany({ where: { userId }, select: { id: true, ticker: true } })
  const forexDivIds = divs.filter((d) => isForexRow(d.ticker)).map((d) => d.id)
  if (forexDivIds.length) await db.dividend.deleteMany({ where: { id: { in: forexDivIds } } })
  return forexIds.length
}

/**
 * Ensure every in-scope BUY or SELL trade has a linked ContributionRecord — positive for a
 * BUY, negative for a SELL, so net BUY-minus-SELL is what the Contributions page totals,
 * not gross BUY value (which would double-count every rebalance as new cash). Idempotent: a
 * contribution is keyed to its trade by a [trade:<id>] note, so this only creates the ones
 * that are missing. Fixes the "contributions only show in the trade log" case for trades
 * imported before the auto-link, and skips forex rows so buffer-currency noise never
 * becomes a contribution. Returns the number of contributions created.
 *
 * `allowedTickers` must be the SAME in-scope set the import loop uses (governed ∪
 * holdings). It used to be CORE-only while the loop covered governed ∪ holdings, so a
 * rebalance's sells of non-CORE holdings (VWO/QQQM in September 2026) never got
 * offsetting −records while its CORE buys did — inflating the proxy net by the
 * un-offset sales. Callers that don't pass it keep the old CORE default.
 */
export async function backfillContributionsFromTrades(userId: string, allowedTickers?: Set<string>): Promise<number> {
  const CORE = allowedTickers ?? new Set<string>(CORE_TICKERS)
  const trades = await db.trade.findMany({ where: { userId, type: { in: ["BUY", "SELL"] } }, select: { id: true, ticker: true, type: true, units: true, price: true, amount: true, date: true } })
  const existing = await db.contributionRecord.findMany({ where: { userId, note: { contains: "[trade:" } }, select: { note: true } })
  const linked = new Set(
    existing.map((c) => c.note?.match(/\[trade:([^\]]+)\]/)?.[1]).filter(Boolean) as string[],
  )

  let created = 0
  for (const t of trades) {
    const sym = t.ticker.toUpperCase()
    if (isForexRow(sym) || !CORE.has(sym)) continue // never turn forex / non-core into a contribution
    if (linked.has(t.id)) continue
    const sign = t.type === "BUY" ? 1 : -1
    await db.contributionRecord.create({
      data: {
        userId,
        amount: sign * t.amount, // SGD settled amount — matches how the Contributions view renders (S$)
        date: t.date,
        note: `[trade:${t.id}] ${t.type} ${t.units} ${sym} @ $${t.price}`,
      },
    })
    created++
  }
  return created
}

export interface IbkrActivitySyncResult { ok: boolean; reason?: string; users: number; trades: number; dividends: number; ledger: number; contributions: number }

/**
 * Automated activity refresh from IBKR Flex — for the scheduled cron, so monthly trades and
 * contributions are captured without anyone opening the manual import modal. ATLAS CORE ONLY:
 * the IBKR account is Atlas Core's, so equity executions are never written to Silicon Brick
 * Road users (isolation). Dedupe-by-id makes it safe to run on every cron tick. No-op when the
 * activity query isn't configured.
 */
export async function syncIbkrActivityAllUsers(): Promise<IbkrActivitySyncResult> {
  const users = await brokerPortfolioOwners()
  const reports = new Map<string, Awaited<ReturnType<typeof fetchFlexActivity>>>()
  let trades = 0
  let dividends = 0
  let ledger = 0
  let contributions = 0
  let touched = 0
  let configured = 0
  const errors: string[] = []
  for (const u of users) {
    const isSbr = constitutionIdForEmail(u.email) === "silicon-brick-road"
    const { token, activityQuery: activityId } = ibkrCredentialsFor(isSbr ? "silicon-brick-road" : "atlas-core")
    // No positions-query fallback: a positions report parses "successfully" with zero
    // trades/cash/dividends, freezing the contribution and dividend ledgers while
    // holdings keep moving. Better an explicit error than a silent zero import.
    if (!token || !activityId) {
      errors.push(`${isSbr ? "SBR" : "Atlas"}: activity feed not configured (${isSbr ? "IBKR_SBR_FLEX_TOKEN + IBKR_SBR_FLEX_QUERY_ID_ACTIVITY" : "IBKR_FLEX_TOKEN + IBKR_FLEX_QUERY_ID_ACTIVITY"})`)
      continue
    }
    configured++
    // Same per-user gate as positions (and as both interactive Flex routes already apply) —
    // read-only, so checking it here doesn't touch the "only a positions sync may open the 6h
    // window" rule below; it just keeps a frequently-called cron from re-hitting the book's
    // shared IBKR token on every tick. A skip here is neither success nor failure; see
    // `configured` below.
    if (!(await canSyncWithIbkr(u.id))) continue
    const reportKey = `${isSbr ? "sbr" : "atlas"}:${activityId}`
    let result = reports.get(reportKey)
    if (!result) {
      result = await fetchFlexActivity(token, activityId)
      reports.set(reportKey, result)
    }
    if (!result.success) {
      errors.push(`${isSbr ? "SBR" : "Atlas"}: ${result.error}`)
      continue
    }
    const r = await importIbkrActivityForUser(u.id, result.executions, result.dividends, result.ledger)
    trades += r.trades
    dividends += r.dividends
    ledger += r.ledger
    contributions += r.contributions
    touched++
  }
  if (configured === 0) return { ok: false, reason: "IBKR activity not configured", users: 0, trades: 0, dividends: 0, ledger: 0, contributions: 0 }
  if (errors.length > 0 && touched === 0) return { ok: false, reason: errors.join("; "), users: 0, trades: 0, dividends: 0, ledger: 0, contributions: 0 }
  return { ok: true, reason: errors.length ? errors.join("; ") : undefined, users: touched, trades, dividends, ledger, contributions }
}
