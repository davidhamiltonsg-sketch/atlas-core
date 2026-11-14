/**
 * Unit tests for lib/fx-history.ts — the never-throw contract only.
 *
 * FX history is observability, not the critical path: when there is no
 * DATABASE_URL (unit tests, contract checks) every function must degrade
 * to null / [] instead of throwing, so a missing table or an unapplied
 * migration can never take down a dashboard render. Live-DB behaviour
 * (recording, durable fallback, median reference) is exercised by the
 * Playwright/CI suite against a real SQLite database, not here.
 */
import { describe, it, expect, beforeEach } from "vitest"
import {
  checkFxFallbackAlert,
  getDurableFallbackSince,
  getFxRateHistory,
  getFxReferenceRate,
  recordFxRate,
} from "@/lib/fx-history"

describe("fx-history never-throw contract (no DATABASE_URL)", () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL
  })

  it("recordFxRate does not throw without a database", async () => {
    await expect(
      recordFxRate("USD/SGD", {
        rate: 1.35, asOf: null, source: "hardcoded-fallback", stale: true,
        fallback: true, fallbackSince: new Date().toISOString(), fallbackAgeHours: 0,
      }),
    ).resolves.toBeUndefined()
  })

  it("getFxRateHistory returns [] without a database", async () => {
    await expect(getFxRateHistory("USD/SGD")).resolves.toEqual([])
  })

  it("getDurableFallbackSince returns null without a database", async () => {
    await expect(getDurableFallbackSince("USD/SGD")).resolves.toBeNull()
  })

  it("checkFxFallbackAlert reports no fallback without a database", async () => {
    await expect(checkFxFallbackAlert("USD/SGD")).resolves.toEqual({
      pair: "USD/SGD", inFallback: false, since: null, ageHours: null, alert: false,
    })
  })

  it("getFxReferenceRate returns null without a database (band disabled, never guessed)", async () => {
    await expect(getFxReferenceRate()).resolves.toBeNull()
  })
})
