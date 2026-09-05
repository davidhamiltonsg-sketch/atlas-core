import { describe, it, expect } from "vitest"
import { formatSweepLogDetails, parseSweepLogDetails } from "@/lib/mission-control-sweeps"

describe("mission-control-sweeps round trip", () => {
  it("parses back exactly what was formatted — no flags", () => {
    const details = formatSweepLogDetails({ total: 8, unit: "agents", flagged: [] })
    const parsed = parseSweepLogDetails(details)
    expect(parsed).not.toBeNull()
    expect(parsed?.total).toBe(8)
    expect(parsed?.flagged).toEqual([])
    expect(parsed?.summary).toContain("all clear")
  })

  it("survives a flagged message containing an em dash — the exact delimiter risk this format avoids", () => {
    const flagged = [{ name: "Rebalance Engine", msg: "Ladder: rung 2 (high) — sell VWRA now" }]
    const details = formatSweepLogDetails({ total: 8, unit: "agents", flagged })
    const parsed = parseSweepLogDetails(details)
    expect(parsed?.flagged).toEqual(flagged)
  })

  it("survives multiple flags with colons, semicolons and dashes in their own messages", () => {
    const flagged = [
      { name: "Governance Sentinel", msg: "2 breach (A, B) — review needed" },
      { name: "Drift Monitor", msg: "SMH +2.1pp; VFEA -1.5pp — rebalance queued" },
    ]
    const details = formatSweepLogDetails({ total: 6, unit: "helpers", flagged })
    const parsed = parseSweepLogDetails(details)
    expect(parsed?.total).toBe(6)
    expect(parsed?.flagged).toEqual(flagged)
  })

  it("returns null for a row that isn't a sweep entry", () => {
    expect(parseSweepLogDetails("[this-month:2026-09] Bought 3 shares of IBIT")).toBeNull()
    expect(parseSweepLogDetails("Some unrelated governance log line")).toBeNull()
  })

  it("returns null for a malformed sweep marker rather than throwing", () => {
    expect(parseSweepLogDetails("[sweep] not valid json")).toBeNull()
    expect(parseSweepLogDetails("[sweep] {\"total\": \"eight\", \"flagged\": []}")).toBeNull()
    expect(parseSweepLogDetails("[sweep] {\"total\": 3}")).toBeNull() // flagged missing/not array
  })
})
