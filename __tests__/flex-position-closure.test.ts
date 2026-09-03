import { describe, it, expect } from "vitest"
import { assignPositionsToHoldings, positionsClosedByReport, type AssignableHolding } from "@/lib/holdings-sync"
import { instrumentIdentity } from "@/lib/instrument-identity"
import type { FlexPosition } from "@/lib/ibkr-flex"

/** A Flex OpenPosition row, with only the fields identity resolution and closure care about. */
const pos = (p: Partial<FlexPosition> & { symbol: string; units: number }): FlexPosition => ({
  markPrice: 1, positionValue: p.units, currency: "USD", costBasis: null, unrealizedPnl: null,
  isin: "", cusip: "", exchange: "", conid: "", ...p,
})

const row = (id: string, ticker: string, units: number): AssignableHolding =>
  ({ id, ticker, snapshots: [{ units }] })

/** The Irish UCITS semiconductor line as IBKR reports it. */
const SMH_UCITS = pos({ symbol: "SMH", units: 102, exchange: "LSEETF", isin: "IE00BMC38736" })
/** The NASDAQ VanEck line — same visible ticker, different instrument. */
const SMH_NASDAQ = pos({ symbol: "SMH", units: 19, exchange: "NASDAQ" })

describe("a position that left the account is closed", () => {
  it("closes the run-off line the report no longer carries", () => {
    // THE DEFECT THIS FILE EXISTS FOR. The §5.6 semiconductor migration completed at the
    // broker: 102 units of the Irish UCITS line, and no NASDAQ line at all. The app went on
    // showing SMH.US at 19 units indefinitely, because the interactive sync only ever wrote
    // the positions the report CONTAINED — so a sold holding kept its last snapshot as the
    // latest one and no amount of refreshing could clear it.
    //
    // A Flex positions report is the COMPLETE set of open positions. Absence is the sale.
    const holdings = [row("h1", "SMH.US", 19), row("h2", "SMH", 0), row("h3", "VWRA", 454)]
    const report = [SMH_UCITS, pos({ symbol: "VWRA", units: 454, exchange: "LSEETF" })]

    expect(positionsClosedByReport(holdings, report).map((r) => r.ticker)).toEqual(["SMH.US"])

    const { assignment } = assignPositionsToHoldings(holdings, report)
    expect(assignment.get("h2")?.p.units).toBe(102) // the UCITS line lands on the SMH row
    expect(assignment.has("h1")).toBe(false)
  })

  it("reports the units being closed, for the confirmation prompt", () => {
    const closed = positionsClosedByReport([row("h1", "SMH.US", 19)], [SMH_UCITS])
    expect(closed).toEqual([{ id: "h1", ticker: "SMH.US", units: 19 }])
  })

  it("leaves a row that already holds nothing alone", () => {
    // An empty row absent from the report is not news — rewriting it every sync would churn
    // snapshots and mint a governance-log entry for a position that closed months ago.
    expect(positionsClosedByReport([row("h1", "GBTC", 0)], [SMH_UCITS])).toEqual([])
  })

  it("closes nothing when the report accounts for every funded row", () => {
    const holdings = [row("h1", "VWRA", 454), row("h2", "VWO", 245)]
    const report = [pos({ symbol: "VWRA", units: 454, exchange: "LSEETF" }), pos({ symbol: "VWO", units: 245 })]
    expect(positionsClosedByReport(holdings, report)).toEqual([])
  })
})

describe("one broker line claims exactly one row", () => {
  it("does not let the ambiguous SMH pair double-count", () => {
    // SMH resolves to identity "SMH.US" with display "SMH", and BOTH are provisioned tickers.
    // A map registering both keys matched two rows off one line: with the (userId, ticker)
    // unique constraint live that is an uncaught UNIQUE violation; without it, both rows take
    // the full position value and NAV double-counts.
    expect(instrumentIdentity({ symbol: "SMH", exchange: "NASDAQ" }).ticker).toBe("SMH.US")
    expect(instrumentIdentity({ symbol: "SMH", exchange: "NASDAQ" }).displayTicker).toBe("SMH")

    const holdings = [row("h1", "SMH.US", 19), row("h2", "SMH", 0)]
    const { assignment } = assignPositionsToHoldings(holdings, [SMH_NASDAQ])
    expect(assignment.size).toBe(1)
    expect(assignment.has("h1")).toBe(true)
  })

  it("prefers the FUNDED row over an exact identity match", () => {
    // Claiming the empty SMH.US row would leave the funded SMH row unmatched — and an
    // unmatched funded row is read as sold, which would overwrite a real position and its
    // authoritative cost basis with an authoritative zero. Never trade a real position's
    // history for a naming preference.
    const holdings = [row("h1", "SMH.US", 0), row("h2", "SMH", 102)]
    const { assignment } = assignPositionsToHoldings(holdings, [SMH_NASDAQ])
    expect(assignment.has("h2")).toBe(true)
    expect(positionsClosedByReport(holdings, [SMH_NASDAQ])).toEqual([])
  })
})

describe("a broker line with nowhere to land", () => {
  it("is reported as unclaimed so the caller can provision a row", () => {
    // A position the account really holds must land somewhere, or it is invisible to NAV and
    // to every governance cap — and an unprovisioned instrument is exactly the "not in plan"
    // case the scope rules exist to surface, not to hide.
    const { unclaimed } = assignPositionsToHoldings([row("h1", "VWRA", 454)], [pos({ symbol: "IBIT", units: 67 })])
    expect(unclaimed.map((x) => x.identity.ticker)).toEqual(["IBIT"])
  })

  it("does not treat an already-claimed row as unclaimed", () => {
    // Two broker lines resolving onto the same row is a duplicate-row situation. Minting
    // another row for the second line would deepen the duplicate rather than fix it.
    const { assignment, unclaimed } = assignPositionsToHoldings([row("h1", "SMH", 102)], [SMH_UCITS, SMH_UCITS])
    expect(assignment.size).toBe(1)
    expect(unclaimed).toEqual([])
  })
})

describe("the live book, 2026-09-03", () => {
  // Verified against IBKR directly: VWRA 454, VWO 245, SMH @LSEETF 102, BTC 154, IBIT 67.
  // No NASDAQ SMH line — the §5.6 semiconductor divergence is resolved in fact.
  const REPORT = [
    pos({ symbol: "VWRA", units: 454, exchange: "LSEETF" }),
    pos({ symbol: "VWO", units: 245 }),
    SMH_UCITS,
    pos({ symbol: "BTC", units: 154 }),
    pos({ symbol: "IBIT", units: 67 }),
  ]

  it("closes SMH.US and nothing else", () => {
    const holdings = [
      row("h1", "VWRA", 454), row("h2", "VWO", 245), row("h3", "SMH", 0),
      row("h4", "BTC", 154), row("h5", "IBIT", 67), row("h6", "SMH.US", 19),
      row("h7", "MMLP", 0), row("h8", "VFEM", 0), row("h9", "V", 0),
    ]
    expect(positionsClosedByReport(holdings, REPORT).map((r) => r.ticker)).toEqual(["SMH.US"])
  })

  it("puts the 102 units on the mandated line, not the stand-in", () => {
    const holdings = [row("h3", "SMH", 0), row("h6", "SMH.US", 19)]
    const { assignment } = assignPositionsToHoldings(holdings, REPORT)
    expect(assignment.get("h3")?.p.units).toBe(102)
    expect(assignment.get("h3")?.identity.ticker).toBe("SMH")
  })
})
