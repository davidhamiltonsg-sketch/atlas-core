import { describe, it, expect } from "vitest"
import { applyEconomicSleeves, applyBitcoinSleeve, sleeveMandateTicker } from "@/lib/atlas-sleeves"
import { ATLAS_SPEC, SBR_SPEC } from "@/lib/portfolio-spec"
import { economicSleeveTicker } from "@/lib/instrument-identity"

type Row = { ticker: string; actualPct: number; targetPct: number }

/**
 * The live book, as IBKR actually reports it, AFTER ensureCoreHoldings has provisioned the
 * mandated rows — the state rollout step 4 produces and every page render maintains.
 *
 * Deliberately keyed on BROKER symbols rather than sleeve names. The pre-existing routing
 * fixture used sleeve names the broker never sends, which is exactly why the SMHLN defect
 * survived every check: a fixture that agrees with the bug proves nothing. Weights are the
 * real ones (NLV SGD 157,411, positions USD 121,141).
 */
const LIVE: Row[] = [
  { ticker: "VWRA", actualPct: 72.3, targetPct: 66 },
  { ticker: "VWO", actualPct: 12.3, targetPct: 0 },
  { ticker: "VFEA", actualPct: 0, targetPct: 14 },
  { ticker: "SMH.US", actualPct: 8.6, targetPct: 0 },
  { ticker: "SMH", actualPct: 0, targetPct: 8 },
  { ticker: "MMLP", actualPct: 0, targetPct: 4 },
  { ticker: "BTC", actualPct: 4.4, targetPct: 0 },
  { ticker: "IBIT", actualPct: 2.4, targetPct: 8 },
]

/** The same book BEFORE provisioning — only the rows a broker sync alone would create. */
const LIVE_RAW: Row[] = LIVE.filter((r) => r.actualPct > 0)

const targetOf = (rows: Row[], ticker: string) => rows.find((r) => r.ticker === ticker)!.targetPct
const constitutionalTarget = (sleeve: string) => ATLAS_SPEC.funds.find((f) => f.ticker === sleeve)!.target

describe("sleeve distribution on the live book", () => {
  const out = applyEconomicSleeves(LIVE, "atlas-core")

  it("never judges a funded position against a zero target", () => {
    // The user-visible defect: SMH.US (8.6% of NAV) and VWO (12.3%) rendered amber against a
    // target of 0 while a phantom row held the real number at 0% actual.
    const zeroed = out.filter((r) => r.actualPct > 0 && r.targetPct === 0).map((r) => r.ticker)
    expect(zeroed).toEqual([])
  })

  it("pins each stand-in to its own weight, so it generates no signal in either direction", () => {
    // §5.6 arithmetic: a vehicle you may be about to migrate away from must never become the
    // app's buy advice, and must not read as a sell either. Drift is exactly zero on all three.
    for (const standIn of ["SMH.US", "VWO", "BTC"]) {
      const row = out.find((r) => r.ticker === standIn)!
      expect(row.targetPct, standIn).toBeCloseTo(row.actualPct, 10)
    }
  })

  it("gives the mandated line whatever remains of its sleeve's target", () => {
    expect(targetOf(out, "IBIT")).toBeCloseTo(8 - 4.4, 10)
    expect(targetOf(out, "VFEA")).toBeCloseTo(14 - 12.3, 10)
  })

  it("clamps the mandated line at zero when the stand-in alone already exceeds the sleeve", () => {
    // SMH.US is 8.6% of the live book against a sleeve target of 8. The remainder is negative,
    // and a negative target on a row holding nothing would render as a sell instruction.
    expect(targetOf(out, "SMH")).toBe(0)
    // The over-target sleeve is still caught — just not here. judgeAtlasSleeves measures the
    // sleeve's combined 8.6% against the constitutional 8 and its 5/12 hard band.
  })

  it("leaves a sleeve with no stand-ins entirely alone", () => {
    expect(targetOf(out, "VWRA")).toBe(66)
  })

  it("reconstructs each sleeve's target from its member rows", () => {
    // The invariant that makes the redistribution safe: moving a target between rows must never
    // change how much of the book the sleeve is entitled to. The one exception is the clamp —
    // when stand-ins alone exceed the sleeve target the members sum to the stand-in total
    // instead, because the alternative is a negative target on the mandated row.
    for (const sleeve of new Set(out.map((r) => economicSleeveTicker(r.ticker, "atlas-core")))) {
      const spec = ATLAS_SPEC.funds.find((f) => f.ticker === sleeve)
      if (!spec) continue
      const members = out.filter((r) => economicSleeveTicker(r.ticker, "atlas-core") === sleeve)
      const standInPct = members
        .filter((m) => m.ticker !== sleeveMandateTicker(sleeve))
        .reduce((s, m) => s + m.actualPct, 0)
      // A sleeve with no funded stand-in is not redistributed at all; it keeps whatever the
      // database said, which the healing pass owns rather than this transform.
      if (standInPct <= 0) continue
      expect(members.reduce((s, m) => s + m.targetPct, 0), sleeve)
        .toBeCloseTo(Math.max(spec.target, standInPct), 10)
    }
  })

  it("is idempotent", () => {
    // Load-bearing, not decorative: pages bake the effective target into engine inputs and the
    // engines apply the transform again. A second pass must recompute identical values, which
    // is only true because the transform reads actualPct and the spec — never the incoming
    // targetPct it just wrote.
    expect(applyEconomicSleeves(out, "atlas-core")).toEqual(out)
    expect(applyEconomicSleeves(applyEconomicSleeves(out, "atlas-core"), "atlas-core")).toEqual(out)
  })

  it("never mutates the input rows", () => {
    const before = structuredClone(LIVE)
    applyEconomicSleeves(LIVE, "atlas-core")
    expect(LIVE).toEqual(before)
  })
})

