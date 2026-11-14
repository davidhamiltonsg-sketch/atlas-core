/**
 * Atlas Core — USD/SGD (and EUR/SGD) FX rate: single fetcher + cross-page cache.
 *
 * This is THE one place the app fetches the USD→SGD rate.
 *
 * Live first, fallback visible — never silent:
 * - Primary live source: Yahoo Finance (query1 → query2), as before. Its
 *   `regularMarketTime` is a real quote time and is used as `asOf`.
 * - Second live source: Finnhub forex (/forex/rates, the keyed provider the
 *   app already uses for prices) — tried only when Yahoo fails. Its endpoint
 *   returns no per-quote timestamp, so `asOf` there is the fetch time.
 * - Third live source: open.er-api.com (free, no key) — tried only when
 *   Yahoo and Finnhub both fail, so a Yahoo outage alone does not flip the
 *   app onto a hardcoded rate.
 * - Last resort only: a hardcoded fallback rate (USD/SGD 1.35, EUR/SGD 1.45).
 *   A fallback rate is ALWAYS marked stale, carries the time it was first
 *   used, and is surfaced on the dashboard — NAV computed from it is
 *   indicative, not live. The fallback is never returned as if it were live.
 *
 * Problem the cache solves: without it, Dashboard and Portfolio pages fetch the
 * rate independently, leading to different rates if called seconds apart — the
 * same holding then shows different SGD values on different pages. The rate is
 * cached for 5 minutes, so normal browsing (dashboard → portfolio → back) shows
 * a consistent SGD figure instead of a value that jumps on every navigation.
 *
 * Usage (Server Components, Server Actions, cron sync):
 *   const fx = await getCachedUsdSgdRateInfo()   // { rate, asOf, source, stale, ... }
 *   const rate = await getCachedUsdSgdRate()     // numeric only, backwards-compatible
 *
 * Fallback-age alerting: the first time a fallback is used in this server
 * instance its timestamp is recorded (`fallbackSince`). Every fallback use is
 * logged, and use lasting >24h is logged as a warning. The durable version
 * lives in lib/fx-history.ts: every fresh fetch is recorded in the
 * FxRateEvent table, and getDurableFallbackSince() answers from that record
 * instead of this instance's memory, so the >24h alert survives serverless
 * instance recycling. The in-memory timestamp below is kept as the
 * best-effort signal for the first fallback use, before any history exists.
 * Every fresh fetch is recorded (fire-and-forget, never throws) — that
 * history is also what the SBR FX reference rate is computed from.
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
// falls back to this for the rare case every live source is down.
const FALLBACK_EUR_RATE = 1.45

// This is awaited directly inside every page's render with no fallback path if it hangs —
// a fetch with no signal can wait forever on a connection Yahoo accepts but never answers,
// and looping over both hosts would double that hang. Bound each host's attempt so a stuck
// request falls through to the next host (or the fallback rate) in seconds, not five minutes.
const FETCH_TIMEOUT_MS = 8000

import { getDurableFallbackSince, recordFxRate } from "@/lib/fx-history"

/** Where a rate came from. `live` = a market quote fetched just now; `cache` = a live
 *  quote fetched within the 5-minute cache window; `fallback` = the hardcoded rate. */
export type FxRateSource = "yahoo-live" | "finnhub-live" | "er-api-live" | "cache" | "hardcoded-fallback"

export interface FxRateInfo {
  rate: number
  /** ISO timestamp of the live quote, or null when this is the hardcoded fallback. */
  asOf: string | null
  source: FxRateSource
  /** True whenever the rate is NOT a live quote (cached live quote counts as live
   *  for this flag only if it is still inside the cache window — see below). */
  stale: boolean
  /** True only when `rate` is the hardcoded fallback. */
  fallback: boolean
  /** ISO timestamp when the fallback first started being used in this server
   *  instance, or null when a live rate is in use. */
  fallbackSince: string | null
  /** Hours since the fallback started being used, or null when live. */
  fallbackAgeHours: number | null
}

const FALLBACK_ALERT_AFTER_MS = 24 * 60 * 60 * 1000

