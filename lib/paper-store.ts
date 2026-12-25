import { db } from "./db"
import { getCachedUsdSgdRateInfo } from "./fx-cache"
import { getCashBalanceSgd } from "./holdings-sync"
import { foldDuplicateHoldings } from "./holding-duplicates"
import { sleeves, bands, draftVersion } from "./atlas-shadow"
import { totalNav } from "./portfolio-value"
import { sgtDayKey } from "./sgt-date"
import { resolveContributionSeries } from "./contribution-ledger"
import { parseQuote, markBook, symbols, type Paper, type Quotes } from "./paper-book"

async function prices() {
  const result: Quotes = {}
  await Promise.all(
    sleeves.map(async (ticker) => {
      const symbol = symbols[ticker]
      for (const host of ["query1", "query2"]) {
        try {
          const r = await fetch(
            "https://" + host + ".finance.yahoo.com/v8/finance/chart/" + symbol + "?range=5d&interval=1d",
            {
              signal: AbortSignal.timeout(3500),
              headers: { "User-Agent": "Mozilla/5.0" },
              next: { revalidate: 900 },
            },
          )
          if (!r.ok) continue
          const meta = (await r.json()).chart?.result?.[0]?.meta
          const quote = meta && parseQuote(symbol, meta, Date.now())
          if (quote) {
            result[ticker] = quote
            break
          }
        } catch {
          continue
        }
      }
    }),
  )
  return result
}

// A version-specific snapshot, separate from trade, contribution and live holding tables.
export async function updatePaper(owner: string, manual?: Quotes) {
  const key = owner + "/atlas/" + draftVersion
  await db.$executeRawUnsafe(
    "CREATE TABLE IF NOT EXISTS AtlasPaper (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL)",
  )
  const read = async () =>
    (
      await db.$queryRaw<
        { revision: number; payload: string }[]
      >`SELECT revision,payload FROM AtlasPaper WHERE id=${key}`
    )[0]
  const previous = await read()
  const now = new Date()
  const day = sgtDayKey(now)
  const [holdings, cash, fx, records] = await Promise.all([
    db.holding.findMany({
      where: { userId: owner },
      include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
    }),
    getCashBalanceSgd(owner, "atlas-core"),
    getCachedUsdSgdRateInfo(),
    db.contributionRecord.findMany({
      where: { userId: owner, date: { lte: now } },
      select: { amount: true, date: true, note: true },
    }),
  ])
  const rows = foldDuplicateHoldings(holdings)
    .map((h) => h.snapshots[0])
    .filter((s) => s && (s.units || s.value))
  const actual =
    totalNav(
      rows.reduce((a, s) => a + s.value, 0),
      cash,
    ) / fx.rate
  const actualDate = rows.map((s) => sgtDayKey(s.date)).sort()[0] ?? "Unknown"
  const valid =
    rows.length > 0 && rows.every((s) => s.value > 0) && Number.isFinite(actual) && actual > 0 && cash >= 0
  if (!previous && !valid) throw Error("missing opening values")
  const opening: Paper = {
    day,
    opening: actual,
    allocations: Object.fromEntries(sleeves.map((s) => [s, bands[s][0]])),
    sourceDate: actualDate,
    fxIndicative: fx.stale,
    marks: [],
  }
  if (!previous)
    await db.$executeRaw`INSERT OR IGNORE INTO AtlasPaper (id,revision,payload) VALUES (${key},0,${JSON.stringify(opening)})`
  const saved = previous ?? (await read())
  const book: Paper = JSON.parse(saved.payload)
  const fetched = await prices()
  const quotes = { ...fetched, ...manual }
  const flows = resolveContributionSeries(records).cashTotal
  const updated = markBook(book, {
    day,
    quotes,
    actual: valid ? actual : null,
    flows,
    actualDate,
    fxIndicative: fx.stale,
  })
  const missing = sleeves.filter((s) => !quotes[s] && !updated.pending?.[s])
  if (updated !== book) {
    const count =
      await db.$executeRaw`UPDATE AtlasPaper SET revision=revision+1,payload=${JSON.stringify(updated)} WHERE id=${key} AND revision=${saved.revision}`
    if (!count)
      return {
        book: JSON.parse((await read()).payload) as Paper,
        notice: "Another update finished first. Refresh to retry.",
      }
  }
  return {
    book: updated,
    notice: missing.length
      ? "No fresh quote for " +
        missing.join(", ") +
        ". " +
        (updated.marks.length
          ? "Last available prices carried forward."
          : "Enter missing prices to begin measuring returns.")
      : "",
    fetched: updated.pending ?? fetched,
  }
}
