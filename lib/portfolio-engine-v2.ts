import type { Constitution, ConstitutionFund } from "@/lib/constitutions"
import type { DcaPlan, NextMove } from "@/lib/next-best-move"
import { economicSleeveTicker, type SleeveScope } from "@/lib/instrument-identity"
import { mandatedSleeveFor } from "@/lib/ratified/divergence"

export interface GovernedPosition {
  ticker: string
  name: string
  color: string
  value: number
  actualPct: number
}

export interface PortfolioDecision {
  move: NextMove
  contribution: DcaPlan
  state: "unfunded" | "transition" | "invested"
  legacyTickers: string[]
}

// Genuinely outside the book: nothing in either constitution governs these, and nothing maps
// them into a sleeve.
//
// VWO, SMH.US and GBTC were on this list under v11 and are NOT any more. §5.6 maps each of
// them into a mandated sleeve as a stand-in, and a vehicle in that map is never legacy — it is
// a divergent member of a governed sleeve, held at original cost basis and NOT sold to force
// compliance. Leaving them here would have been the failure this engine's own legacy branch
// makes worst: it early-returns with NO contribution destination, so routing would have frozen
// on the first run after v1.2 deployed, with three of the five sleeves misread as migration
// remnants.
const LEGACY_ATLAS = new Set(["VT", "QQQM", "SMH_US", "SMH-US", "IB01", "IMID", "IWQU"])
// v11 Article VII: EQAC (and its alternate line EQQQ) and DBMFE are retired to legacy in
// ATLAS ONLY — SBR still governs both, so the retirement set is constitution-scoped.
const ATLAS_RETIRED = new Set(["EQAC", "EQQQ", "DBMFE"])
const legacySetFor = (constitutionId: string) =>
  constitutionId === "atlas-core" ? new Set([...LEGACY_ATLAS, ...ATLAS_RETIRED]) : LEGACY_ATLAS

/**
 * A held row is legacy only if it is on the list AND §5.6 does not map it into a sleeve.
 *
 * The map wins. That ordering is the safeguard: adding a ticker to the legacy list can no
 * longer strand a governed sleeve, because a vehicle the constitution recognises is never
 * reclassified as a migration remnant by a hand-maintained set.
 */
function isLegacyRow(ticker: string, legacySet: ReadonlySet<string>, scope: SleeveScope): boolean {
  const raw = ticker.trim().toUpperCase()
  if (scope === "atlas-core" && mandatedSleeveFor(raw) !== null) return false
  return legacySet.has(raw)
}

function move(severity: NextMove["severity"], ticker: string | null, action: string, what: string, why: string, color = "#38bdf8"): NextMove {
  return { severity, ticker, action, what, why, when: "At the next permitted dealing window.", color }
}

function allocationPlan(c: Constitution, monthly: number, selected: ConstitutionFund | null, note: string): DcaPlan {
  return {
    allocations: c.funds.map((f) => ({
      ticker: f.ticker,
      name: f.name,
      color: f.color,
      amount: selected?.ticker === f.ticker ? monthly : 0,
      standardAmount: Math.round(monthly * f.target / 100),
      tag: selected?.ticker === f.ticker ? "boosted" : "zeroed",
      reason: selected?.ticker === f.ticker ? note : "Not selected by this contribution route.",
    })),
    headline: selected ? `Route this contribution to ${selected.ticker}` : "No contribution instruction",
    marketOverlayActive: false,
    overlayNote: note,
  }
}

