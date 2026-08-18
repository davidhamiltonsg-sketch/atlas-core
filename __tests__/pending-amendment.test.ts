/**
 * Constitution v11.1 — filed, not in force.
 *
 * These tests pin the boundary the draft states about itself: "No figure in this document
 * changes any threshold, band, floor or cap in the application until ratified under
 * Article VI." The failure mode they exist to prevent is the quiet one — a proposal
 * leaking into governed scope because recognising an instrument and governing it were
 * treated as the same act.
 */
import { describe, it, expect } from "vitest"
import {
  ATLAS_SPEC_V11_1, V11_1_AMENDMENT, V11_1_TARGET_DELTAS, AMENDMENT_STATUS,
  amendmentState, amendmentAdditionsInForce,
} from "@/lib/pending-amendment"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import { instrumentIdentity, economicSleeveTicker } from "@/lib/instrument-identity"
import { isInScope, isUsSited } from "@/lib/approved-alternatives"
import { FUND_COMPANY_WEIGHTS, FUND_SECTOR_WEIGHTS, FUND_GEO_WEIGHTS } from "@/lib/fund-weights"

const on = (iso: string) => new Date(`${iso}T00:00:00Z`)
const gate = (iso: string, id: string) => amendmentState(on(iso)).gates.find((g) => g.id === id)!

describe("Article VI gates", () => {
  it("is not adoptable on the day the evidence was filed", () => {
    const s = amendmentState(on(V11_1_AMENDMENT.evidenceFiledOn))
    expect(s.adoptable).toBe(false)
    expect(s.gates.filter((g) => g.met)).toHaveLength(0)
  })

  it("names the LAST-clearing gate as the binding constraint, not the first-listed one", () => {
    // With both clocks running, the cooling-off is unmet first but the moratorium runs two
    // months longer. Reporting the cooling-off as the blocker would be technically true and
    // practically misleading — it would imply adoption is possible in September.
    const s = amendmentState(on(V11_1_AMENDMENT.evidenceFiledOn))
    expect(s.blockedBy).toBe("90-day redesign moratorium")
    expect(s.unmet).toContain("30-day cooling-off")
    expect(s.unmet).toContain("Owner ratification")
  })

  it("clears the cooling-off exactly 30 days after the written evidence, not before", () => {
    expect(gate("2026-09-16", "cooling-off").met).toBe(false)
    expect(gate("2026-09-17", "cooling-off").met).toBe(true)
  })

  it("keeps the 90-day moratorium binding after the cooling-off has run", () => {
    const s = amendmentState(on("2026-09-18"))
    expect(gate("2026-09-18", "cooling-off").met).toBe(true)
    expect(s.gates.find((g) => g.id === "moratorium")!.met).toBe(false)
    // Which limb binds is the practically important fact — it moves adoption by two months.
    expect(s.blockedBy).toBe("90-day redesign moratorium")
  })

  it("clears the moratorium 90 days after v11.0 changed every target", () => {
    expect(gate("2026-11-14", "moratorium").met).toBe(false)
    expect(gate("2026-11-15", "moratorium").met).toBe(true)
  })

  it("still refuses adoption once both clocks have run, because ratification is the owner's", () => {
    const s = amendmentState(on("2027-06-01"))
    expect(s.gates.find((g) => g.id === "ratification")!.met).toBe(false)
    expect(s.adoptable).toBe(false)
  })

  it("reports an unmet gate for the two soft bands written below their own hard floors", () => {
    const g = gate("2027-06-01", "drafting")
    expect(g.met).toBe(false)
    expect(g.detail).toContain("FWRA")
    expect(g.detail).toContain("SMH")
  })
})

