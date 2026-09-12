import fs from "node:fs"
import path from "node:path"
import { describe, it, expect } from "vitest"
import {
  RATIFIED_ATLAS,
  RATIFIED_SLEEVES,
  BITCOIN_CYCLE_CAPS,
  ratifiedHardCapPct,
  ratifiedSoftBand,
  ratifiedSleeve,
  type BitcoinCyclePhaseKey,
} from "@/lib/ratified/atlas-v1-3"

/**
 * The derivation must reproduce the ratified document, value for value.
 *
 * These assertions are deliberately written against the RAW JSON read from disk rather than
 * against constants typed into this file. A test that says `expect(vwra.target).toBe(66)` is
 * a second transcription — it proves the code agrees with whoever wrote the test, which is
 * the same person, at the same moment, reading the same table. Comparing against the file
 * proves the thing that actually matters: that no hand-entered number sits between the
 * document and the app.
 *
 * The single exception is the fixture at the bottom, which pins the fraction→percent
 * conversion itself with literal expected values. That one has to be hand-written: it is the
 * only place a reader can check the unit convention without re-deriving it.
 */
interface RawWatch { watch: number; hard_review: number }
/** Four sleeves carry `hard: [floor, cap]`; IBIT carries `hard_floor` and a STRING cap. */
interface RawTarget { target: number; soft_band: [number, number]; hard?: [number, number]; hard_floor?: number }

/** Only the fields these assertions read — enough to catch a rename, not a second schema. */
interface RawDoc {
  document_version: string
  ratified: string
  integrity_check: { content_hash: string }
  targets: Record<string, RawTarget>
  bitcoin_cycle_caps: Record<"post_halving_bull" | "normal" | "bear_risk_off", { hard_cap: number }>
  combined_ceilings: { SMHLN_plus_VFEA: { target: number; watch: number; hard_cap: number } }
  concentration_watches: {
    single_company_pct: RawWatch
    information_technology_pct: RawWatch
    semiconductors_pct: RawWatch
    united_states_pct: RawWatch
    source_staleness_days: RawWatch
  }
  contributions: { monthly: number; annual_lump: number; annual_total: number }
  governance: {
    target_weight_moratorium_days: number
    redesign_cap_per_calendar_year: number
    discretionary_sale_cooling_off_hours: number
    external_reserve_floor_sgd: number
    amendment_requires: string[]
    amendment_effectiveness: { rule_value_change: string }
  }
  implementation_state: {
    divergences: Array<{ sleeve: string }>
    interim_rules: { contribution_eligible_sleeves: string[]; verdicts_via_vehicle_mapping: string }
    resolution: { decision_deadline: string; resolved?: boolean }
  }
}

const RAW = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "constitution", "atlas-core-v1.3.json"), "utf8"),
) as RawDoc

const PHASES: BitcoinCyclePhaseKey[] = ["post_halving_bull", "normal", "bear_risk_off"]

