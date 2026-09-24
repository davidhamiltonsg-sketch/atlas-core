/**
 * SBR market data — reference prices for the seven SBR sleeves.
 *
 * Brokerage values remain authoritative. Public quotes are overlays only.
 */

import type { EngineMarket } from "@/lib/next-best-move"

const YF_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]

// This is awaited directly inside the SBR dashboard's render with no fallback path if it
// hangs — a fetch with no signal can wait forever on a connection Yahoo accepts but never
// answers, and looping over both hosts would double that hang. Bound each host's attempt so
// a stuck request falls through to the next host (or price 0, treated as stale) in seconds.
const FETCH_TIMEOUT_MS = 8000

export interface SbrMarketResult {
  positions: Record<string, { price: number; hi52: number }>
  stale: boolean
  asOf: string
}

async function fetchYahooPrice(symbol: string): Promise<number> {
  for (const host of YF_HOSTS) {
    try {
      const res = await fetch(
        `https://${host}/v8/finance/chart/${symbol}?interval=1d&range=1d`,
        { headers: { "User-Agent": "Mozilla/5.0 (compatible; AtlasPortfolio/1.0)" }, next: { revalidate: 1800 }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
      )
      if (res.ok) {
        const d = await res.json()
        const p = d?.chart?.result?.[0]?.meta?.regularMarketPrice
        if (p && p > 0) return p
      }
    } catch {}
  }
  return 0
}

async function fetchYahoo52wHigh(symbol: string): Promise<number> {
  for (const host of YF_HOSTS) {
    try {
      const res = await fetch(
        `https://${host}/v8/finance/chart/${symbol}?interval=1wk&range=1y`,
        { headers: { "User-Agent": "Mozilla/5.0 (compatible; AtlasPortfolio/1.0)" }, next: { revalidate: 3600 }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
      )
      if (res.ok) {
        const d = await res.json()
        const highs: number[] = d?.chart?.result?.[0]?.indicators?.quote?.[0]?.high ?? []
        const valid = highs.filter((h: number) => h > 0)
        if (valid.length > 0) return Math.max(...valid)
      }
    } catch {}
  }
  return 0
}

export async function getSbrMarketData(): Promise<SbrMarketResult> {
  const asOf = new Date().toISOString()

  const symbols={VWRA:"VWRA.L",EQAC:"EQAC.L",SMH:"SMH.L",BTC:"IBIT",DBMFE:"DBMFE.PA",A35:"A35.SI",IBKR:"IBKR"}
  const rows=await Promise.all(Object.entries(symbols).map(async([ticker,symbol])=>({ticker,price:await fetchYahooPrice(symbol),hi52:await fetchYahoo52wHigh(symbol)})))

  const positions: Record<string, { price: number; hi52: number }> = {}

  for(const row of rows)if(row.price>0)positions[row.ticker]={price:row.price,hi52:row.hi52}

  // A portfolio-level "fresh" badge is allowed only when every governed building block
  // returned a usable quote. Partial success must remain visibly stale.
  const stale = rows.some(row => row.price <= 0)

  return { positions, stale, asOf }
}
