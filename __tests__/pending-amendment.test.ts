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
  RATIFICATION_OVERRIDE, amendmentState, amendmentAdditionsInForce,
} from "@/lib/pending-amendment"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import { instrumentIdentity, economicSleeveTicker } from "@/lib/instrument-identity"
import { isInScope, isUsSited } from "@/lib/approved-alternatives"
import { FUND_COMPANY_WEIGHTS, FUND_SECTOR_WEIGHTS, FUND_GEO_WEIGHTS } from "@/lib/fund-weights"

const on = (iso: string) => new Date(`${iso}T00:00:00Z`)
const gate = (iso: string, id: string) => amendmentState(on(iso)).gates.find((g) => g.id === id)!

describe("Article VI gates", () => {
  it("was not adoptable on the day the evidence was filed", () => {
    const s = amendmentState(on(V11_1_AMENDMENT.evidenceFiledOn))
    expect(s.adoptable).toBe(false)
    // Ratification is recorded, so the only gates outstanding are the two clocks. They are
    // reported as they actually stand — never back-dated to make the adoption look clean.
    expect(s.unmet).toEqual(["30-day cooling-off", "90-day redesign moratorium"])
  })

  it("names the LAST-clearing gate as the binding constraint, not the first-listed one", () => {
    // With both clocks running, the cooling-off is unmet first but the moratorium runs two
    // months longer. Reporting the cooling-off as the blocker would be technically true and
    // practically misleading — it would imply adoption is possible in September.
    const s = amendmentState(on(V11_1_AMENDMENT.evidenceFiledOn))
    expect(s.blockedBy).toBe("90-day redesign moratorium")
    expect(s.unmet).toContain("30-day cooling-off")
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

  it("does not let a documented trigger unlock the 90-day limb", () => {
    // Article VI grants the trigger escape only to the once-per-calendar-year redesign
    // limb. Reading it into the 90-day sentence would manufacture a route the constitution
    // does not give, which is precisely the failure this file exists to prevent.
    expect(V11_1_AMENDMENT.documentedTrigger).toBeNull()
    const src = amendmentState(on("2026-09-18"))
    expect(src.gates.find((g) => g.id === "moratorium")!.met).toBe(false)
  })

  it("reads as fully clear only once both clocks have actually run", () => {
    const s = amendmentState(on("2027-06-01"))
    expect(s.gates.find((g) => g.id === "ratification")!.met).toBe(true)
    expect(s.adoptable).toBe(true)
    // And by then the override flag falls away on its own — it marks "in force before the
    // rules allowed it", not a permanent mark against the amendment.
    expect(s.adoptedWithOverride).toBe(false)
  })

  it("reports band consistency as met, now the two clipped bands fit their hard floors", () => {
    const g = gate("2027-06-01", "drafting")
    expect(g.met).toBe(true)
    // The correction stays visible on the gate — a repair that leaves no trace is a
    // repair the next reader cannot audit.
    expect(g.detail).toContain("FWRA ±2.4")
    expect(g.detail).toContain("SMH ±2")
    expect(g.detail).toContain("no hard bound moved")
  })
})

describe("the amendment governs, by override", () => {
  it("is ratified, and says so alongside how", () => {
    expect(AMENDMENT_STATUS).toBe("ratified")
    expect(V11_1_AMENDMENT.ratifiedOn).toBe(RATIFICATION_OVERRIDE.ratifiedOn)
    expect(amendmentAdditionsInForce()).toBe(true)
    // The single most important assertion in this file: the app must never present an
    // override as compliance. If this ever flips to true without Article VI actually
    // having been satisfied, the governance record has become a fiction.
    expect(RATIFICATION_OVERRIDE.compliantRouteAvailable).toBe(false)
    expect(RATIFICATION_OVERRIDE.articleOverridden).toBe("VI")
    expect(amendmentState(on(RATIFICATION_OVERRIDE.ratifiedOn)).adoptedWithOverride).toBe(true)
  })

  it("moved every live target to its v11.1 value", () => {
    for (const d of V11_1_TARGET_DELTAS) {
      const liveTicker = d.ticker === "FWRA" ? "VWRA" : d.ticker
      expect(ATLAS_SPEC.funds.find((f) => f.ticker === liveTicker)?.target, d.sleeve).toBe(d.to)
    }
  })

  it("retires MMLP to a 0% target WITHOUT removing it from the governed set", () => {
    // Deleting the row would classify a residual holding as legacy, and that branch of
    // computeNextBestMove returns early with no destination — freezing contributions
    // entirely. Retired must never mean unroutable. See scripts/check-routing.ts.
    const mmlp = ATLAS_SPEC.funds.find((f) => f.ticker === "MMLP")
    expect(mmlp).toBeDefined()
    expect(mmlp!.target).toBe(0)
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

  it("keeps every soft band inside its own hard floor and cap", () => {
    for (const f of ATLAS_SPEC_V11_1.funds) {
      if (f.hardFloor !== null) expect(f.target - f.band, `${f.ticker} soft low`).toBeGreaterThanOrEqual(f.hardFloor)
      if (f.hardCap !== null) expect(f.target + f.band, `${f.ticker} soft high`).toBeLessThanOrEqual(f.hardCap)
      // Any row that ever escapes again must say so rather than passing quietly.
      const escapes =
        (f.hardFloor !== null && f.target - f.band < f.hardFloor) ||
        (f.hardCap !== null && f.target + f.band > f.hardCap)
      if (escapes) expect(f.draftingDefect, `${f.ticker} band escapes its hard bound unrecorded`).toBeTruthy()
    }
    expect(ATLAS_SPEC_V11_1.funds.filter((f) => f.draftingDefect)).toHaveLength(0)
  })

  it("clipped the bands without moving a single hard bound", () => {
    // The repair had two candidate directions. Lowering FWRA's floor to 52.4 would have
    // loosened the core's protection; clipping the band tightens it. Pin the direction.
    expect(ATLAS_SPEC_V11_1.funds.map((f) => [f.ticker, f.hardFloor, f.hardCap])).toEqual([
      ["FWRA", 55, 70], ["SMH", 8, 18], ["VFEM", 6, 18], ["BTC", 2, 8], ["V", null, 6], ["DBMF", 5, 15],
    ])
    expect(ATLAS_SPEC_V11_1.funds.filter((f) => f.resolvedDefect).map((f) => f.ticker)).toEqual(["FWRA", "SMH"])
    expect(V11_1_AMENDMENT.corrections).toHaveLength(1)
  })

  it("still lands on 100 and on the combined ceiling after the correction", () => {
    // Bands moved; targets did not. If a clip ever silently shifted a target this fails.
    expect(Math.round(ATLAS_SPEC_V11_1.funds.reduce((s, f) => s + f.target, 0) * 10) / 10).toBe(100)
  })
})

describe("instruments admitted on ratification", () => {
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

  it("brings both into the governed universe", () => {
    expect(isInScope("FWRA")).toBe(true)
    expect(isInScope("DBMF")).toBe(true)
  })

  it("folds FWRA into the VWRA core sleeve, keyed on the HELD line", () => {
    // Art. III: one sleeve, two instruments. Keying on VWRA rather than FWRA is deliberate —
    // the live holding is VWRA, and re-keying would have orphaned it. New money reaches FWRA
    // through the accumulation pair instead.
    expect(economicSleeveTicker("FWRA")).toBe("VWRA")
    expect(economicSleeveTicker("SMGB")).toBe("SMH")
    expect(ATLAS_SPEC.funds.some((f) => f.ticker === "VWRA")).toBe(true)
    expect(ATLAS_SPEC.funds.some((f) => f.ticker === "FWRA")).toBe(false)
  })

  it("never aliases SEMI into the SMH sleeve — it is a different fund", () => {
    // Confirmed against the broker's instrument master: LSE "SEMI" is the iShares MSCI
    // Global Semiconductors UCITS ETF, and an ISIN lookup on VanEck's IE00BMC38736 returns
    // SMH / SMGB / SMHV / SMHUN, never SEMI. The alias that used to sit here would have
    // folded an unrelated iShares position into the governed sleeve and counted it toward
    // the Article VII combined tech ceiling.
    expect(economicSleeveTicker("SEMI")).toBe("SEMI")
    expect(isInScope("SEMI")).toBe(false)
  })

  it("folds the LSE trend line DBMG into DBMF — same ISIN, different venue", () => {
    expect(economicSleeveTicker("DBMG")).toBe("DBMF")
  })

  it("keeps DBMF and DBMFE distinct", () => {
    // Different ISINs, venues and currencies — different share classes of one fund. Aliasing
    // them would let a legacy Atlas DBMFE row silently satisfy the proposed trend sleeve.
    expect(economicSleeveTicker("DBMF")).toBe("DBMF")
    expect(economicSleeveTicker("DBMFE")).toBe("DBMFE")
    expect(instrumentIdentity({ symbol: "DBMFE", isin: "LU2951555403" }).ticker).toBe("DBMFE")
  })
})