describe("parity with the bespoke bitcoin overlay it replaced", () => {
  it("produces what applyBitcoinSleeve produced, on the case that function existed for", () => {
    // The old function summed BOTH Grayscale trusts before subtracting, and gave the remainder
    // to IBIT. The general loop must reach the same numbers, or the bitcoin sleeve silently
    // changes behaviour on a migration that was supposed to be structural only.
    const book: Row[] = [
      { ticker: "BTC", actualPct: 4.4, targetPct: 0 },
      { ticker: "GBTC", actualPct: 1.1, targetPct: 0 },
      { ticker: "IBIT", actualPct: 2.4, targetPct: 8 },
    ]
    const out = applyEconomicSleeves(book, "atlas-core")
    expect(targetOf(out, "BTC")).toBeCloseTo(4.4, 10)
    expect(targetOf(out, "GBTC")).toBeCloseTo(1.1, 10)
    expect(targetOf(out, "IBIT")).toBeCloseTo(8 - 5.5, 10)
    expect(applyBitcoinSleeve(book, "atlas-core")).toEqual(out)
  })

  it("sums two stand-ins at once rather than once per stand-in", () => {
    // The latent bug in the per-alias loop this replaced: it recomputed from the already-mutated
    // array, so each alias overwrote the mandate row with `target − thatAliasAlone`. With BTC
    // and GBTC both funded, the last one to be visited would have won and IBIT would have read
    // 8 − 1.1 = 6.9 instead of 2.5.
    const out = applyEconomicSleeves([
      { ticker: "BTC", actualPct: 4.4, targetPct: 0 },
      { ticker: "GBTC", actualPct: 1.1, targetPct: 0 },
      { ticker: "IBIT", actualPct: 2.4, targetPct: 8 },
    ], "atlas-core")
    expect(targetOf(out, "IBIT")).not.toBeCloseTo(8 - 1.1, 3)
    expect(targetOf(out, "IBIT")).not.toBeCloseTo(8 - 4.4, 3)
  })

  it("clamps at zero rather than handing the mandated line a negative target", () => {
    const out = applyEconomicSleeves([
      { ticker: "BTC", actualPct: 11, targetPct: 0 },
      { ticker: "IBIT", actualPct: 1, targetPct: 8 },
    ], "atlas-core")
    expect(targetOf(out, "IBIT")).toBe(0)
  })
})

