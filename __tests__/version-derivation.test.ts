/**
 * Version strings must DERIVE, never be typed.
 *
 * Bumping Atlas to v11.2 surfaced five surfaces still asserting v11.0 in literal text: the
 * sidebar badge, the topbar pill, the mission-control boot log, four email templates, and
 * the "the constitution wins" rule card — which told the reader to use a constitution two
 * versions out of date. None of it was caught by any check, because a hardcoded string
 * agrees with itself forever.
 *
 * These tests fail on the NEXT bump if any of them regresses to a literal.
 */
import { describe, it, expect } from "vitest"
import { ATLAS_CORE, SILICON_BRICK_ROAD } from "@/lib/constitutions"
import { governanceRules } from "@/lib/governance-rules"
import { GOVERNANCE_PERIODS, MAX_GOVERNANCE_PERIOD_DAYS } from "@/lib/portfolio-spec"
import { V11_1_AMENDMENT, RATIFICATION_OVERRIDE, addDays } from "@/lib/pending-amendment"

describe("version strings derive from the registry", () => {
  it("states the live version in the authority rule, for both constitutions", () => {
    expect(governanceRules("atlas-core").find((r) => r.id === "authority")!.rule)
      .toContain(`Atlas v${ATLAS_CORE.version}`)
    expect(governanceRules("silicon-brick-road").find((r) => r.id === "authority")!.rule)
      .toContain(`SBR v${SILICON_BRICK_ROAD.version}`)
  })

  it("never names a superseded version as the one in force", () => {
    for (const id of ["atlas-core", "silicon-brick-road"] as const) {
      const live = id === "atlas-core" ? ATLAS_CORE.version : SILICON_BRICK_ROAD.version
      const authority = governanceRules(id).find((r) => r.id === "authority")!.rule
      // Any vN.N in the authority rule must be the live one — that rule is the app telling
      // the reader which document controls, so a stale number there is the worst kind.
      for (const v of authority.match(/v\d+\.\d+/g) ?? []) expect(v).toBe(`v${live}`)
    }
  })

  it("points the download at the document its own version generates", () => {
    expect(ATLAS_CORE.docPath).toBe(`/downloads/atlas-core-constitution-v${ATLAS_CORE.version}.html`)
  })
})

describe("v11.2 — the cooling-off is a number, not prose", () => {
  it("is 7 days in both constitutions", () => {
    expect(GOVERNANCE_PERIODS.coolingOffDays).toBe(7)
    for (const rules of [ATLAS_CORE.rules, SILICON_BRICK_ROAD.rules]) {
      expect(rules.some((r) => r.description.includes(`${GOVERNANCE_PERIODS.coolingOffDays}-day cooling-off`))).toBe(true)
    }
  })

  it("holds every governance period inside the 7-day ceiling", () => {
    // v11.3's rule is the CEILING, not the individual numbers. Testing against the ceiling
    // is what makes "no waiting period may exceed 7 days" enforceable rather than stated.
    expect(MAX_GOVERNANCE_PERIOD_DAYS).toBe(7)
    expect(GOVERNANCE_PERIODS.coolingOffDays).toBeLessThanOrEqual(MAX_GOVERNANCE_PERIOD_DAYS)
    expect(GOVERNANCE_PERIODS.redesignMoratoriumDays).toBeLessThanOrEqual(MAX_GOVERNANCE_PERIOD_DAYS)
    expect(GOVERNANCE_PERIODS.unscheduledSaleCoolingHours / 24).toBeLessThanOrEqual(MAX_GOVERNANCE_PERIOD_DAYS)
    // The 72-hour sale wait was already inside the ceiling, so v11.3 left it alone.
    expect(GOVERNANCE_PERIODS.unscheduledSaleCoolingHours).toBe(72)
  })

  it("does not reach backwards into v11.1's record", () => {
    // v11.1 was filed under the 30-day rule. If this ever tracks the live constant, the
    // override silently restates itself from 29 days early to 6 — a rewrite nobody chose.
    expect(V11_1_AMENDMENT.coolingOffDays).toBe(30)
    expect(V11_1_AMENDMENT.coolingOffEndsOn)
      .toBe(addDays(V11_1_AMENDMENT.evidenceFiledOn, V11_1_AMENDMENT.coolingOffDays))
    expect(RATIFICATION_OVERRIDE.gatesUnmetAtAdoption[0]).toContain("30-day")
    // Same protection on the moratorium after v11.3 cut it 90 -> 7.
    expect(V11_1_AMENDMENT.moratoriumDays).toBe(90)
    expect(RATIFICATION_OVERRIDE.gatesUnmetAtAdoption[1]).toContain("90-day")
  })

  it("derives every expiry from its period rather than restating it", () => {
    expect(V11_1_AMENDMENT.moratoriumEndsOn)
      .toBe(addDays(V11_1_AMENDMENT.lastRuleChangeOn, V11_1_AMENDMENT.moratoriumDays))
  })
})
