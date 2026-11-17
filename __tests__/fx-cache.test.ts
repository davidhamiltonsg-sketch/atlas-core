/**
 * Unit tests for fx-cache.ts
 * Tests FX rate caching and TTL behavior.
 *
 * fx-cache owns the USD/SGD + EUR/SGD fetch (Finnhub first, then Yahoo,
 * then er-api, then the hardcoded fallback), so the network is mocked by
 * stubbing global fetch with provider-shaped payloads.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import {
  getCachedUsdSgdRate,
  getCachedUsdSgdRateInfo,
  getCachedEurSgdRate,
  getCachedEurSgdRateInfo,
  clearFxCache,
  getCacheState,
  _testResetCache,
  convertToSgd,
  isConvertibleToSgd,
} from "@/lib/fx-cache"

let mockFxRateValue = 1.35
let mockFxRateCallCount = 0

const fetchMock = vi.fn(async () => {
  mockFxRateCallCount++
  return {
    ok: true,
    json: async () => ({
      chart: { result: [{ meta: { regularMarketPrice: mockFxRateValue } }] },
    }),
  } as unknown as Response
})

describe("fx-cache", () => {
  beforeEach(() => {
    _testResetCache()
    mockFxRateCallCount = 0
    mockFxRateValue = 1.35
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe("getCachedUsdSgdRate", () => {
    it("should fetch rate on first call", async () => {
      mockFxRateValue = 1.35
      const rate = await getCachedUsdSgdRate()

      expect(rate).toBe(1.35)
      expect(mockFxRateCallCount).toBe(1)
    })

    it("should cache rate for subsequent calls within TTL", async () => {
      mockFxRateValue = 1.35
      const rate1 = await getCachedUsdSgdRate()

      // Change the mock value to simulate market movement
      mockFxRateValue = 1.36

      // But the cache should still return the old value
      const rate2 = await getCachedUsdSgdRate()

      expect(rate1).toBe(1.35)
      expect(rate2).toBe(1.35) // Same as rate1, not 1.36
      expect(mockFxRateCallCount).toBe(1) // Only called once
    })

    it("should invalidate cache after clearFxCache()", async () => {
      mockFxRateValue = 1.35
      const rate1 = await getCachedUsdSgdRate()

      clearFxCache()

      mockFxRateValue = 1.36
      const rate2 = await getCachedUsdSgdRate()

      expect(rate1).toBe(1.35)
      expect(rate2).toBe(1.36) // New value after cache clear
      expect(mockFxRateCallCount).toBe(2)
    })

    it("should handle multiple rapid calls efficiently", async () => {
      mockFxRateValue = 1.35
      const rates = await Promise.all([
        getCachedUsdSgdRate(),
        getCachedUsdSgdRate(),
        getCachedUsdSgdRate(),
        getCachedUsdSgdRate(),
        getCachedUsdSgdRate(),
      ])

      // All should be 1.35
      rates.forEach((rate) => expect(rate).toBe(1.35))
      // But only fetched once — concurrent callers share the in-flight fetch
      expect(mockFxRateCallCount).toBe(1)
    })
  })

  describe("clearFxCache", () => {
    it("should clear the cache", async () => {
      mockFxRateValue = 1.35
      await getCachedUsdSgdRate()

      const cacheState1 = getCacheState()
      expect(cacheState1).not.toBeNull()

      clearFxCache()

      const cacheState2 = getCacheState()
      expect(cacheState2).toBeNull()
    })

    it("should allow fresh fetch after clear", async () => {
      mockFxRateValue = 1.35
      const rate1 = await getCachedUsdSgdRate()

      clearFxCache()
      mockFxRateValue = 1.37

      const rate2 = await getCachedUsdSgdRate()

      expect(rate1).toBe(1.35)
      expect(rate2).toBe(1.37)
      expect(mockFxRateCallCount).toBe(2)
    })
  })

  describe("getCacheState", () => {
    it("should return null when cache is empty", () => {
      const state = getCacheState()
      expect(state).toBeNull()
    })

    it("should return cache state after fetch", async () => {
      mockFxRateValue = 1.35
      await getCachedUsdSgdRate()

      const state = getCacheState()
      expect(state).not.toBeNull()
      // CachedRate wraps the full FxRateInfo since PR #118 (provenance):
      // the rate lives at state.info.rate, not state.rate.
      expect(state?.info.rate).toBe(1.35)
      expect(state?.info.source).toBe("yahoo-live")
      expect(state?.info.stale).toBe(false)
      expect(state?.info.fallback).toBe(false)
      expect(typeof state?.timestamp).toBe("number")
    })
  })

  describe("Integration with Server Components", () => {
    it("should maintain consistent rate across component renders", async () => {
      mockFxRateValue = 1.35

      // Simulate two components fetching FX rate in parallel
      const [rate1, rate2] = await Promise.all([
        getCachedUsdSgdRate(),
        getCachedUsdSgdRate(),
      ])

      expect(rate1).toBe(rate2)
      expect(mockFxRateCallCount).toBe(1) // Fetched only once
    })

    it("should support page-render pattern with cache clear", async () => {
      mockFxRateValue = 1.35

      // Simulate page render with multiple components
      const rates = await Promise.all([
        getCachedUsdSgdRate(),
        getCachedUsdSgdRate(),
        getCachedUsdSgdRate(),
      ])

      // All rates should be consistent
      expect(rates.every((r) => r === rates[0])).toBe(true)

      // Clear at end of render
      clearFxCache()

      // Next page render starts fresh
      mockFxRateValue = 1.36
      const freshRate = await getCachedUsdSgdRate()
      expect(freshRate).toBe(1.36)
    })
  })

  describe("Edge cases", () => {
    it("should fall back to 1.35 when every Yahoo host fails", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => {
        throw new Error("network down")
      }))

      const rate = await getCachedUsdSgdRate()
      expect(rate).toBe(1.35)
    })

    it("should not interfere with other calls", async () => {
      mockFxRateValue = 1.35

      const rate1 = await getCachedUsdSgdRate()
      // Cache is still active

      // Clear for next request
      clearFxCache()

      mockFxRateValue = 1.4
      const rate2 = await getCachedUsdSgdRate()

      expect(rate1).not.toBe(rate2)
    })
  })

  describe("Consistency guarantees", () => {
    it("should guarantee same rate for all renders within page load", async () => {
      mockFxRateValue = 1.35

      // Simulate page components calling FX rate in order
      const dashboardRate = await getCachedUsdSgdRate()
      const portfolioRate = await getCachedUsdSgdRate()
      const reportsRate = await getCachedUsdSgdRate()

      expect(dashboardRate).toBe(portfolioRate)
      expect(portfolioRate).toBe(reportsRate)
      expect(mockFxRateCallCount).toBe(1)
    })

    it("should fetch fresh rate between page renders", async () => {
      // First page render
      mockFxRateValue = 1.35
      const rate1 = await getCachedUsdSgdRate()
      clearFxCache()

      // Second page render (user navigates away and back)
      mockFxRateValue = 1.4
      const rate2 = await getCachedUsdSgdRate()
      clearFxCache()

      // Third page render
      mockFxRateValue = 1.42
      const rate3 = await getCachedUsdSgdRate()

      expect(rate1).toBe(1.35)
      expect(rate2).toBe(1.4)
      expect(rate3).toBe(1.42)
      expect(mockFxRateCallCount).toBe(3)
    })
  })

  // Fixture is the real account_balances breakdown pulled live from IBKR for this exact
  // account: USD stock_market_value 139880.21 at exchange_rate 1.29109945 reconciles to the
  // BASE (SGD) row's 180599.26 — i.e. IBKR's per-position figures are NOT pre-converted to
  // account base currency despite the field names, only account-level rollups are. This is
  // the bug convertToSgd exists to fix (see its doc comment).
  describe("convertToSgd", () => {
    const usdSgdRate = 1.29109945

    it("passes an SGD amount through unchanged", () => {
      expect(convertToSgd(1000, "SGD", usdSgdRate)).toBe(1000)
      expect(convertToSgd(1000, "sgd", usdSgdRate)).toBe(1000) // case-insensitive
    })

    it("converts a USD amount to SGD using the live rate", () => {
      expect(convertToSgd(139880.21, "USD", usdSgdRate)).toBeCloseTo(180599.26, 0)
    })

    it("reproduces the real VWRA position from the live account (USD -> SGD)", () => {
      // 454 units, IBKR-reported positionValue 85660.72 USD (raw, unconverted)
      expect(convertToSgd(85660.7166858, "USD", usdSgdRate)).toBeCloseTo(85660.7166858 * usdSgdRate, 6)
    })

    it("passes an unhandled currency through unconverted rather than guessing", () => {
      expect(convertToSgd(1000, "EUR", usdSgdRate)).toBe(1000)
      expect(convertToSgd(1000, "GBP", usdSgdRate)).toBe(1000)
      expect(convertToSgd(1000, null, usdSgdRate)).toBe(1000)
      expect(convertToSgd(1000, undefined, usdSgdRate)).toBe(1000)
    })

    // DBMFE (SBR's managed-futures sleeve) is IBKR's "R EUR" share class — the one governed
    // fund actually reported in EUR. A caller that has fetched a EUR/SGD rate (holdings-sync,
    // refreshLivePrices, the sync-ibkr preview route) must convert it, not pass it through raw
    // — the exact bug that made SBR's NAV read lower than the real brokerage balance.
    it("converts a EUR amount to SGD when a eurSgdRate is supplied", () => {
      const eurSgdRate = 1.45
      expect(convertToSgd(1000, "EUR", usdSgdRate, eurSgdRate)).toBeCloseTo(1450, 6)
      expect(convertToSgd(1000, "eur", usdSgdRate, eurSgdRate)).toBeCloseTo(1450, 6) // case-insensitive
    })

    it("still passes EUR through unconverted when no eurSgdRate is supplied (backward compatible)", () => {
      expect(convertToSgd(1000, "EUR", usdSgdRate)).toBe(1000)
      expect(convertToSgd(1000, "EUR", usdSgdRate, undefined)).toBe(1000)
    })

    it("never lets a EUR rate leak into a USD or SGD conversion", () => {
      const eurSgdRate = 1.45
      expect(convertToSgd(1000, "USD", usdSgdRate, eurSgdRate)).toBeCloseTo(1000 * usdSgdRate, 6)
      expect(convertToSgd(1000, "SGD", usdSgdRate, eurSgdRate)).toBe(1000)
    })
  })

  describe("isConvertibleToSgd", () => {
    it("is true for SGD and USD (case-insensitive)", () => {
      expect(isConvertibleToSgd("SGD")).toBe(true)
      expect(isConvertibleToSgd("usd")).toBe(true)
    })

    it("is false for any other currency, including missing", () => {
      expect(isConvertibleToSgd("EUR")).toBe(false)
      expect(isConvertibleToSgd("GBP")).toBe(false)
      expect(isConvertibleToSgd(null)).toBe(false)
      expect(isConvertibleToSgd(undefined)).toBe(false)
    })

    it("is true for EUR only when a eurSgdRate is supplied", () => {
      expect(isConvertibleToSgd("EUR", 1.45)).toBe(true)
      expect(isConvertibleToSgd("eur", 1.45)).toBe(true) // case-insensitive
      expect(isConvertibleToSgd("EUR")).toBe(false)
      expect(isConvertibleToSgd("EUR", undefined)).toBe(false)
    })

    it("a supplied eurSgdRate never makes a different currency convertible", () => {
      expect(isConvertibleToSgd("GBP", 1.45)).toBe(false)
      expect(isConvertibleToSgd(null, 1.45)).toBe(false)
    })
  })

  describe("Finnhub-first source order", () => {
    // URL-aware dispatch mock: each provider's behaviour is controlled
    // independently, and calls are counted per provider — the reorder is
    // about WHO answers, so the tests must see each hop, not just a total.
    // Distinct rates per provider prove which one actually served the rate.
    let calls: { finnhub: number; yahoo: number; erApi: number }
    let finnhubBehaviour: "ok" | "throw" | "empty"
    let yahooBehaviour: "ok" | "throw"
    let erApiBehaviour: "ok" | "throw"

    const dispatchMock = vi.fn(async (url: string) => {
      if (url.includes("finnhub.io")) {
        calls.finnhub++
        if (finnhubBehaviour === "throw") throw new Error("finnhub down")
        if (finnhubBehaviour === "empty") {
          return { ok: true, json: async () => ({ base: "USD", quote: {} }) } as unknown as Response
        }
        const base = url.match(/base=([A-Z]{3})/)?.[1] ?? "USD"
        const rate = base === "EUR" ? 1.47 : 1.31
        return { ok: true, json: async () => ({ base, quote: { SGD: rate } }) } as unknown as Response
      }
      if (url.includes("open.er-api.com")) {
        calls.erApi++
        if (erApiBehaviour === "throw") throw new Error("er-api down")
        return { ok: true, json: async () => ({ rates: { SGD: 1.33 } }) } as unknown as Response
      }
      calls.yahoo++
      if (yahooBehaviour === "throw") throw new Error("yahoo down")
      return {
        ok: true,
        json: async () => ({
          chart: { result: [{ meta: { regularMarketPrice: 1.35, regularMarketTime: 1760000000 } }] },
        }),
      } as unknown as Response
    })

    beforeEach(() => {
      _testResetCache()
      calls = { finnhub: 0, yahoo: 0, erApi: 0 }
      finnhubBehaviour = "ok"
      yahooBehaviour = "ok"
      erApiBehaviour = "ok"
      vi.stubEnv("FINNHUB_API_KEY", "test-key")
      vi.stubGlobal("fetch", dispatchMock)
    })

    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it("uses Finnhub when it succeeds and labels it finnhub-live", async () => {
      const info = await getCachedUsdSgdRateInfo()
      expect(info.rate).toBe(1.31)
      expect(info.source).toBe("finnhub-live")
      expect(info.stale).toBe(false)
      expect(info.fallback).toBe(false)
      expect(calls).toEqual({ finnhub: 1, yahoo: 0, erApi: 0 })
    })

    it("falls through to Yahoo when Finnhub fails", async () => {
      finnhubBehaviour = "throw"
      const info = await getCachedUsdSgdRateInfo()
      expect(info.rate).toBe(1.35)
      expect(info.source).toBe("yahoo-live")
      expect(info.stale).toBe(false)
      expect(info.fallback).toBe(false)
      expect(calls).toEqual({ finnhub: 1, yahoo: 1, erApi: 0 })
    })

    it("falls through to Yahoo when Finnhub returns no SGD quote", async () => {
      finnhubBehaviour = "empty"
      const info = await getCachedUsdSgdRateInfo()
      expect(info.rate).toBe(1.35)
      expect(info.source).toBe("yahoo-live")
      expect(calls).toEqual({ finnhub: 1, yahoo: 1, erApi: 0 })
    })

    it("falls through to er-api when Finnhub and Yahoo both fail", async () => {
      finnhubBehaviour = "throw"
      yahooBehaviour = "throw"
      const info = await getCachedUsdSgdRateInfo()
      expect(info.rate).toBe(1.33)
      expect(info.source).toBe("er-api-live")
      expect(info.stale).toBe(false)
      expect(info.fallback).toBe(false)
      expect(calls).toEqual({ finnhub: 1, yahoo: 2, erApi: 1 })
    })

    it("falls back to the hardcoded rate only when all three live sources fail", async () => {
      finnhubBehaviour = "throw"
      yahooBehaviour = "throw"
      erApiBehaviour = "throw"
      const info = await getCachedUsdSgdRateInfo()
      expect(info.rate).toBe(1.35)
      expect(info.source).toBe("hardcoded-fallback")
      expect(info.stale).toBe(true)
      expect(info.fallback).toBe(true)
      expect(info.asOf).toBeNull()
    })

    it("Finnhub is first for EUR/SGD too", async () => {
      const info = await getCachedEurSgdRateInfo()
      expect(info.rate).toBe(1.47)
      expect(info.source).toBe("finnhub-live")
      expect(info.stale).toBe(false)
      expect(info.fallback).toBe(false)
      expect(calls).toEqual({ finnhub: 1, yahoo: 0, erApi: 0 })
    })

    it("a Finnhub-served rate is still cached for 5 minutes", async () => {
      const first = await getCachedUsdSgdRateInfo()
      expect(first.source).toBe("finnhub-live")
      const second = await getCachedUsdSgdRateInfo()
      expect(second.rate).toBe(1.31)
      expect(second.source).toBe("cache")
      expect(calls.finnhub).toBe(1)
    })
  })

  describe("getCachedEurSgdRate", () => {
    it("fetches and caches independently of the USD/SGD rate", async () => {
      mockFxRateValue = 1.45
      const eurRate = await getCachedEurSgdRate()
      expect(eurRate).toBe(1.45)
      expect(mockFxRateCallCount).toBe(1)

      // A cached USD call must not be satisfied by the EUR cache, or vice versa —
      // they track genuinely different currency pairs.
      mockFxRateValue = 1.35
      const usdRate = await getCachedUsdSgdRate()
      expect(usdRate).toBe(1.35)
      expect(mockFxRateCallCount).toBe(2)

      // EUR rate is still cached from the first call.
      const eurRateAgain = await getCachedEurSgdRate()
      expect(eurRateAgain).toBe(1.45)
      expect(mockFxRateCallCount).toBe(2)
    })

    it("falls back to 1.45 when every Yahoo host fails", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => {
        throw new Error("network down")
      }))

      const rate = await getCachedEurSgdRate()
      expect(rate).toBe(1.45)
    })

    it("clearFxCache() also clears the EUR/SGD cache", async () => {
      mockFxRateValue = 1.45
      await getCachedEurSgdRate()

      clearFxCache()
      mockFxRateValue = 1.5
      const rate = await getCachedEurSgdRate()
      expect(rate).toBe(1.5)
      expect(mockFxRateCallCount).toBe(2)
    })
  })
})
