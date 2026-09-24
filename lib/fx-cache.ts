/**
 * Atlas Core — USD/SGD FX rate: single fetcher + cross-page cache.
 *
 * This is THE one place the app fetches the USD→SGD rate (Yahoo Finance,
 * query1 → query2 fallback, hardcoded 1.35 fallback when both are down).
 *
 * Problem the cache solves: without it, Dashboard and Portfolio pages fetch the
 * rate independently, leading to different rates if called seconds apart — the
 * same holding then shows different SGD values on different pages. The rate is
 * cached for 5 minutes, so normal browsing (dashboard → portfolio → back) shows
 * a consistent SGD figure instead of a value that jumps on every navigation.
 *
 * Usage (Server Components, Server Actions, cron sync):
 *   const rate = await getCachedUsdSgdRate()
 *
 * Do NOT call clearFxCache() at the end of a page render — that forces a fresh
 * network fetch on every subsequent page load and defeats the cross-page
 * consistency this module exists for. Reserve it for callers that genuinely
 * need a guaranteed-fresh rate regardless of cache age (e.g. an explicit
 * "refresh now" action).
 */

const YF_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]
const FALLBACK_RATE = 1.35
// EUR/SGD fallback — DBMFE (SBR's managed-futures sleeve, "R EUR" share class, Euronext
// Paris) is the one governed fund actually denominated in EUR; everything else in either
// book trades in USD or SGD. Approximate spot as of when this was added — a live miss only
// falls back to this for the rare case both Yahoo hosts are down.
const FALLBACK_EUR_RATE = 1.45

// This is awaited directly inside every page's render with no fallback path if it hangs —
// a fetch with no signal can wait forever on a connection Yahoo accepts but never answers,
// and looping over both hosts would double that hang. Bound each host's attempt so a stuck
// request falls through to the next host (or the fallback rate) in seconds, not five minutes.
const FETCH_TIMEOUT_MS = 8000

