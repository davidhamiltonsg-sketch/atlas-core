import { describe, it, expect } from "vitest"
import { CORE_TICKERS, GOVERNANCE_UNIVERSE, isInScope } from "@/lib/approved-alternatives"
import { CORE_DEFAULTS } from "@/lib/core-holdings"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import { sleeveMandateTicker } from "@/lib/atlas-sleeves"
import { instrumentIdentity } from "@/lib/instrument-identity"

/**
 * Every broker line this account actually holds, with the identifiers IBKR sends. The
 * provisioning contract is checked against THESE rather than against a round-trip of the
 * ticker list, because a naive round-trip passes for SMHLN: instrumentIdentity leaves an
 * unrecognised symbol unchanged, so `identity("SMHLN").ticker === "SMHLN"` and the phantom
 * looks producible. Only asking "what can the broker actually resolve to?" catches it.
 */
const BROKER_LINES = [
  { symbol: "VWRA", exchange: "LSEETF" },
  { symbol: "VWO", exchange: "ARCA" },
  { symbol: "SMH", exchange: "NASDAQ" },
  { symbol: "SMH", exchange: "LSEETF", isin: "IE00BMC38736" },
  { symbol: "SMGB", exchange: "LSE", isin: "IE00BMC38736" },
  { symbol: "VFEA", isin: "IE00BK5BR733" },
  { symbol: "VFEM", isin: "IE00B3VVMM84" },
  { symbol: "MMLP", exchange: "LSEETF", isin: "IE00BKPTXQ89" },
  { symbol: "MMLP", exchange: "NASDAQ" },
  { symbol: "IBIT", cusip: "46438F101" },
  { symbol: "BTC", exchange: "ARCA" },
  { symbol: "GBTC", exchange: "ARCA" },
  { symbol: "FWRA", isin: "IE000716YHJ7" },
  { symbol: "DBMF", isin: "LU2951555585" },
  { symbol: "DBMG" },
  { symbol: "DBMFE", isin: "LU2951555403" },
  { symbol: "V", exchange: "NYSE" },
]

const PRODUCIBLE = new Set(BROKER_LINES.map((l) => instrumentIdentity(l).ticker))

describe("provisioning creates only rows a sync could write into", () => {
  it("provisions no ticker carrying a live target that the broker can never resolve to", () => {
    // Today's failure was exactly `["SMHLN"]`: a row created with a live 8% target that no sync
    // path could ever match, so the sleeve's real 8.6% sat elsewhere at target 0 and the phantom
    // held the target at 0% actual.
    //
    // The target is what makes it harmful. A provisioned row nothing writes into is inert while
    // its target is zero — it holds no share of the book, and the display filter drops it. The
    // same row with a live target silently removes that share from every drift calculation.
    const targeted = [...CORE_TICKERS].filter((t) => (CORE_DEFAULTS[t]?.targetPct ?? 0) > 0)
    expect(targeted.filter((t) => !PRODUCIBLE.has(t))).toEqual([])
  })

  it("resolves every provisioned ticker from some broker line, or names why not", () => {
    // DBMG is the one exception and is inert: it is the LSE line of a fund v1.2 does not
    // govern, provisioned at target 0 only so units retired under an earlier constitution stay
    // visible. Whenever the Flex query returns an ISIN it resolves to DBMF instead — the same
    // ISIN-beats-ticker rule that keeps the two DBMF listings one instrument. If this list ever
    // grows a ticker with a target, the assertion above is the one that fails.
    expect([...CORE_TICKERS].filter((t) => !PRODUCIBLE.has(t))).toEqual([])
  })

  it("provisions the mandated instrument line for every governed sleeve", () => {
    for (const f of ATLAS_SPEC.funds) {
      expect([...CORE_TICKERS], f.ticker).toContain(sleeveMandateTicker(f.ticker))
    }
  })

  it("provisions no row named after the semiconductor SLEEVE", () => {
    expect([...CORE_TICKERS]).not.toContain("SMHLN")
    expect(CORE_DEFAULTS["SMHLN"]).toBeUndefined()
  })

  it("keeps every §5.6 stand-in provisioned, so a held position is never orphaned", () => {
    // The stand-ins are real funded positions. Dropping them from provisioning would let the
    // demotion pass zero their rule numbers on rows holding 12% and 8.6% of the book.
    for (const standIn of ["SMH.US", "VWO", "BTC"]) {
      expect([...CORE_TICKERS], standIn).toContain(standIn)
    }
  })
})

