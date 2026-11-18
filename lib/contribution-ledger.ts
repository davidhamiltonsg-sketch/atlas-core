// One authoritative contribution series out of a mixed ContributionRecord table.
//
// The table mixes three overlapping sources with no global rule (see
// lib/holdings-sync.ts):
//   (1) authoritative cash — Flex DEPOSIT/WITHDRAWAL rows ([ibkr-cash:]),
//       the backfilled IBKR Since Inception deposits ([csv-backfill:deposit:]),
//       and manual entries ([manual]);
//   (2) trade-proxy records ([trade:<id>]) — +BUY / -SELL, created whenever a
//       single import batch contained no cash rows;
//   (3) the backfill's own deposits.
// The read side used to sum all of them blindly. That is how the Atlas ledger
// reached S$595,042 all-time against a book worth S$148,068: the same dollars
// were counted once as a deposit and again as the buys they funded (and, for
// the September 2026 rebalance, buys whose funding sells were never recorded
// as offsets). The totals and the XIRR must be computed from ONE series:
//
//   - if any cash records exist, the series is the cash records only;
//   - otherwise the series is the net trade-proxy records (the fallback for a
//     book whose cash feed has never delivered, e.g. before the first Flex
//     import — net BUY-minus-SELL, never gross BUY alone).
//
// Cash is also deduplicated on (SGT day, amount): the same deposit recorded
// once per source (csv-backfill + ibkr-cash) is one deposit. The backfill
// script already treats (date, amount) as a deposit's identity; the real
// 14-deposit series has no same-day same-amount pair, so this collapses
// duplicates, not genuine deposits. No rows are deleted — resolution happens
// at read time, so a wrong call here is reversible.
//
// This module is pure: it takes rows and returns a series. It never touches
// the database.
import { sgtDayKey } from "./sgt-date"

export interface ContributionRecordLike {
  amount: number
  date: Date
  note?: string | null
}

export type ContributionBasis = "cash" | "trade-proxy" | "none"

export interface ResolvedContributionSeries {
  /** The single series every total and the XIRR are computed from. */
  series: ContributionRecordLike[]
  basis: ContributionBasis
  /** Sum of the cash records, after dedupe. */
  cashTotal: number
  /** Signed sum of ALL trade-proxy records, whether used or excluded. */
  proxyTotal: number
  /** Signed proxy total excluded when cash wins — 0 when the proxy basis is used. */
  excludedProxyTotal: number
  /** Same (SGT day, amount) cash deposits recorded twice — counted once. */
  duplicatesRemoved: number
}

const TRADE_PROXY_MARKER = "[trade:"

/** True when a note marks the row as a trade-proxy record, not a cash movement. */
export function isTradeProxyRecord(note: string | null | undefined): boolean {
  return note != null && note.includes(TRADE_PROXY_MARKER)
}

export function resolveContributionSeries(
  records: ContributionRecordLike[],
): ResolvedContributionSeries {
  const cash: ContributionRecordLike[] = []
  const proxy: ContributionRecordLike[] = []
  for (const r of records) (isTradeProxyRecord(r.note) ? proxy : cash).push(r)

  const seen = new Set<string>()
  const dedupedCash: ContributionRecordLike[] = []
  let duplicatesRemoved = 0
  for (const r of cash) {
    const key = `${sgtDayKey(r.date)}|${r.amount}`
    if (seen.has(key)) {
      duplicatesRemoved++
      continue
    }
    seen.add(key)
    dedupedCash.push(r)
  }

  const cashTotal = dedupedCash.reduce((s, r) => s + r.amount, 0)
  const proxyTotal = proxy.reduce((s, r) => s + r.amount, 0)

  if (dedupedCash.length > 0) {
    return {
      series: dedupedCash,
      basis: "cash",
      cashTotal,
      proxyTotal,
      excludedProxyTotal: proxyTotal,
      duplicatesRemoved,
    }
  }
  if (proxy.length === 0) {
    return {
      series: [],
      basis: "none",
      cashTotal: 0,
      proxyTotal: 0,
      excludedProxyTotal: 0,
      duplicatesRemoved: 0,
    }
  }
  return {
    series: proxy,
    basis: "trade-proxy",
    cashTotal: 0,
    proxyTotal,
    excludedProxyTotal: 0,
    duplicatesRemoved,
  }
}

export interface TradeLike {
  ticker: string
  type: string
  units: number
}

/**
 * True when some ticker's total SELL units exceed its total BUY units in the
 * trade log. Units can only be sold if they were bought — or arrived outside
 * the trade log, i.e. a transfer-in (ACAT) whose buys were never recorded.
 * When this fires, the contribution flow series is missing external inflows
 * and any XIRR computed from it overstates the return (for Atlas: the cash
 * deposits alone give +123.9%/yr because ~S$49,559 of ACAT transfer-ins are
 * invisible as inflows).
 *
 * Best-effort tripwire, not a proof of completeness: it only fires for sells
 * actually present in the Trade table. It cannot see transfer-ins whose sells
 * predate the table, so a false return does not certify the series.
 */
export function hasTransferInSales(trades: TradeLike[]): boolean {
  const byTicker = new Map<string, { buy: number; sell: number }>()
  for (const t of trades) {
    const entry = byTicker.get(t.ticker) ?? { buy: 0, sell: 0 }
    if (t.type === "BUY") entry.buy += t.units
    else if (t.type === "SELL") entry.sell += t.units
    byTicker.set(t.ticker, entry)
  }
  for (const { buy, sell } of byTicker.values()) {
    if (sell > buy + 1e-9) return true
  }
  return false
}
