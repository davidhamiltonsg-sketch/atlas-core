import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { ibkrCredentialsFor, screenshotMode } from "@/lib/ibkr-config"

describe("ibkrCredentialsFor", () => {
  const keys = ["IBKR_SBR_FLEX_TOKEN", "IBKR_SBR_FLEX_QUERY_ID", "IBKR_SBR_FLEX_QUERY_ID_ACTIVITY", "IBKR_FLEX_TOKEN", "IBKR_FLEX_QUERY_ID", "IBKR_FLEX_QUERY_ID_ACTIVITY"] as const
  const saved: Record<string, string | undefined> = {}
  beforeEach(() => { for (const k of keys) { saved[k] = process.env[k]; process.env[k] = `test-${k}` } })
  afterEach(() => { for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } })

  it("returns no credentials for SBR even when its env vars are set — manual snapshot only, per the owner's direction", () => {
    expect(ibkrCredentialsFor("silicon-brick-road")).toEqual({})
  })

  it("keeps Flex off unless enabled for Atlas", () => {
    expect(ibkrCredentialsFor("atlas-core")).toEqual(screenshotMode ? {} : {
      token: "test-IBKR_FLEX_TOKEN",
      positionsQuery: "test-IBKR_FLEX_QUERY_ID",
      activityQuery: "test-IBKR_FLEX_QUERY_ID_ACTIVITY",
    })
  })
})
