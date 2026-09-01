import { describe, it, expect } from "vitest"
import {
  divergenceState,
  mandatedSleeveFor,
  isDivergentVehicle,
  mandatedInstrumentFor,
  HELD_TO_MANDATED_SLEEVE,
  DECISION_DEADLINE,
  DIVERGENCES,
} from "@/lib/ratified/divergence"
import { RATIFIED_SLEEVES } from "@/lib/ratified/atlas-v1-2"
import { isActuallyUsSited, UCITS_TICKERS } from "@/lib/approved-alternatives"
import type { SgtDate } from "@/lib/sgt-date"

/** SGT calendar date, 1-based month for readability at the call site. */
const on = (y: number, m: number, d: number): SgtDate => ({ y, m: m - 1, d })

describe("§5.6 deadline ladder", () => {
  it("reads its deadline from the ratified document, not from a literal here", () => {
    expect(DECISION_DEADLINE).toBe("2026-12-01")
  })

  it("is open the day before the deadline", () => {
    const s = divergenceState(on(2026, 11, 30))
    expect(s.phase).toBe("open")
    expect(s.daysUntilDeadline).toBe(1)
    expect(s.contributionsPaused).toBe(false)
    expect(s.contributionEligibleSleeves).toEqual(["VWRA", "IBIT"])
  })

  it("is due ON the deadline — the decision day is still available", () => {
    const s = divergenceState(on(2026, 12, 1))
    expect(s.phase).toBe("due")
    expect(s.daysUntilDeadline).toBe(0)
    // The whole point: contributions do NOT stop on the deadline itself.
    expect(s.contributionsPaused).toBe(false)
    expect(s.contributionEligibleSleeves).toEqual(["VWRA", "IBIT"])
  })

  it("turns Red the day after, and pauses ALL contributions", () => {
    const s = divergenceState(on(2026, 12, 2))
    expect(s.phase).toBe("red")
    expect(s.daysUntilDeadline).toBe(-1)
    expect(s.contributionsPaused).toBe(true)
    // Not "narrower" — nothing is eligible. The consequence of an overdue decision is that
    // contributions stop, not that they route somewhere else.
    expect(s.contributionEligibleSleeves).toEqual([])
  })

  it("stays Red rather than lapsing back", () => {
    expect(divergenceState(on(2027, 3, 15)).phase).toBe("red")
    expect(divergenceState(on(2027, 3, 15)).contributionsPaused).toBe(true)
  })

  it("counts days on the SGT calendar, so a UTC evening is not tomorrow", () => {
    // 2 Dec 07:59 UTC is still 1 Dec in Singapore. A state derived from a UTC instant would
    // flip to Red here and pause contributions eight hours early, on a day the constitution
    // says is still available. Injecting the SGT calendar date is what prevents that.
    const utcInstant = new Date("2026-12-02T07:59:00Z")
    const asSgtCalendarDate = on(2026, 12, 1)
    expect(divergenceState(asSgtCalendarDate).phase).toBe("due")
    // Sanity: the same instant read naively in UTC really is a different calendar day.
    expect(utcInstant.toISOString().slice(0, 10)).toBe("2026-12-02")
  })

  it("always discloses that verdicts are provisional while the divergence holds", () => {
    for (const day of [on(2026, 9, 1), on(2026, 11, 30), on(2026, 12, 1), on(2026, 12, 2)]) {
      expect(divergenceState(day).verdictsProvisional).toBe(true)
    }
  })
})

