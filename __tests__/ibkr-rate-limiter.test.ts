/**
 * Unit tests for IBKR rate limiter module.
 *
 * These tests verify the rate limiting logic for IBKR syncs.
 * In a real implementation, these would use a mocked database.
 */

import { describe, it, expect } from "vitest"
import { formatTimeRemaining, decideIbkrSyncGate } from "@/lib/ibkr-rate-limiter"

describe("IBKR Rate Limiter", () => {
  describe("formatTimeRemaining", () => {
    it("should format milliseconds as minutes", () => {
      const ms = 30 * 60 * 1000 // 30 minutes
      expect(formatTimeRemaining(ms)).toBe("30m")
    })

    it("should format milliseconds as hours and minutes", () => {
      const ms = (2 * 60 + 45) * 60 * 1000 // 2h 45m
      expect(formatTimeRemaining(ms)).toBe("2h 45m")
    })

    it("should handle 0 milliseconds", () => {
      expect(formatTimeRemaining(0)).toBe("0m")
    })

    it("should handle 6 hours (sync limit)", () => {
      const ms = 6 * 60 * 60 * 1000
      expect(formatTimeRemaining(ms)).toBe("6h 0m")
    })

    it("should round down minutes", () => {
      const ms = 30 * 60 * 1000 + 45 * 1000 // 30.75 minutes
      expect(formatTimeRemaining(ms)).toBe("30m")
    })

    it("should handle large times", () => {
      const ms = (24 * 60 + 30) * 60 * 1000 // 24h 30m
      expect(formatTimeRemaining(ms)).toBe("24h 30m")
    })
  })

  describe("Rate limiting logic", () => {
    /**
     * These tests verify the rate limiting algorithm:
     * - First sync: always allowed
     * - Subsequent syncs: blocked if < 6 hours since last sync
     * - After 6 hours: allowed again
     */

    it("should allow first sync (no prior sync)", () => {
      // In implementation: lastSync = null → return true
      const hasLastSync = false
      const canSync = !hasLastSync
      expect(canSync).toBe(true)
    })

    it("should block sync within 6 hour window", () => {
      const now = Date.now()
      const lastSyncTime = now - (3 * 60 * 60 * 1000) // 3 hours ago
      const timeSinceSync = now - lastSyncTime
      const sixHours = 6 * 60 * 60 * 1000

      const canSync = timeSinceSync > sixHours
      expect(canSync).toBe(false)
    })

    it("should allow sync after 6 hour window", () => {
      const now = Date.now()
      const lastSyncTime = now - (7 * 60 * 60 * 1000) // 7 hours ago
      const timeSinceSync = now - lastSyncTime
      const sixHours = 6 * 60 * 60 * 1000

      const canSync = timeSinceSync > sixHours
      expect(canSync).toBe(true)
    })

    it("should calculate time until next sync correctly", () => {
      const now = Date.now()
      const lastSyncTime = now - (3 * 60 * 60 * 1000) // 3 hours ago
      const timeSinceSync = now - lastSyncTime
      const sixHours = 6 * 60 * 60 * 1000

      const remaining = Math.max(0, sixHours - timeSinceSync)
      const expectedHours = 3
      const actualHours = Math.floor(remaining / (60 * 60 * 1000))

      expect(actualHours).toBe(expectedHours)
    })
  })
})

