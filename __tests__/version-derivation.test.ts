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
import { redesignBudget, REDESIGN_LEDGER } from "@/lib/redesign-budget"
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

describe("v11.4 — the rate limit, split from the wait", () => {
  it("bounds discretionary redesigns at 4 per rolling year while keeping the wait at 7 days", () => {
    expect(GOVERNANCE_PERIODS.redesignsPerRollingYear).toBe(4)
    expect(GOVERNANCE_PERIODS.redesignMoratoriumDays).toBe(MAX_GOVERNANCE_PERIOD_DAYS)
  })

  it("counts only discretionary target/band/cap changes against the budget", () => {
    const b = redesignBudget(new Date("2026-08-19T00:00:00Z"))
    expect(b.consumed).toBe(2)   // v11.0 and v11.1
    expect(b.remaining).toBe(2)
  })

  it("requires every exempt entry to argue its exemption", () => {
    // An unexplained zero is how a budget quietly stops binding.
    for (const e of REDESIGN_LEDGER) {
      if (!e.consumesSlot) expect(e.exemption, `${e.version} ${e.on}`).toBeTruthy()
    }
  })

  it("rolls the window rather than resetting on 1 January", () => {
    // A calendar reset permits four in December and four in January — the exact burst
    // this control exists to prevent.
    expect(redesignBudget(new Date("2026-12-31T00:00:00Z")).consumed).toBe(2)
    expect(redesignBudget(new Date("2027-01-01T00:00:00Z")).consumed).toBe(2)
    expect(redesignBudget(new Date("2027-08-18T00:00:00Z")).consumed).toBe(1)
    expect(redesignBudget(new Date("2027-08-19T00:00:00Z")).consumed).toBe(0)
  })

  it("blocks on spacing even when the budget has room", () => {
    // Both limbs bind independently. Four slots left is no licence for two changes in a day.
    const b = redesignBudget(new Date("2026-08-19T00:00:00Z"))
    expect(b.remaining).toBeGreaterThan(0)
    expect(b.spacingMet).toBe(false)
    expect(b.redesignPermitted).toBe(false)
    expect(b.blockedBy).toBe("minimum spacing")
    expect(redesignBudget(new Date("2026-08-26T00:00:00Z")).redesignPermitted).toBe(true)
  })

  it("measures spacing against exempt changes too", () => {
    // An exemption excuses a change from the annual count; it does not license two
    // changes in one day. The last ledger entry is exempt, and still sets the clock.
    const last = [...REDESIGN_LEDGER].sort((a, b) => a.on.localeCompare(b.on)).at(-1)!
    expect(last.consumesSlot).toBe(false)
    expect(redesignBudget(new Date("2026-08-19T00:00:00Z")).lastRedesignOn).toBe(last.on)
  })
})