describe("§5.6 vehicle mapping", () => {
  it("routes the second bitcoin trust into the IBIT sleeve", () => {
    // The coincidence that makes this the most dangerous row in the migration: BTC is the
    // Grayscale mini trust's ticker AND the v11 sleeve name. Without this it matches nothing.
    expect(mandatedSleeveFor("BTC")).toBe("IBIT")
    expect(isDivergentVehicle("BTC")).toBe(true)
    expect(mandatedSleeveFor("GBTC")).toBe("IBIT")
  })

  it("maps each stand-in to the sleeve it stands in for", () => {
    expect(mandatedSleeveFor("SMH.US")).toBe("SMHLN")
    expect(mandatedSleeveFor("VWO")).toBe("VFEA")
    expect(isDivergentVehicle("SMH.US")).toBe(true)
    expect(isDivergentVehicle("VWO")).toBe(true)
  })

  it("does not call a mandated vehicle divergent just because the sleeve is named differently", () => {
    // SMH (the Irish UCITS line) IS the mandated fund; the sleeve is merely called SMHLN.
    // Inferring divergence from a ticker/sleeve string mismatch would mark it provisional
    // and attach a warning to a position that is entirely compliant.
    expect(mandatedSleeveFor("SMH")).toBe("SMHLN")
    expect(isDivergentVehicle("SMH")).toBe(false)
    expect(isDivergentVehicle("SMGB")).toBe(false)
    expect(isDivergentVehicle("VWRA")).toBe(false)
    expect(isDivergentVehicle("IBIT")).toBe(false)
  })

  it("keeps Martin Midstream Partners out of the MMLP sleeve", () => {
    // MMLP.US is an unrelated NASDAQ operating company that merely shares a symbol with the
    // Irish UCITS fund. Mapping it would fold a different security into a governed sleeve.
    expect(mandatedSleeveFor("MMLP.US")).toBeNull()
    expect(mandatedSleeveFor("MMLP")).toBe("MMLP")
  })

  it("treats an unknown ticker as outside the book rather than guessing", () => {
    expect(mandatedSleeveFor("AAPL")).toBeNull()
    expect(isDivergentVehicle("AAPL")).toBe(false)
  })

  it("is case- and whitespace-insensitive, because broker symbols are not clean", () => {
    expect(mandatedSleeveFor("  vwo ")).toBe("VFEA")
    expect(isDivergentVehicle("btc")).toBe(true)
  })

  it("maps every ratified sleeve to itself, so no sleeve is unreachable", () => {
    for (const sleeve of RATIFIED_SLEEVES) {
      const targets = Object.values(HELD_TO_MANDATED_SLEEVE).map((v) => v.sleeve)
      expect(targets, `${sleeve.ticker} has no vehicle mapped to it`).toContain(sleeve.ticker)
    }
  })

  it("never maps a vehicle to a sleeve the constitution does not define", () => {
    const known = new Set(RATIFIED_SLEEVES.map((s) => s.ticker))
    for (const [ticker, v] of Object.entries(HELD_TO_MANDATED_SLEEVE)) {
      expect(known.has(v.sleeve), `${ticker} maps to unknown sleeve ${v.sleeve}`).toBe(true)
    }
  })
})

describe("§5.6 names the instrument line that carries each sleeve", () => {
  it("resolves the semiconductor sleeve to a ticker, not to its own key", () => {
    // The defect this function exists for. SMHLN is a sleeve identifier; the instrument is the
    // Irish UCITS line, whose ticker is SMH. Nothing in instrumentIdentity can emit "SMHLN",
    // so a row keyed on it is a phantom no sync path could ever write into.
    expect(mandatedInstrumentFor("SMHLN")).toBe("SMH")
  })

  it("resolves each sleeve that IS its own instrument to itself", () => {
    for (const sleeve of ["VWRA", "VFEA", "MMLP", "IBIT"]) {
      expect(mandatedInstrumentFor(sleeve), sleeve).toBe(sleeve)
    }
  })

  it("returns null for a sleeve v1.2 does not govern", () => {
    // Callers fall back to the key, which preserves today's behaviour for retired Atlas
    // sleeves and for everything SBR governs. Inventing an instrument here would be worse.
    expect(mandatedInstrumentFor("EQAC")).toBeNull()
    expect(mandatedInstrumentFor("A35")).toBeNull()
    expect(mandatedInstrumentFor("AAPL")).toBeNull()
  })

  it("is the exact inverse of mandatedSleeveFor for the mandated vehicle", () => {
    for (const sleeve of RATIFIED_SLEEVES.map((s) => s.ticker)) {
      const instrument = mandatedInstrumentFor(sleeve)
      expect(instrument, `${sleeve} has no mandated instrument`).not.toBeNull()
      expect(mandatedSleeveFor(instrument!), instrument!).toBe(sleeve)
    }
  })

  it("gives every sleeve exactly ONE mandated instrument", () => {
    // Two mandates for one sleeve would make "which row carries the target" ambiguous, and the
    // distribution loop would pick whichever the object happened to enumerate first.
    for (const sleeve of RATIFIED_SLEEVES.map((s) => s.ticker)) {
      const mandates = Object.entries(HELD_TO_MANDATED_SLEEVE)
        .filter(([, v]) => v.sleeve === sleeve && v.role === "mandate")
        .map(([ticker]) => ticker)
      expect(mandates, sleeve).toHaveLength(1)
    }
  })

  it("never names a stand-in as the mandated instrument", () => {
    // The direction that is easy to get backwards and does not fail loudly: naming VWO the
    // mandate for VFEA would make the vehicle §5.6 forbids buying the app's buy target.
    for (const sleeve of RATIFIED_SLEEVES.map((s) => s.ticker)) {
      const instrument = mandatedInstrumentFor(sleeve)
      expect(isDivergentVehicle(instrument!), instrument!).toBe(false)
    }
  })

  it("distinguishes the alternate exchange line from the mandate it shares an ISIN with", () => {
    // SMGB is the GBP line of the SAME VanEck fund — governed exposure inside the sleeve, but
    // not the mandated line. It must aggregate into SMHLN without becoming its mandate.
    expect(mandatedSleeveFor("SMGB")).toBe("SMHLN")
    expect(mandatedInstrumentFor("SMHLN")).not.toBe("SMGB")
    expect(HELD_TO_MANDATED_SLEEVE["SMGB"].role).toBe("alternate_line")
  })
})

