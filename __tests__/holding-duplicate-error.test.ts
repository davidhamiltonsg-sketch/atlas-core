import { describe, it, expect } from "vitest"
import { isDuplicateHoldingError } from "@/lib/holdings-sync"

// The production failure this guards (digest 655063161) did NOT arrive as a Prisma P2002.
// The libSQL adapter surfaced it as a DriverAdapterError carrying the raw SQLite text, with
// the detail nested under `cause`. A predicate that only checked P2002 would have let the
// 500 through, so both shapes are pinned here.
describe("isDuplicateHoldingError", () => {
  it("matches the DriverAdapterError shape seen in production", () => {
    const err = Object.assign(
      new Error("SQLITE_CONSTRAINT: SQLite error: UNIQUE constraint failed: Holding.userId, Holding.ticker"),
      {
        name: "DriverAdapterError",
        clientVersion: "7.8.0",
        cause: {
          kind: "sqlite",
          extendedCode: 1,
          message: "SQLITE_CONSTRAINT: SQLite error: UNIQUE constraint failed: Holding.userId, Holding.ticker",
        },
      },
    )
    expect(isDuplicateHoldingError(err)).toBe(true)
  })

  it("matches when the detail is only on the cause, not the top-level message", () => {
    const err = Object.assign(new Error("Invalid `prisma.holding.create()` invocation"), {
      cause: { message: "UNIQUE constraint failed: Holding.userId, Holding.ticker" },
    })
    expect(isDuplicateHoldingError(err)).toBe(true)
  })

  it("matches a normalised Prisma P2002", () => {
    const err = Object.assign(new Error("Unique constraint failed on the fields: (`userId`,`ticker`)"), {
      code: "P2002",
    })
    expect(isDuplicateHoldingError(err)).toBe(true)
  })

  // The catch must stay narrow. Swallowing anything else would turn a real write failure
  // into a silently missing holding row, which is worse than the 500 it replaced.
  it("does not match a unique violation on a different table", () => {
    const err = new Error("UNIQUE constraint failed: Snapshot.holdingId, Snapshot.date")
    expect(isDuplicateHoldingError(err)).toBe(false)
  })

  it("does not match an unrelated database error", () => {
    const err = new Error("SQLITE_BUSY: database is locked")
    expect(isDuplicateHoldingError(err)).toBe(false)
  })

  it("does not match non-error values", () => {
    expect(isDuplicateHoldingError(null)).toBe(false)
    expect(isDuplicateHoldingError(undefined)).toBe(false)
    expect(isDuplicateHoldingError("UNIQUE constraint failed: Holding.userId")).toBe(false)
  })
})