async function fetchYahooRate(pair: string, fallback: number): Promise<number> {
  for (const host of YF_HOSTS) {
    try {
      const res = await fetch(
        `https://${host}/v8/finance/chart/${pair}?interval=1d&range=1d`,
        { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
      )
      if (res.ok) {
        const d = await res.json()
        const rate = d?.chart?.result?.[0]?.meta?.regularMarketPrice
        if (rate && rate > 0) return rate
      }
    } catch {}
  }
  return fallback
}

/** Fetch the live USD→SGD rate (uncached). Prefer getCachedUsdSgdRate(). */
export async function getUsdSgdRate(): Promise<number> {
  return fetchYahooRate("USDSGD=X", FALLBACK_RATE)
}

/** Fetch the live EUR→SGD rate (uncached). Prefer getCachedEurSgdRate(). */
export async function getEurSgdRate(): Promise<number> {
  return fetchYahooRate("EURSGD=X", FALLBACK_EUR_RATE)
}

interface CachedRate {
  rate: number
  timestamp: number
}

let cachedRate: CachedRate | null = null
let pendingFetch: Promise<number> | null = null
let cachedEurRate: CachedRate | null = null
let pendingEurFetch: Promise<number> | null = null

// Cache duration: 5 minutes — long enough that ordinary navigation between pages shows a
// consistent rate, short enough that a genuinely stale rate self-heals without intervention.
const CACHE_DURATION_MS = 5 * 60 * 1000

/**
 * Get the USD/SGD exchange rate with caching.
 * Returns the cached rate if <5 seconds old, otherwise fetches a fresh rate.
 * Concurrent callers share a single in-flight fetch, so components rendered in
 * parallel within one page always see the same rate from one network call.
 *
 * @returns USD/SGD rate (e.g., 1.35 means 1 USD = 1.35 SGD)
 */
export async function getCachedUsdSgdRate(): Promise<number> {
  const now = Date.now()
  if (cachedRate && now - cachedRate.timestamp < CACHE_DURATION_MS) {
    return cachedRate.rate
  }
  if (pendingFetch) return pendingFetch
  pendingFetch = (async () => {
    try {
      const rate = await getUsdSgdRate()
      cachedRate = { rate, timestamp: Date.now() }
      return rate
    } finally {
      pendingFetch = null
    }
  })()
  return pendingFetch
}

/**
 * Get the EUR/SGD exchange rate with caching. Same shape and TTL as getCachedUsdSgdRate() —
 * see that doc comment for the cross-page consistency rationale.
 *
 * @returns EUR/SGD rate (e.g., 1.45 means 1 EUR = 1.45 SGD)
 */
export async function getCachedEurSgdRate(): Promise<number> {
  const now = Date.now()
  if (cachedEurRate && now - cachedEurRate.timestamp < CACHE_DURATION_MS) {
    return cachedEurRate.rate
  }
  if (pendingEurFetch) return pendingEurFetch
  pendingEurFetch = (async () => {
    try {
      const rate = await getEurSgdRate()
      cachedEurRate = { rate, timestamp: Date.now() }
      return rate
    } finally {
      pendingEurFetch = null
    }
  })()
  return pendingEurFetch
}

/**
 * Convert a position-level amount (positionValue, costBasis, unrealizedPnl — anything IBKR
 * reports per-position) from its OWN instrument currency to SGD.
 *
 * These fields are NOT pre-converted to the account's base currency despite the field names
 * suggesting otherwise — confirmed against a live account (`get_account_balances`: per-currency
 * stock_market_value is the raw, unconverted instrument-currency figure; only the BASE row is
 * true SGD) and against real Flex XML (positionValue / markPrice reproduces the unit count
 * exactly, with no FX factor applied). SGD (pass through), USD and — when a rate is supplied —
 * EUR can be converted correctly; eurSgdRate is optional (not every caller has fetched one) so
 * a caller that omits it keeps the old behaviour: EUR passes through unconverted rather than
 * guessing. Any other currency (GBp, ...) is always returned unconverted, since guessing would
 * trade one currency bug for another; callers should log when that happens so a real occurrence
 * is visible instead of silently wrong.
 */
export function convertToSgd(value: number, currency: string | null | undefined, usdSgdRate: number, eurSgdRate?: number): number {
  const c = currency?.trim().toUpperCase()
  if (c === "SGD") return value
  if (c === "USD") return value * usdSgdRate
  if (c === "EUR" && eurSgdRate != null) return value * eurSgdRate
  return value
}

/**
 * The rate convertToSgd() would actually use for this currency, or null when it can't convert
 * (same cases as isConvertibleToSgd). Lets a caller RECORD which rate produced an SGD figure —
 * e.g. Snapshot.costBasisFxRate — instead of only keeping the converted result, so a later
 * reader can tell FX movement since that conversion apart from a real price change (see
 * lib/valuation.ts's fxEffectSgd/priceReturnSgd).
 */
export function sgdRateFor(currency: string | null | undefined, usdSgdRate: number, eurSgdRate?: number): number | null {
  const c = currency?.trim().toUpperCase()
  if (c === "SGD") return 1
  if (c === "USD") return usdSgdRate
  if (c === "EUR" && eurSgdRate != null) return eurSgdRate
  return null
}

/** True when convertToSgd() can actually convert this currency (used to decide whether to log
 *  an "unhandled currency" warning at the call site). Pass eurSgdRate when the caller has one,
 *  so a EUR position with a real rate available doesn't log a false "unhandled" warning. */
export function isConvertibleToSgd(currency: string | null | undefined, eurSgdRate?: number): boolean {
  const c = currency?.trim().toUpperCase()
  return c === "SGD" || c === "USD" || (c === "EUR" && eurSgdRate != null)
}

/**
 * Clear the FX rate cache.
 * Call this at the end of a request to ensure fresh rates on the next request.
 */
export function clearFxCache(): void {
  cachedRate = null
  cachedEurRate = null
}

/**
 * Get the current cache state (for testing/debugging).
 * @returns Current cached USD/SGD rate or null if not cached
 */
export function getCacheState(): CachedRate | null {
  return cachedRate
}

/**
 * Reset the cache (for testing).
 * @internal
 */
export function _testResetCache(): void {
  cachedRate = null
  pendingFetch = null
  cachedEurRate = null
  pendingEurFetch = null
}
