/**
 * HKD/AUD → SGD rates for retirement-account display only (Sun Life HK MPF, Australian
 * Retirement Trust super — see lib/retirement.ts).
 *
 * Deliberately separate from lib/fx-cache.ts rather than widening convertToSgd(). That
 * function's own doc comment is explicit that only SGD/USD convert correctly today and any
 * other currency should be flagged, not guessed — call sites across the app (position values,
 * cost basis, cash balances) rely on that "unhandled currency" signal meaning something is
 * genuinely wrong. HKD and AUD are not wrong here; they are the EXPECTED currencies for these
 * two accounts, so they get their own small, equally-honest fetch-or-fallback pair instead of
 * teaching the general-purpose function about a scope it was never meant to cover.
 *
 * Same shape as fx-cache.ts on purpose: Yahoo Finance chart endpoint, 5-minute cache, a
 * hardcoded fallback when the network is down. Fallback rates are rough, manually-set
 * approximations (documented at the constant) — good enough that a fetch outage doesn't blank
 * the combined-net-worth figure, not a substitute for the live rate.
 */

const YF_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]

// Rough manual approximations, only used when both Yahoo hosts are unreachable.
const FALLBACK_HKD_SGD = 0.173 // ~ 1 USD : 7.8 HKD, 1 USD : 1.35 SGD
const FALLBACK_AUD_SGD = 0.90

interface CachedRate { rate: number; timestamp: number }
const CACHE_DURATION_MS = 5 * 60 * 1000
const cache = new Map<string, CachedRate>()
const pending = new Map<string, Promise<number>>()

// This is awaited directly inside the Cockpit's page render with no fallback path if it
// hangs — a fetch with no signal can wait forever on a connection Yahoo accepts but never
// answers, and looping over both hosts would double that hang. Bound each host's attempt so
// a stuck request falls through to the next host (or the fallback rate) in seconds.
const FETCH_TIMEOUT_MS = 8000

async function fetchYahooRate(ticker: string, fallback: number): Promise<number> {
  for (const host of YF_HOSTS) {
    try {
      const res = await fetch(
        `https://${host}/v8/finance/chart/${ticker}?interval=1d&range=1d`,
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

async function getCachedRate(cacheKey: string, ticker: string, fallback: number): Promise<number> {
  const cached = cache.get(cacheKey)
  if (cached && Date.now() - cached.timestamp < CACHE_DURATION_MS) return cached.rate
  const existing = pending.get(cacheKey)
  if (existing) return existing
  const fetchPromise = (async () => {
    try {
      const rate = await fetchYahooRate(ticker, fallback)
      cache.set(cacheKey, { rate, timestamp: Date.now() })
      return rate
    } finally {
      pending.delete(cacheKey)
    }
  })()
  pending.set(cacheKey, fetchPromise)
  return fetchPromise
}

export async function getCachedHkdSgdRate(): Promise<number> {
  return getCachedRate("HKDSGD", "HKDSGD=X", FALLBACK_HKD_SGD)
}

export async function getCachedAudSgdRate(): Promise<number> {
  return getCachedRate("AUDSGD", "AUDSGD=X", FALLBACK_AUD_SGD)
}

/** Convert a retirement account's native-currency balance to SGD. HKD/AUD only — anything
 *  else is returned unconverted (never guessed), matching lib/fx-cache.ts's convertToSgd. */
export function convertRetirementToSgd(value: number, currency: string, hkdSgdRate: number, audSgdRate: number): number {
  const c = currency.trim().toUpperCase()
  if (c === "SGD") return value
  if (c === "HKD") return value * hkdSgdRate
  if (c === "AUD") return value * audSgdRate
  return value
}

/** @internal test-only reset */
export function _testResetRetirementFxCache(): void {
  cache.clear()
  pending.clear()
}
