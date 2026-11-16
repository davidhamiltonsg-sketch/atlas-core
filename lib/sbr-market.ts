/**
 * SBR market data — reference prices for the seven SBR sleeves.
 *
 * Brokerage values remain authoritative. Public quotes are overlays only.
 *
 * Currency (fixed 16 Nov 2026): a Yahoo quote arrives in its own trading
 * currency — DBMFE.PA quotes in EUR — and a bare number carries no currency.
 * Every price returned here is therefore converted to SGD at the single choke
 * point below, through the live EUR/SGD (and USD/SGD) rate from lib/fx-cache,
 * and the native price + currency + FX rate travel with it. A quote whose
 * currency is unknown or unconvertible is dropped (stale) rather than carried
 * into a calculation as if it were SGD.
 */

import type { EngineMarket } from "@/lib/next-best-move"
import { getCachedEurSgdRateInfo, getCachedUsdSgdRateInfo, convertToSgd, sgdRateFor, type FxRateInfo } from "@/lib/fx-cache"
import { sbrFundCurrency, type PriceCurrency } from "@/lib/sbr-currency"

const YF_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]

// This is awaited directly inside the SBR dashboard's render with no fallback path if it
// hangs — a fetch with no signal can wait forever on a connection Yahoo accepts but never
// answers, and looping over both hosts would double that hang. Bound each host's attempt so
// a stuck request falls through to the next host (or price 0, treated as stale) in seconds.
const FETCH_TIMEOUT_MS = 8000

export interface SbrMarketQuote {
  /** Price converted to SGD — the only price callers may do arithmetic with. */
  price: number
  /** The quote exactly as Yahoo returned it, in its native currency. */
  nativePrice: number
  /** The currency Yahoo quoted in (from meta.currency, falling back to the spec). */
  currency: PriceCurrency
  /** 52-week high, converted to SGD like price. */
  hi52: number
  hi52Native: number
  /** The FX rate applied to reach SGD (1 for SGD), or null when unconvertible. */
  fxRate: number | null
}

export interface SbrMarketResult {
  positions: Record<string, SbrMarketQuote>
  stale: boolean
  asOf: string
  /** The EUR/SGD rate used for EUR quotes (DBMFE), with provenance. */
  eurSgdRate: FxRateInfo
  /** The USD/SGD rate used for USD quotes, with provenance. */
  usdSgdRate: FxRateInfo
}

interface YahooQuote {
  price: number
  currency: string | null
}

async function fetchYahooQuote(symbol: string): Promise<YahooQuote> {
  for (const host of YF_HOSTS) {
    try {
      const res = await fetch(
        `https://${host}/v8/finance/chart/${symbol}?interval=1d&range=1d`,
        { headers: { "User-Agent": "Mozilla/5.0 (compatible; AtlasPortfolio/1.0)" }, next: { revalidate: 1800 }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
      )
      if (res.ok) {
        const d = await res.json()
        const meta = d?.chart?.result?.[0]?.meta
        const p = meta?.regularMarketPrice
        if (p && p > 0) {
          return { price: p, currency: typeof meta?.currency === "string" ? meta.currency : null }
        }
      }
    } catch {}
  }
  return { price: 0, currency: null }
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
  const [usdSgdRate, eurSgdRate] = await Promise.all([getCachedUsdSgdRateInfo(), getCachedEurSgdRateInfo()])
  const rows=await Promise.all(Object.entries(symbols).map(async([ticker,symbol])=>({ticker,quote:await fetchYahooQuote(symbol),hi52:await fetchYahoo52wHigh(symbol)})))

  const positions: Record<string, SbrMarketQuote> = {}

  for (const row of rows) {
    if (row.quote.price <= 0) continue
    // Yahoo's meta.currency is the authority; the spec's currency is the fallback
    // when Yahoo omits it. Either way the quote is never used without a currency.
    const rawCurrency = (row.quote.currency ?? sbrFundCurrency(row.ticker) ?? "USD").trim().toUpperCase()
    if (rawCurrency !== "USD" && rawCurrency !== "EUR" && rawCurrency !== "SGD") continue
    const currency = rawCurrency as PriceCurrency
    const fxRate = sgdRateFor(currency, usdSgdRate.rate, eurSgdRate.rate)
    // No rate for this currency (EUR rate missing) → drop the quote as stale
    // rather than carry an unconverted EUR number into an SGD calculation.
    if (fxRate === null) continue
    const hi52Native = row.hi52 > 0 ? row.hi52 : row.quote.price
    positions[row.ticker] = {
      price: convertToSgd(row.quote.price, currency, usdSgdRate.rate, eurSgdRate.rate),
      nativePrice: row.quote.price,
      currency,
      hi52: convertToSgd(hi52Native, currency, usdSgdRate.rate, eurSgdRate.rate),
      hi52Native,
      fxRate,
    }
  }

  // A portfolio-level "fresh" badge is allowed only when every governed building block
  // returned a usable, converted quote. Partial success must remain visibly stale.
  const stale = rows.some(row => row.quote.price <= 0) || Object.keys(positions).length !== Object.keys(symbols).length

  return { positions, stale, asOf, eurSgdRate, usdSgdRate }
}