/** Yahoo chart price + its real quote time (regularMarketTime, seconds). */
async function fetchYahooRate(pair: string): Promise<{ rate: number; asOf: string } | null> {
  for (const host of YF_HOSTS) {
    try {
      const res = await fetch(
        `https://${host}/v8/finance/chart/${pair}?interval=1d&range=1d`,
        { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
      )
      if (res.ok) {
        const d = await res.json()
        const meta = d?.chart?.result?.[0]?.meta
        const rate = meta?.regularMarketPrice
        if (rate && rate > 0) {
          const quoteTime = typeof meta?.regularMarketTime === "number" && meta.regularMarketTime > 0
            ? new Date(meta.regularMarketTime * 1000).toISOString()
            : new Date().toISOString()
          return { rate, asOf: quoteTime }
        }
      }
    } catch {}
  }
  return null
}

/** Finnhub forex — the keyed provider the app already uses. Null when the
 *  key is missing, the plan excludes forex, or the fetch fails. */
async function fetchFinnhubRate(from: string, to: string): Promise<{ rate: number; asOf: string } | null> {
  try {
    const { getFinnhubFxRate } = await import("@/lib/finnhub")
    return await getFinnhubFxRate(from, to)
  } catch {
    return null
  }
}

/** Secondary live source, no key required. Only called when Yahoo fails for a pair. */
async function fetchErApiRate(from: string, to: string): Promise<number | null> {
  try {
    const res = await fetch(`https://open.er-api.com/v6/latest/${from}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!res.ok) return null
    const d = await res.json()
    const rate = d?.rates?.[to]
    return rate && rate > 0 ? rate : null
  } catch {
    return null
  }
}

interface CachedRate {
  info: FxRateInfo
  timestamp: number
}

let cachedRate: CachedRate | null = null
let pendingFetch: Promise<FxRateInfo> | null = null
let cachedEurRate: CachedRate | null = null
let pendingEurFetch: Promise<FxRateInfo> | null = null
/** When the current fallback period started (per pair), in this server instance. */
let usdFallbackSince: number | null = null
let eurFallbackSince: number | null = null

function fallbackInfo(rate: number, since: number | null): FxRateInfo {
  const now = Date.now()
  const started = since ?? now
  return {
    rate,
    asOf: null,
    source: "hardcoded-fallback",
    stale: true,
    fallback: true,
    fallbackSince: new Date(started).toISOString(),
    fallbackAgeHours: Math.round(((now - started) / 3_600_000) * 10) / 10,
  }
}

function logFallback(pair: string, info: FxRateInfo): void {
  const age = info.fallbackAgeHours ?? 0
  if (age * 3_600_000 >= FALLBACK_ALERT_AFTER_MS) {
    console.warn(
      `[atlas-core] FX fallback in use for >24h: ${pair} = ${info.rate} (hardcoded fallback since ${info.fallbackSince}). ` +
        "NAV in SGD is indicative, not live. Check Yahoo and er-api.com availability."
    )
  } else {
    console.warn(
      `[atlas-core] FX live fetch failed: ${pair} using hardcoded fallback ${info.rate} since ${info.fallbackSince}.`
    )
  }
}

async function fetchLiveRateInfo(pair: string, from: string, to: string, fallback: number): Promise<FxRateInfo> {
  const yahoo = await fetchYahooRate(pair)
  if (yahoo !== null) {
    return { rate: yahoo.rate, asOf: yahoo.asOf, source: "yahoo-live", stale: false, fallback: false, fallbackSince: null, fallbackAgeHours: null }
  }
  const finnhub = await fetchFinnhubRate(from, to)
  if (finnhub !== null) {
    return { rate: finnhub.rate, asOf: finnhub.asOf, source: "finnhub-live", stale: false, fallback: false, fallbackSince: null, fallbackAgeHours: null }
  }
  const erApi = await fetchErApiRate(from, to)
  if (erApi !== null) {
    return { rate: erApi, asOf: new Date().toISOString(), source: "er-api-live", stale: false, fallback: false, fallbackSince: null, fallbackAgeHours: null }
  }
  return fallbackInfo(fallback, null)
}

async function getUsdSgdRateInfoUncached(): Promise<FxRateInfo> {
  const info = await fetchLiveRateInfo("USDSGD=X", "USD", "SGD", FALLBACK_RATE)
  if (info.fallback) {
    // Prefer the durable record: the fallback may have started in an
    // earlier serverless instance than this one.
    const durable = await getDurableFallbackSince("USD/SGD").catch(() => null)
    if (durable) usdFallbackSince = durable.getTime()
    if (usdFallbackSince === null) usdFallbackSince = Date.now()
    const withSince = fallbackInfo(FALLBACK_RATE, usdFallbackSince)
    logFallback("USD/SGD", withSince)
    void recordFxRate("USD/SGD", withSince)
    return withSince
  }
  usdFallbackSince = null
  void recordFxRate("USD/SGD", info)
  return info
}

async function getEurSgdRateInfoUncached(): Promise<FxRateInfo> {
  const info = await fetchLiveRateInfo("EURSGD=X", "EUR", "SGD", FALLBACK_EUR_RATE)
  if (info.fallback) {
    const durable = await getDurableFallbackSince("EUR/SGD").catch(() => null)
    if (durable) eurFallbackSince = durable.getTime()
    if (eurFallbackSince === null) eurFallbackSince = Date.now()
    const withSince = fallbackInfo(FALLBACK_EUR_RATE, eurFallbackSince)
    logFallback("EUR/SGD", withSince)
    void recordFxRate("EUR/SGD", withSince)
    return withSince
  }
  eurFallbackSince = null
  void recordFxRate("EUR/SGD", info)
  return info
}

// Cache duration: 5 minutes — long enough that ordinary navigation between pages shows a
// consistent rate, short enough that a genuinely stale rate self-heals without intervention.
const CACHE_DURATION_MS = 5 * 60 * 1000

/**
 * Get the USD/SGD exchange rate with caching, with provenance.
 * Returns the cached live rate if <5 minutes old, otherwise fetches a fresh rate.
 * Concurrent callers share a single in-flight fetch, so components rendered in
 * parallel within one page always see the same rate from one network call.
 */
export async function getCachedUsdSgdRateInfo(): Promise<FxRateInfo> {
  const now = Date.now()
  if (cachedRate && now - cachedRate.timestamp < CACHE_DURATION_MS) {
    return { ...cachedRate.info, source: cachedRate.info.fallback ? "hardcoded-fallback" : "cache" }
  }
  if (pendingFetch) return pendingFetch
  pendingFetch = (async () => {
    try {
      const info = await getUsdSgdRateInfoUncached()
      cachedRate = { info, timestamp: Date.now() }
      return info
    } finally {
      pendingFetch = null
    }
  })()
  return pendingFetch
}

/** Get the EUR/SGD exchange rate with caching, with provenance. Same shape as the USD one. */
export async function getCachedEurSgdRateInfo(): Promise<FxRateInfo> {
  const now = Date.now()
  if (cachedEurRate && now - cachedEurRate.timestamp < CACHE_DURATION_MS) {
    return { ...cachedEurRate.info, source: cachedEurRate.info.fallback ? "hardcoded-fallback" : "cache" }
  }
  if (pendingEurFetch) return pendingEurFetch
  pendingEurFetch = (async () => {
    try {
      const info = await getEurSgdRateInfoUncached()
      cachedEurRate = { info, timestamp: Date.now() }
      return info
    } finally {
      pendingEurFetch = null
    }
  })()
  return pendingEurFetch
}

/** Fetch the live USD→SGD rate (uncached). Prefer getCachedUsdSgdRateInfo(). */
export async function getUsdSgdRate(): Promise<number> {
  return (await getUsdSgdRateInfoUncached()).rate
}

/** Fetch the live EUR→SGD rate (uncached). Prefer getCachedEurSgdRateInfo(). */
export async function getEurSgdRate(): Promise<number> {
  return (await getEurSgdRateInfoUncached()).rate
}

/**
 * Get the USD/SGD exchange rate with caching (numeric only, backwards-compatible).
 * @returns USD/SGD rate (e.g., 1.35 means 1 USD = 1.35 SGD)
 */
export async function getCachedUsdSgdRate(): Promise<number> {
  return (await getCachedUsdSgdRateInfo()).rate
}

/**
 * Get the EUR/SGD exchange rate with caching (numeric only, backwards-compatible).
 * @returns EUR/SGD rate (e.g., 1.45 means 1 EUR = 1.45 SGD)
 */
export async function getCachedEurSgdRate(): Promise<number> {
  return (await getCachedEurSgdRateInfo()).rate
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
 * @returns The cached entry ({ info, timestamp }) or null if not cached.
 *   The rate itself is at the returned value's `info.rate`.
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
  usdFallbackSince = null
  eurFallbackSince = null
}
