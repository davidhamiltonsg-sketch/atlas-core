/**
 * Unit tests for lib/render-budget.ts
 * The dashboard render budget: a live-price step that exceeds its deadline
 * degrades to a stale-marked fallback instead of holding the page.
 */
import { describe, it, expect, vi } from "vitest"
import { withDeadline, DASHBOARD_RENDER_BUDGET_MS } from "@/lib/render-budget"

describe("withDeadline", () => {
  it("returns the promise value when it resolves inside the budget", async () => {
    const value = await withDeadline(Promise.resolve("live"), 1000, "stale")
    expect(value).toBe("live")
  })

  it("returns the fallback when the promise exceeds the budget", async () => {
    const slow = new Promise<string>((resolve) => setTimeout(() => resolve("late"), 200))
    const value = await withDeadline(slow, 10, "stale")
    expect(value).toBe("stale")
  })

  it("returns the fallback when the promise rejects", async () => {
    const value = await withDeadline(Promise.reject(new Error("boom")), 1000, "stale")
    expect(value).toBe("stale")
  })

  it("does not resolve with a late value after the fallback was returned", async () => {
    const seen: string[] = []
    const slow = new Promise<string>((resolve) => setTimeout(() => { seen.push("late"); resolve("late") }, 50))
    const value = await withDeadline(slow, 5, "stale")
    expect(value).toBe("stale")
    await new Promise((r) => setTimeout(r, 80))
    expect(seen).toEqual(["late"]) // the late promise still settles, harmlessly
  })

  it("the dashboard budget is 20 seconds", () => {
    expect(DASHBOARD_RENDER_BUDGET_MS).toBe(20_000)
  })

  it("does not throw when the timer is the only thing left", async () => {
    vi.useFakeTimers()
    try {
      const p = withDeadline(new Promise<string>(() => {}), 1000, "stale")
      const assertion = p.then((v) => expect(v).toBe("stale"))
      await vi.advanceTimersByTimeAsync(1000)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })
})
