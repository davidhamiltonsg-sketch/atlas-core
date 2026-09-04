import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { cacheFlexPreview, takeFlexPreview } from "@/lib/ibkr-flex-preview-cache"

describe("Flex preview cache", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("hands back exactly what was cached", () => {
    cacheFlexPreview("positions", "user1", "atlas-core", [{ ticker: "VWRA" }])
    expect(takeFlexPreview("positions", "user1", "atlas-core")).toEqual([{ ticker: "VWRA" }])
  })

  it("is single-use: a second take on the same request is a miss", () => {
    // A repeated confirm click or a second tab must fall through to a fresh fetch, not
    // silently replay a stale report.
    cacheFlexPreview("positions", "user1", "atlas-core", [{ ticker: "VWRA" }])
    expect(takeFlexPreview("positions", "user1", "atlas-core")).not.toBeNull()
    expect(takeFlexPreview("positions", "user1", "atlas-core")).toBeNull()
  })

  it("expires after its TTL", () => {
    cacheFlexPreview("positions", "user1", "atlas-core", [{ ticker: "VWRA" }])
    vi.advanceTimersByTime(4 * 60 * 1000)
    expect(takeFlexPreview("positions", "user1", "atlas-core")).toBeNull()
  })

  it("misses cleanly when nothing was ever cached", () => {
    expect(takeFlexPreview("positions", "user-never-previewed", "atlas-core")).toBeNull()
  })

  it("keeps positions and activity previews separate for the same owner", () => {
    // The two caches are consumed by two different confirms (positions PUT, activity PUT)
    // in the same Closing Refresh — one must not shadow or consume the other.
    cacheFlexPreview("positions", "user1", "atlas-core", { kind: "positions" })
    cacheFlexPreview("activity", "user1", "atlas-core", { kind: "activity" })
    expect(takeFlexPreview("positions", "user1", "atlas-core")).toEqual({ kind: "positions" })
    expect(takeFlexPreview("activity", "user1", "atlas-core")).toEqual({ kind: "activity" })
  })

  it("keeps two owners' previews from colliding", () => {
    cacheFlexPreview("positions", "user1", "atlas-core", { owner: "user1" })
    cacheFlexPreview("positions", "user2", "atlas-core", { owner: "user2" })
    expect(takeFlexPreview("positions", "user1", "atlas-core")).toEqual({ owner: "user1" })
    expect(takeFlexPreview("positions", "user2", "atlas-core")).toEqual({ owner: "user2" })
  })

  it("keeps Atlas and SBR previews separate for the same owner", () => {
    // Portfolio switching is owner-aware (see activePortfolioContext) — the same signed-in
    // owner can preview one book and confirm the other in quick succession. Reusing Atlas's
    // cached Flex report for an SBR commit would write the wrong account's positions.
    cacheFlexPreview("positions", "user1", "atlas-core", { book: "atlas" })
    cacheFlexPreview("positions", "user1", "silicon-brick-road", { book: "sbr" })
    expect(takeFlexPreview("positions", "user1", "atlas-core")).toEqual({ book: "atlas" })
    expect(takeFlexPreview("positions", "user1", "silicon-brick-road")).toEqual({ book: "sbr" })
  })
})