export function decidePortfolio(c: Constitution, positions: GovernedPosition[], monthly = c.monthlyContribution): PortfolioDecision {
  const total = positions.reduce((sum, p) => sum + Math.max(0, p.value), 0)
  const approved = new Map(c.funds.map((f) => [f.ticker, f]))
  const scope: SleeveScope = c.id === "atlas-core" ? "atlas-core" : "silicon-brick-road"
  const legacySet = legacySetFor(c.id)
  const legacyTickers = positions.filter((p) => p.value > 0 && isLegacyRow(p.ticker, legacySet, scope)).map((p) => p.ticker)

  if (total <= 0) {
    const core = c.funds[0]
    return {
      state: "unfunded",
      legacyTickers: [],
      move: move("none", core.ticker, `Start with ${core.ticker}`, `Invest the first contribution in ${core.ticker}; do not pretend the target portfolio is already owned.`, `${core.ticker} is the broad core and the account currently holds no securities.`, core.color),
      contribution: allocationPlan(c, monthly, core, "First purchase goes to the broad core."),
    }
  }

  // Held at its standing target but never a contribution destination (currently SBR's A35
  // and IBKR — see lib/sbr-engine.ts's equivalent route(), the actually-wired SBR routing
  // engine; this file has no live callers today but is exercised by scripts/check-portfolio-v2.ts,
  // so it needs the same exclusion to stay behaviorally consistent with it). Defined
  // before the legacy branch because that branch sorts for a destination too.
  const routable = c.funds.filter((f) => !f.contributionsClosed)

  if (legacyTickers.length) {
    return {
      state: "transition",
      legacyTickers,
      move: move("high", null, "Review the migration trades", `Keep ${legacyTickers.join(", ")} visible as legacy positions until their sale executions settle. Replacement purchases begin only from settled proceeds.`, "Historical cost basis and realised gains must remain attached to the original instruments; ticker renaming is prohibited.", "#d6a74f"),
      // Routable only: sorting ALL funds here once sent a contribution to A35 at 0%
      // (furthest underweight in the whole book) even though A35 is contributionsClosed.
      // The same exclusion the normal path applies — see routable below.
      contribution: allocationPlan(c, monthly, routable
        .slice().sort((a,b) => ((positions.filter(p => economicSleeveTicker(p.ticker, scope) === a.ticker).reduce((s,p)=>s+p.actualPct,0))-a.target)-((positions.filter(p => economicSleeveTicker(p.ticker, scope) === b.ticker).reduce((s,p)=>s+p.actualPct,0))-b.target))[0] ?? null, "Migration cash remains unavailable until settlement; ordinary contributions still go to the furthest-underweight approved sleeve."),
    }
  }

  const actual = new Map<string, number>()
  for (const p of positions) {
    const sleeve = economicSleeveTicker(p.ticker, scope)
    if (approved.has(sleeve)) actual.set(sleeve, (actual.get(sleeve) ?? 0) + p.actualPct)
  }
  const hardBreach = routable
    .filter((f) => f.hardCap !== null && (actual.get(f.ticker) ?? 0) >= f.hardCap)
    .sort((a, b) => ((actual.get(b.ticker) ?? 0) - (b.hardCap ?? 100)) - ((actual.get(a.ticker) ?? 0) - (a.hardCap ?? 100)))[0]
  if (hardBreach) {
    const pct = actual.get(hardBreach.ticker) ?? 0
    const breached = new Set(routable.filter(f => f.hardCap !== null && (actual.get(f.ticker) ?? 0) >= f.hardCap).map(f => f.ticker))
    const candidates = routable.filter(f => !breached.has(f.ticker) && (f.hardCap === null || (actual.get(f.ticker) ?? 0) < f.hardCap))
    const core = c.funds[0]
    const destination = candidates.find(f => f.ticker === core.ticker) ??
      candidates.sort((a,b) => ((actual.get(a.ticker) ?? 0)-a.target)-((actual.get(b.ticker) ?? 0)-b.target))[0] ?? null
    return {
      state: "invested",
      legacyTickers: [],
      move: move("critical", hardBreach.ticker, `Pause ${hardBreach.ticker} purchases`, `${hardBreach.ticker} is ${pct.toFixed(1)}%, above its ${hardBreach.hardCap}% hard cap. Document a correction; do not make an automatic market order.`, "Hard limits require review, while new cash is routed away from the breached holding.", hardBreach.color),
      contribution: allocationPlan(c, monthly, destination, destination ? `A hard cap is breached; route new money to ${destination.ticker}.` : "All governed funds are ineligible; bank the contribution pending review."),
    }
  }

  const hardFloor = routable
    .filter((f) => f.floor !== undefined && (actual.get(f.ticker) ?? 0) < f.floor)
    .sort((a, b) => ((actual.get(a.ticker) ?? 0) - (a.floor ?? 0)) - ((actual.get(b.ticker) ?? 0) - (b.floor ?? 0)))[0]
  if (hardFloor) {
    const pct = actual.get(hardFloor.ticker) ?? 0
    return {
      state: "invested", legacyTickers: [],
      move: move("high", hardFloor.ticker, `Restore ${hardFloor.ticker}`, `${hardFloor.ticker} is ${pct.toFixed(1)}%, below its ${hardFloor.floor}% hard floor.`, "The governed multi-factor floor takes priority for new cash.", hardFloor.color),
      contribution: allocationPlan(c, monthly, hardFloor, `Restore the ${hardFloor.floor}% hard floor.`),
    }
  }

  // v11 semantics: the warning level is a WATCH (the combined TARGET itself sits above it
  // by design — SMH 13.1 + VFEM 12.1 = 25.2% vs a 22% watch line), so routing is blocked
  // only above the hard cap. The written rule's "until back at or below 22%" hysteresis
  // needs remembered state a stateless decision pass doesn't have; the conservative
  // stateless reading (pause strictly above hard) is applied instead and documented here.
  const combinedPct = c.combined?.tickers.reduce((sum, ticker) => sum + (actual.get(ticker) ?? 0), 0) ?? 0
  if (c.combined && combinedPct >= c.combined.hard) {
    const excluded = new Set(c.combined.tickers)
    const destination = routable
      .filter(f => !excluded.has(f.ticker) && (f.hardCap === null || (actual.get(f.ticker) ?? 0) < f.hardCap))
      .sort((a,b) => ((actual.get(a.ticker) ?? 0)-a.target)-((actual.get(b.ticker) ?? 0)-b.target))[0] ?? null
    const severity = "critical"
    return {
      state: "invested", legacyTickers: [],
      move: move(severity, destination?.ticker ?? null, `Pause ${c.combined.tickers.join(" and ")} purchases`, `${c.combined.tickers.join(" plus ")} is ${combinedPct.toFixed(1)}%.`, `The combined watch/hard levels are ${c.combined.warning}%/${c.combined.hard}%; route new cash away from both sleeves.`, destination?.color),
      contribution: allocationPlan(c, monthly, destination, destination ? `Combined concentration routes cash to ${destination.ticker}.` : "Bank the contribution pending review."),
    }
  }

  const eligible = routable.filter((f) => (actual.get(f.ticker) ?? 0) < f.rangeHigh)
  const underweight = (eligible.length ? eligible : routable).sort((a, b) => ((actual.get(a.ticker) ?? 0) - a.target) - ((actual.get(b.ticker) ?? 0) - b.target))[0]
  const pct = actual.get(underweight.ticker) ?? 0
  return {
    state: "invested",
    legacyTickers: [],
    move: move(pct < underweight.rangeLow ? "medium" : "none", underweight.ticker, `Route cash to ${underweight.ticker}`, `Direct the next contribution to ${underweight.ticker}.`, `${underweight.ticker} is ${pct.toFixed(1)}% versus its ${underweight.target}% target and is the furthest underweight eligible holding.`, underweight.color),
    contribution: allocationPlan(c, monthly, underweight, "Furthest-underweight eligible holding."),
  }
}