describe("§5.6 matches the document's own divergence table", () => {
  it("marks exactly the sleeves the document marks", () => {
    const documented = new Set(DIVERGENCES.filter((d) => d.status.startsWith("divergent")).map((d) => d.sleeve))
    expect([...documented].sort()).toEqual(["IBIT", "SMHLN", "VFEA"])

    // Every documented-divergent sleeve must have at least one stand-in vehicle mapped to it,
    // or the app would show it as compliant while the document says it is not.
    for (const sleeve of documented) {
      const standIns = Object.values(HELD_TO_MANDATED_SLEEVE).filter((v) => v.sleeve === sleeve && v.role === "stand_in")
      expect(standIns.length, `${sleeve} is documented divergent but has no stand-in vehicle`).toBeGreaterThan(0)
    }
  })

  it("leaves the compliant and unfunded sleeves with no stand-ins", () => {
    for (const sleeve of ["VWRA", "MMLP"]) {
      const standIns = Object.values(HELD_TO_MANDATED_SLEEVE).filter((v) => v.sleeve === sleeve && v.role === "stand_in")
      expect(standIns, `${sleeve} should have no stand-in vehicles`).toEqual([])
    }
  })

  it("restricts contributions to sleeves whose held vehicle matches the mandate", () => {
    const eligible = divergenceState(on(2026, 9, 1)).contributionEligibleSleeves
    for (const sleeve of eligible) {
      const standIns = Object.values(HELD_TO_MANDATED_SLEEVE).filter((v) => v.sleeve === sleeve && v.role === "stand_in")
      // VWRA has no stand-in at all. IBIT does (the second trust), but the mandated vehicle
      // itself is held and §5.6 permits buying it — `bitcoin_contributions_buy: "IBIT only"`.
      expect(["VWRA", "IBIT"]).toContain(sleeve)
      if (sleeve === "VWRA") expect(standIns).toEqual([])
    }
  })
})

describe("§5.6 vehicles carry their own domicile into the estate base", () => {
  const byRole = (role: string) =>
    Object.entries(HELD_TO_MANDATED_SLEEVE).filter(([, v]) => v.role === role).map(([t]) => t)
  const isUcitsName = (t: string) => (UCITS_TICKERS as readonly string[]).includes(t)

  it("classifies every stand-in on its OWN ticker, never on its sleeve's", () => {
    // THE REGRESSION THIS BLOCK EXISTS FOR. isUsSited resolves a ticker through
    // economicSleeveTicker before the UCITS lookup. Under v1.2 VWO → VFEA and SMH.US → SMHLN,
    // both Irish UCITS names — so two US-domiciled funds were classified Irish and USD 25,301
    // (20.9% of the book) silently left the Article VII estate base.
    const standIns = byRole("stand_in")
    expect(standIns.length).toBeGreaterThan(0)
    for (const ticker of standIns) {
      expect(isActuallyUsSited(ticker), ticker).toBe(!isUcitsName(ticker))
    }
  })

  it("still folds an alternate exchange line through its sleeve", () => {
    // The resolution is CORRECT here and must not be removed: SMGB is the GBP listing of the
    // same Irish fund as SMH, so reaching the sleeve reaches the same domicile. Removing the
    // fold outright would push a governed UCITS line into the estate base — the inverse defect.
    for (const ticker of byRole("alternate_line")) {
      expect(isActuallyUsSited(ticker), ticker).toBe(false)
    }
  })

  it("separates the alternate line from the stand-in in the SAME sleeve", () => {
    // Asserted as a pair, because the two live in sleeve SMHLN together and a fix that treats
    // them alike is wrong in one direction or the other whichever way it goes.
    expect(isActuallyUsSited("SMGB")).toBe(false)   // GBP line of the Irish fund
    expect(isActuallyUsSited("SMH")).toBe(false)    // the mandated Irish fund itself
    expect(isActuallyUsSited("SMH.US")).toBe(true)  // NASDAQ VanEck — a different, US fund
  })

  it("keeps an Irish-domiciled stand-in OUT of the estate base", () => {
    // VFEM is a stand-in for VFEA under v1.2 and is genuinely Irish (IE00B3VVMM84). It must
    // stay out on its own name — which is what looking the raw ticker up preserves, and what
    // a blanket "stand-ins are US-sited" shortcut would have broken.
    expect(isActuallyUsSited("VFEM")).toBe(false)
  })

  it("puts the real held stand-ins back in the estate base", () => {
    // The live book: VWO USD 14,944 and NASDAQ SMH USD 10,357.
    expect(isActuallyUsSited("VWO")).toBe(true)
    expect(isActuallyUsSited("SMH.US")).toBe(true)
    // The bitcoin trusts were always US-sited and stay so — this fix changes nothing there.
    expect(isActuallyUsSited("BTC")).toBe(true)
    expect(isActuallyUsSited("GBTC")).toBe(true)
  })

  it("leaves every mandated vehicle's domicile unchanged", () => {
    for (const ticker of byRole("mandate")) {
      expect(isActuallyUsSited(ticker), ticker).toBe(!isUcitsName(ticker))
    }
  })
})