describe("a sleeve held entirely through stand-ins", () => {
  it("judges no funded row against zero on the RAW book, before provisioning has run", () => {
    // Production's state between the first broker sync and the first ensureCoreHoldings pass:
    // the stand-ins are funded and no mandated row exists to receive the remainder. Every row
    // here is a real position; none may be judged against a target of zero.
    const rawOut = applyEconomicSleeves(LIVE_RAW, "atlas-core")
    expect(rawOut.filter((r) => r.actualPct > 0 && r.targetPct === 0).map((r) => r.ticker)).toEqual([])
  })

  it("routes the remainder to the sole stand-in when the mandated row does not exist yet", () => {
    const out = applyEconomicSleeves([
      { ticker: "VWRA", actualPct: 86, targetPct: 66 },
      { ticker: "VWO", actualPct: 12.3, targetPct: 0 },
    ], "atlas-core")
    // 12.3 held + 1.7 remainder = the sleeve's full 14. Compare with the provisioned book
    // above, where the same 1.7 lands on the VFEA row instead.
    expect(targetOf(out, "VWO")).toBeCloseTo(constitutionalTarget("VFEA"), 10)
  })

  it("gives the remainder to exactly one stand-in, not to each of them", () => {
    const out = applyEconomicSleeves([
      { ticker: "BTC", actualPct: 4.4, targetPct: 0 },
      { ticker: "GBTC", actualPct: 1.1, targetPct: 0 },
    ], "atlas-core")
    expect(out.reduce((s, r) => s + r.targetPct, 0)).toBeCloseTo(constitutionalTarget("IBIT"), 10)
    // Largest stand-in takes it; the other still holds in place.
    expect(targetOf(out, "BTC")).toBeCloseTo(4.4 + (constitutionalTarget("IBIT") - 5.5), 10)
    expect(targetOf(out, "GBTC")).toBeCloseTo(1.1, 10)
  })
})

describe("Silicon Brick Road is untouched", () => {
  /** SBR's four funds plus the bitcoin line its own constitution keys on BTC. */
  const SBR_BOOK: Row[] = SBR_SPEC.funds.map((f) => ({
    ticker: f.ticker,
    actualPct: f.target,
    targetPct: f.target,
  }))

  it("is a deep no-op", () => {
    expect(applyEconomicSleeves(SBR_BOOK, "silicon-brick-road")).toEqual(SBR_BOOK)
  })

  it("is a deep no-op on a drifted SBR book too, not merely on one already at target", () => {
    const drifted = SBR_BOOK.map((r, i) => ({ ...r, actualPct: r.actualPct + (i % 2 ? 3.5 : -3.5) }))
    expect(applyEconomicSleeves(drifted, "silicon-brick-road")).toEqual(drifted)
  })

  it("never rewrites SBR's bitcoin target to Atlas's", () => {
    // The exact leak the required-scope parameter exists to prevent. Atlas reads a row keyed
    // BTC as a stand-in for its IBIT sleeve; SBR's constitution keys its own bitcoin sleeve on
    // BTC and gives it a different target. Under Atlas scope SBR's number is overwritten and
    // every SBR check still passes — measuring a book its constitution does not describe.
    const sbrBitcoin = SBR_SPEC.funds.find((f) => f.ticker === "BTC")
    if (!sbrBitcoin) return
    const out = applyEconomicSleeves(SBR_BOOK, "silicon-brick-road")
    expect(targetOf(out, "BTC")).toBe(sbrBitcoin.target)
    expect(targetOf(out, "BTC")).not.toBe(constitutionalTarget("IBIT"))
  })
})

describe("sleeveMandateTicker", () => {
  it("names the instrument line that carries the semiconductor sleeve's target", () => {
    // The whole defect in one assertion: SMHLN is a sleeve identifier, not any instrument's
    // ticker, and instrumentIdentity can never emit it.
    expect(sleeveMandateTicker("SMHLN")).toBe("SMH")
    expect(sleeveMandateTicker("SMHLN")).not.toBe("SMHLN")
  })

  it("leaves every sleeve that is its own instrument alone", () => {
    for (const sleeve of ["VWRA", "VFEA", "MMLP", "IBIT"]) {
      expect(sleeveMandateTicker(sleeve), sleeve).toBe(sleeve)
    }
  })

  it("falls back to the key for a sleeve v1.2 does not govern", () => {
    expect(sleeveMandateTicker("EQAC")).toBe("EQAC")
    expect(sleeveMandateTicker("A35")).toBe("A35")
  })

  it("maps every governed sleeve to exactly one instrument line", () => {
    const mandates = ATLAS_SPEC.funds.map((f) => sleeveMandateTicker(f.ticker))
    expect(new Set(mandates).size).toBe(ATLAS_SPEC.funds.length)
  })
})