describe("the derived spec reproduces the ratified document", () => {
  it("carries the document's own identity", () => {
    expect(RATIFIED_ATLAS.version).toBe(RAW.document_version)
    expect(RATIFIED_ATLAS.ratified).toBe(RAW.ratified)
    expect(RATIFIED_ATLAS.contentHash).toBe(RAW.integrity_check.content_hash)
  })

  it("derives every sleeve from the document, in the document's order", () => {
    expect(RATIFIED_SLEEVES.map((s) => s.ticker)).toEqual(Object.keys(RAW.targets))

    for (const sleeve of RATIFIED_SLEEVES) {
      const raw = RAW.targets[sleeve.ticker]
      expect(sleeve.target, `${sleeve.ticker} target`).toBeCloseTo(raw.target * 100, 9)
      expect(sleeve.soft.low, `${sleeve.ticker} soft low`).toBeCloseTo(raw.soft_band[0] * 100, 9)
      expect(sleeve.soft.high, `${sleeve.ticker} soft high`).toBeCloseTo(raw.soft_band[1] * 100, 9)

      if (Array.isArray(raw.hard)) {
        expect(sleeve.hardFloor, `${sleeve.ticker} hard floor`).toBeCloseTo(raw.hard[0] * 100, 9)
        expect(sleeve.hardCap).toEqual({ kind: "fixed", pct: expect.closeTo(raw.hard[1] * 100, 9) })
      } else {
        // Asserted, not defaulted: a sleeve with neither `hard` nor `hard_floor` is a
        // malformed document, and quietly reading it as 0 would invent a floor.
        expect(raw.hard_floor, `${sleeve.ticker} has neither hard nor hard_floor`).toBeTypeOf("number")
        expect(sleeve.hardFloor, `${sleeve.ticker} hard floor`).toBeCloseTo(raw.hard_floor! * 100, 9)
        expect(sleeve.hardCap.kind, `${sleeve.ticker} cap kind`).toBe("cycle")
      }
    }
  })

  it("derives the cycle caps and the combined ceiling", () => {
    expect(BITCOIN_CYCLE_CAPS.post_halving_bull).toBeCloseTo(RAW.bitcoin_cycle_caps.post_halving_bull.hard_cap * 100, 9)
    expect(BITCOIN_CYCLE_CAPS.normal).toBeCloseTo(RAW.bitcoin_cycle_caps.normal.hard_cap * 100, 9)
    expect(BITCOIN_CYCLE_CAPS.bear_risk_off).toBeCloseTo(RAW.bitcoin_cycle_caps.bear_risk_off.hard_cap * 100, 9)

    const c = RAW.combined_ceilings.SMHLN_plus_VFEA
    expect(RATIFIED_ATLAS.combined.target).toBeCloseTo(c.target * 100, 9)
    expect(RATIFIED_ATLAS.combined.watch).toBeCloseTo(c.watch * 100, 9)
    expect(RATIFIED_ATLAS.combined.hard).toBeCloseTo(c.hard_cap * 100, 9)
  })

  it("derives the look-through watches, keeping days as days", () => {
    const w = RAW.concentration_watches
    expect(RATIFIED_ATLAS.lookThrough.singleCompany).toEqual({
      soft: expect.closeTo(w.single_company_pct.watch * 100, 9),
      hard: expect.closeTo(w.single_company_pct.hard_review * 100, 9),
    })
    expect(RATIFIED_ATLAS.lookThrough.semiconductor.hard).toBeCloseTo(w.semiconductors_pct.hard_review * 100, 9)
    expect(RATIFIED_ATLAS.lookThrough.us.soft).toBeCloseTo(w.united_states_pct.watch * 100, 9)
    // Staleness is a day count in the document, so it must NOT be multiplied by 100.
    expect(RATIFIED_ATLAS.lookThrough.sourceStalenessDays).toEqual({
      soft: w.source_staleness_days.watch,
      hard: w.source_staleness_days.hard_review,
    })
  })

  it("derives contributions and governance", () => {
    expect(RATIFIED_ATLAS.contributions.monthly).toBe(RAW.contributions.monthly)
    expect(RATIFIED_ATLAS.contributions.annualLump).toBe(RAW.contributions.annual_lump)
    expect(RATIFIED_ATLAS.contributions.annualTotal).toBe(RAW.contributions.annual_total)

    expect(RATIFIED_ATLAS.governance.targetWeightMoratoriumDays).toBe(RAW.governance.target_weight_moratorium_days)
    expect(RATIFIED_ATLAS.governance.redesignsPerCalendarYear).toBe(RAW.governance.redesign_cap_per_calendar_year)
    expect(RATIFIED_ATLAS.governance.unscheduledSaleCoolingHours).toBe(RAW.governance.discretionary_sale_cooling_off_hours)
    expect(RATIFIED_ATLAS.governance.externalReserveFloorSgd).toBe(RAW.governance.external_reserve_floor_sgd)
  })

  it("parses the cooling-off period out of both statements that carry it", () => {
    // The only rule the document states solely inside strings. Both must be present and agree.
    const inRequires = RAW.governance.amendment_requires.join(" ")
    const inEffectiveness = RAW.governance.amendment_effectiveness.rule_value_change
    expect(inRequires).toContain(`cooling_off_${RATIFIED_ATLAS.governance.coolingOffDays}_days`)
    expect(inEffectiveness).toContain(`effective_after_${RATIFIED_ATLAS.governance.coolingOffDays}d_cooling_off`)
  })

  it("derives the §5.6 divergence state", () => {
    const impl = RAW.implementation_state
    expect(RATIFIED_ATLAS.implementation.divergences.map((d) => d.sleeve)).toEqual(
      impl.divergences.map((d) => d.sleeve),
    )
    expect(RATIFIED_ATLAS.implementation.contributionEligibleSleeves).toEqual(
      impl.interim_rules.contribution_eligible_sleeves,
    )
    expect(RATIFIED_ATLAS.implementation.verdictsProvisional).toBe(
      impl.interim_rules.verdicts_via_vehicle_mapping === "provisional",
    )
    expect(RATIFIED_ATLAS.implementation.decisionDeadline).toBe(impl.resolution.decision_deadline)
    expect(RATIFIED_ATLAS.implementation.resolved).toBe(impl.resolution.resolved === true)
  })
})