describe("the proposal does not govern", () => {
  it("is still a draft", () => {
    expect(AMENDMENT_STATUS).toBe("draft")
    expect(V11_1_AMENDMENT.ratifiedOn).toBeNull()
    expect(amendmentAdditionsInForce()).toBe(false)
  })

  it("leaves every live target at its v11.0 value", () => {
    for (const d of V11_1_TARGET_DELTAS) {
      if (d.fromTicker === null) continue
      expect(ATLAS_SPEC.funds.find((f) => f.ticker === d.fromTicker)?.target).toBe(d.from)
    }
    // MMLP is retired BY the proposal and must therefore still be governed today.
    expect(ATLAS_SPEC.funds.some((f) => f.ticker === "MMLP")).toBe(true)
    expect(isInScope("MMLP")).toBe(true)
  })

  it("is an arithmetically whole portfolio that lands on the combined ceiling", () => {
    const total = ATLAS_SPEC_V11_1.funds.reduce((s, f) => s + f.target, 0)
    expect(Math.round(total * 10) / 10).toBe(100)
    const combined = ATLAS_SPEC_V11_1.funds
      .filter((f) => (ATLAS_SPEC_V11_1.combinedTech.tickers as readonly string[]).includes(f.ticker))
      .reduce((s, f) => s + f.target, 0)
    expect(combined).toBe(ATLAS_SPEC_V11_1.combinedTech.soft)
  })

  it("records a drafting defect wherever a soft band escapes its own hard bound", () => {
    for (const f of ATLAS_SPEC_V11_1.funds) {
      const escapes =
        (f.hardFloor !== null && f.target - f.band < f.hardFloor) ||
        (f.hardCap !== null && f.target + f.band > f.hardCap)
      if (escapes) expect(f.draftingDefect, `${f.ticker} band escapes its hard bound unrecorded`).toBeTruthy()
    }
    expect(ATLAS_SPEC_V11_1.funds.filter((f) => f.draftingDefect).map((f) => f.ticker)).toEqual(["FWRA", "SMH"])
  })
})

describe("identity is recognised now; governance waits", () => {
  it("resolves FWRA and DBMF from their ISINs", () => {
    expect(instrumentIdentity({ symbol: "FWRA", isin: "IE000716YHJ7", exchange: "LSE" }).ticker).toBe("FWRA")
    expect(instrumentIdentity({ symbol: "DBMF", isin: "LU2951555585", exchange: "LSE" }).ticker).toBe("DBMF")
  })

  it("never treats an Irish or Luxembourg line as US-sited", () => {
    // Domicile is a fact about the instrument. Waiting for ratification here would
    // overstate the Article VII estate base for an asset with no US surface at all.
    expect(isUsSited("FWRA")).toBe(false)
    expect(isUsSited("DBMF")).toBe(false)
  })

  it("classifies both for look-through, so neither blocks a concentration instruction", () => {
    for (const t of ["FWRA", "DBMF"]) {
      expect(t in FUND_COMPANY_WEIGHTS).toBe(true)
      expect(t in FUND_SECTOR_WEIGHTS).toBe(true)
      expect(t in FUND_GEO_WEIGHTS).toBe(true)
    }
    // FWRA tracks the same FTSE All-World index as VWRA, so its composition mirrors it.
    expect(FUND_SECTOR_WEIGHTS.FWRA).toEqual(FUND_SECTOR_WEIGHTS.VWRA)
    expect(FUND_GEO_WEIGHTS.FWRA).toEqual(FUND_GEO_WEIGHTS.VWRA)
  })

  it("keeps both OUT of the governed universe until ratification", () => {
    expect(isInScope("FWRA")).toBe(false)
    expect(isInScope("DBMF")).toBe(false)
  })

  it("does not fold FWRA into the VWRA core sleeve yet", () => {
    // Aggregating the two is a v11.1 RULE (Art. III), unlike SEMI→SMH which is the same
    // fund on another venue. Applying it early would route contributions on unratified numbers.
    expect(economicSleeveTicker("FWRA")).toBe("FWRA")
    expect(economicSleeveTicker("SEMI")).toBe("SMH")
  })

  it("keeps DBMF and DBMFE distinct", () => {
    // Different ISINs, venues and currencies — different share classes of one fund. Aliasing
    // them would let a legacy Atlas DBMFE row silently satisfy the proposed trend sleeve.
    expect(economicSleeveTicker("DBMF")).toBe("DBMF")
    expect(economicSleeveTicker("DBMFE")).toBe("DBMFE")
    expect(instrumentIdentity({ symbol: "DBMFE", isin: "LU2951555403" }).ticker).toBe("DBMFE")
  })
})