describe("sleeve keys stay governed even though they are never provisioned", () => {
  it("keeps SMHLN in the governance universe", () => {
    // Provisioning and scope answer different questions. isUsSited and the look-through paths
    // resolve through SLEEVE names, so removing SMHLN from CORE_TICKERS must not also remove it
    // from scope — that would report the semiconductor sleeve as "not in plan".
    expect(GOVERNANCE_UNIVERSE.has("SMHLN")).toBe(true)
    expect(isInScope("SMHLN")).toBe(true)
  })

  it("keeps every governed sleeve key in scope", () => {
    for (const f of ATLAS_SPEC.funds) expect(isInScope(f.ticker), f.ticker).toBe(true)
  })

  it("keeps the stand-ins and retired lines in scope, not flagged as out of plan", () => {
    for (const t of ["SMH.US", "VWO", "BTC", "GBTC", "VFEM", "SMGB"]) {
      expect(isInScope(t), t).toBe(true)
    }
  })

  it("still reports a genuinely unrelated instrument as out of scope", () => {
    expect(isInScope("AAPL")).toBe(false)
    expect(isInScope("QQQM")).toBe(false)
    // SEMI is the iShares global semiconductor ETF — a DIFFERENT fund that merely sounds like
    // the governed one. Sweeping it in would count it toward the combined tech ceiling.
    expect(isInScope("SEMI")).toBe(false)
  })
})

describe("seeded rows carry the sleeve's rule numbers and its own presentation", () => {
  it("seeds the semiconductor sleeve on the SMH row, in the sleeve's own colour", () => {
    // PRESENTATION has no SMHLN entry, so the phantom seeded named "SMHLN" in default slate
    // grey while every other surface drew the sleeve in fuchsia.
    const d = CORE_DEFAULTS["SMH"]
    expect(d).toBeDefined()
    expect(d.targetPct).toBe(8)
    expect(d.color).toBe("#d68bff") // v3 "Constitution Ink": the constitution document's own semiconductor sleeve colour (was #c026d3)
    expect(d.name).toBe("VanEck Semiconductor UCITS ETF")
  })

  it("seeds a default for every governed sleeve, keyed on its instrument", () => {
    expect(Object.keys(CORE_DEFAULTS).sort())
      .toEqual(ATLAS_SPEC.funds.map((f) => sleeveMandateTicker(f.ticker)).sort())
  })

  it("takes every rule number from the spec rather than restating it", () => {
    for (const f of ATLAS_SPEC.funds) {
      expect(CORE_DEFAULTS[sleeveMandateTicker(f.ticker)].targetPct, f.ticker).toBe(f.target)
    }
  })

  it("never seeds a row with no name or the fallback colour", () => {
    for (const [ticker, d] of Object.entries(CORE_DEFAULTS)) {
      expect(d.name, ticker).not.toBe(ticker)
      expect(d.color, ticker).not.toBe("#64748b")
    }
  })
})

describe("the live database heals itself — no migration script", () => {
  it("leaves the phantom row outside CORE_TICKERS, which is what the demotion pass keys on", () => {
    // This is the entire cleanup story for production. ensureCoreHoldings demotes any ACTIVE
    // row not in CORE_TICKERS; a row with no units and no value is zeroed to LEGACY, and the
    // display filter then drops it. The phantom SMHLN row has never held units — nothing could
    // ever write into it — so it takes the dead branch on the next page render.
    expect([...CORE_TICKERS]).not.toContain("SMHLN")
  })

  it("does NOT demote the funded stand-ins along with it", () => {
    // The same pass would zero these if they left the list, and a valued row losing its rule
    // numbers is how a real 12% position stops being a contribution destination.
    for (const t of ["SMH.US", "VWO", "BTC"]) expect([...CORE_TICKERS], t).toContain(t)
  })
})