// ── The gate itself, as a pure decision ──────────────────────────────────────
// The block above reimplements the window arithmetic inline; these exercise the real
// function. No database: decideIbkrSyncGate takes the history and `now` as arguments
// precisely so the rules can be pinned without one.
describe("decideIbkrSyncGate", () => {
  const NOW = Date.parse("2026-09-02T16:00:00Z")
  const ago = (ms: number) => new Date(NOW - ms)
  const MIN = 60 * 1000
  const HOUR = 60 * MIN

  const never = { lastSuccessAt: null, lastAttemptAt: null, lastOutcome: null }

  it("allows a user who has never synced", () => {
    const g = decideIbkrSyncGate(never, NOW)
    expect(g.allowed).toBe(true)
    expect(g.reason).toBe("never-synced")
    expect(g.remainingMs).toBe(0)
  })

  it("still blocks for the full window after a recent SUCCESS", () => {
    // The legitimate half of the gate, and it must survive the fix: a sync that worked 27
    // minutes ago should not be repeated just because the owner reloaded the page.
    const g = decideIbkrSyncGate(
      { lastSuccessAt: ago(27 * MIN), lastAttemptAt: ago(27 * MIN), lastOutcome: "success" }, NOW)
    expect(g.allowed).toBe(false)
    expect(g.reason).toBe("fresh")
    expect(Math.round(g.remainingMs / MIN)).toBe(5 * 60 + 33)   // 5h33m
  })

  it("allows again once the six-hour freshness window has passed", () => {
    const g = decideIbkrSyncGate(
      { lastSuccessAt: ago(6 * HOUR + MIN), lastAttemptAt: ago(6 * HOUR + MIN), lastOutcome: "success" }, NOW)
    expect(g.allowed).toBe(true)
    expect(g.remainingMs).toBe(0)
  })

  it("backs off only briefly after a FAILURE, not for six hours", () => {
    const g = decideIbkrSyncGate(
      { lastSuccessAt: ago(20 * HOUR), lastAttemptAt: ago(5 * MIN), lastOutcome: "failure" }, NOW)
    expect(g.allowed).toBe(false)
    expect(g.reason).toBe("backoff")
    expect(Math.round(g.remainingMs / MIN)).toBe(25)
  })

  it("permits a retry once the backoff has elapsed", () => {
    const g = decideIbkrSyncGate(
      { lastSuccessAt: ago(20 * HOUR), lastAttemptAt: ago(31 * MIN), lastOutcome: "failure" }, NOW)
    expect(g.allowed).toBe(true)
    expect(g.reason).toBe("backoff")
  })

  it("still backs off when nothing has ever succeeded", () => {
    // Otherwise a permanently broken token would be retried on every single page mount —
    // which is how the account reached IBKR error 1018 in the first place.
    const g = decideIbkrSyncGate(
      { lastSuccessAt: null, lastAttemptAt: ago(2 * MIN), lastOutcome: "failure" }, NOW)
    expect(g.allowed).toBe(false)
    expect(g.reason).toBe("backoff")
  })

  it("ignores a failure that predates the last success", () => {
    // Stale bad news must not shorten a legitimate freshness window.
    const g = decideIbkrSyncGate(
      { lastSuccessAt: ago(HOUR), lastAttemptAt: ago(3 * HOUR), lastOutcome: "failure" }, NOW)
    expect(g.reason).toBe("fresh")
    expect(g.allowed).toBe(false)
    expect(Math.round(g.remainingMs / MIN)).toBe(5 * 60)
  })

  it("THE REGRESSION: a trade-day activity import must not lock out the positions sync", () => {
    // 2026-09-02. The cron fetched positions (failed, IBKR 1001) and activity (succeeded —
    // the owner had traded, so trades > 0). A shared `||` recorded the six-hour window on the
    // activity import's success, and the positions sync that had just failed was locked out
    // until the evening. The day the book changes is the day the ledger must not go stale.
    //
    // With the cron no longer writing a success row on a positions failure, the history reads
    // as a plain recent failure and the retry is minutes away, not hours.
    const g = decideIbkrSyncGate(
      { lastSuccessAt: ago(20 * HOUR), lastAttemptAt: ago(10 * MIN), lastOutcome: "failure" }, NOW)
    expect(g.allowed).toBe(false)
    expect(g.remainingMs).toBeLessThan(30 * MIN)
    expect(g.remainingMs).toBeLessThan(6 * HOUR)
  })
})