describe("the ratified rule set is internally coherent", () => {
  it("targets sum to exactly the whole portfolio", () => {
    const sum = RATIFIED_SLEEVES.reduce((s, f) => s + f.target, 0)
    // Exact, not approximate. The conversion exists so this can be an equality.
    expect(sum).toBe(100)
  })

  it("the combined ceiling equals its two members' targets", () => {
    const members = RATIFIED_ATLAS.combined.tickers.map((t) => ratifiedSleeve(t)!.target)
    expect(members.reduce((a, b) => a + b, 0)).toBe(RATIFIED_ATLAS.combined.target)
    expect(RATIFIED_ATLAS.combined.target).toBeLessThan(RATIFIED_ATLAS.combined.watch)
    expect(RATIFIED_ATLAS.combined.watch).toBeLessThan(RATIFIED_ATLAS.combined.hard)
  })

  it("every target sits inside its own soft band, and every soft band inside its hard band", () => {
    for (const s of RATIFIED_SLEEVES) {
      expect(s.target, `${s.ticker} target above soft low`).toBeGreaterThanOrEqual(s.soft.low)
      expect(s.target, `${s.ticker} target below soft high`).toBeLessThanOrEqual(s.soft.high)
      if (s.hardFloor !== null) {
        expect(s.soft.low, `${s.ticker} soft low above hard floor`).toBeGreaterThanOrEqual(s.hardFloor)
      }
    }
  })

  it("the clamped soft band never escapes the hard cap, in any cycle phase", () => {
    // §5.3 fixes IBIT's soft band at 5–10 while flexing the cap 12/10/8, so the UNCLAMPED
    // band escapes its own ceiling in bear_risk_off. This is the assertion that the clamp
    // is doing its job — it is the one place the document is not self-consistent.
    for (const s of RATIFIED_SLEEVES) {
      for (const phase of PHASES) {
        const cap = ratifiedHardCapPct(s, phase)
        const soft = ratifiedSoftBand(s, phase)
        if (cap === null) continue
        expect(soft.high, `${s.ticker} clamped soft high in ${phase}`).toBeLessThanOrEqual(cap)
      }
    }
  })

  it("the clamp only ever restricts — it never widens a band", () => {
    for (const s of RATIFIED_SLEEVES) {
      for (const phase of PHASES) {
        const soft = ratifiedSoftBand(s, phase)
        expect(soft.low, `${s.ticker} ${phase} low`).toBeGreaterThanOrEqual(s.soft.low)
        expect(soft.high, `${s.ticker} ${phase} high`).toBeLessThanOrEqual(s.soft.high)
      }
    }
  })

  it("IBIT is the sleeve whose band the clamp actually bites", () => {
    // Guards the inverse failure: a clamp that passes the tests above by never doing anything.
    const ibit = ratifiedSleeve("IBIT")!
    expect(ratifiedSoftBand(ibit, "normal")).toEqual(ibit.soft)
    expect(ratifiedSoftBand(ibit, "bear_risk_off")).toEqual({ low: 5, high: 8 })
    expect(ratifiedSoftBand(ibit, "bear_risk_off")).not.toEqual(ibit.soft)
  })

  it("the cycle caps descend from bull through normal to bear", () => {
    expect(BITCOIN_CYCLE_CAPS.post_halving_bull).toBeGreaterThan(BITCOIN_CYCLE_CAPS.normal)
    expect(BITCOIN_CYCLE_CAPS.normal).toBeGreaterThan(BITCOIN_CYCLE_CAPS.bear_risk_off)
  })
})

describe("the unit convention", () => {
  it("converts fractions to whole-number percent, exactly", () => {
    // Hand-written on purpose: the one place a reader can confirm the convention without
    // re-deriving it. 0.66 * 100 is 66.00000000000001 in IEEE-754 — these must be exact.
    const expected: Record<string, { target: number; soft: [number, number] }> = {
      VWRA:  { target: 66, soft: [61, 71] },
      SMHLN: { target: 8,  soft: [6, 10] },
      VFEA:  { target: 14, soft: [11, 16] },
      MMLP:  { target: 4,  soft: [3, 6] },
      IBIT:  { target: 8,  soft: [5, 10] },
    }
    for (const [ticker, want] of Object.entries(expected)) {
      const s = ratifiedSleeve(ticker)
      expect(s, `${ticker} is missing from the derived spec`).toBeDefined()
      expect(s!.target, `${ticker} target`).toBe(want.target)
      expect([s!.soft.low, s!.soft.high], `${ticker} soft band`).toEqual(want.soft)
    }
  })

  it("MMLP's zero hard floor survives as a floor, not as an absence", () => {
    // A truthiness check on the floor would read 0.0 as "no floor" and let the sleeve go
    // negative-adjacent without complaint. It is a real, ratified floor of zero.
    const mmlp = ratifiedSleeve("MMLP")!
    expect(mmlp.hardFloor).toBe(0)
    expect(mmlp.hardFloor).not.toBeNull()
  })

  it("IBIT's cap cannot be read as a plain number", () => {
    // The v11 code carried "never read this field directly for BTC" in a comment. This is
    // the same instruction, expressed where the compiler can enforce it.
    const ibit = ratifiedSleeve("IBIT")!
    expect(ibit.hardCap.kind).toBe("cycle")
    // @ts-expect-error — a cycle cap has no `pct`; reading one is a compile error, by design.
    expect(ibit.hardCap.pct).toBeUndefined()
  })
})
