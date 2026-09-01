import {
  COMBINED_TECH_RULE,
  BITCOIN_TICKERS,
  BITCOIN_SLEEVE_TARGET_PCT,
  BITCOIN_RUNOFF_TICKERS,
  BITCOIN_ACCUMULATION_TICKER,
  ACCUMULATION_PAIRS,
  applyBitcoinSleeve,
  applyEconomicSleeves,
} from "@/lib/constants"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import { economicSleeveTicker, GOVERNED_LINE_ALIASES } from "@/lib/instrument-identity"
import { getBitcoinSleeveHardCap, isBitcoinSleeveTicker } from "@/lib/bitcoin-cycle"
import { divergenceState, mandatedSleeveFor } from "@/lib/ratified/divergence"

export type Severity = "critical" | "high" | "medium" | "low" | "none"
export interface LiveMarketPos { price: number; lo52: number; hi52: number; histVolPct?: number }
export type EngineMarket = Record<string, LiveMarketPos>
export interface EngineOptions {
  market?: EngineMarket
  lookThroughBreach?: { label: string; pct: number; hard: number; trimTicker: string | null }
  portfolioDrawdownPct?: number
  drawdownDays?: number
}
export interface PositionInput {
  ticker: string; name: string; color: string; value: number; actualPct: number
  targetPct: number; hardCapPct: number | null; toleranceBand: number; latestPrice: number
}
export interface NextMove {
  severity: Severity; ticker: string | null; action: string; what: string; why: string; when: string; color: string
}
export interface DcaAllocation {
  ticker: string; name: string; color: string; amount: number; standardAmount: number
  tag: "standard" | "boosted" | "zeroed" | "skipped"; reason: string
}
export interface DcaPlan { allocations: DcaAllocation[]; headline: string; marketOverlayActive: boolean; overlayNote: string | null }

export { BITCOIN_TICKERS, BITCOIN_SLEEVE_TARGET_PCT, BITCOIN_RUNOFF_TICKERS, BITCOIN_ACCUMULATION_TICKER, applyBitcoinSleeve, applyEconomicSleeves }

// Article II Bitcoin sleeve halving-cycle overlay — every consumer of this shared engine
// (computeMarketAwareDca, computeNextBestMove, lib/ladder.ts's computeLadder via the latter,
// and any report/dashboard building its own PositionInput[] display rows) patches the
// incoming positions through this, so no surface can ever disagree with the compliance
// page's live cap (lib/governance-engine.ts).
export function withDynamicBtcCap(positions: PositionInput[]): PositionInput[] {
  const liveCap = getBitcoinSleeveHardCap("atlas-core")
  return positions.map((p) => (isBitcoinSleeveTicker(p.ticker) ? { ...p, hardCapPct: liveCap } : p))
}

const governed = new Set(ATLAS_SPEC.funds.map((f) => f.ticker))
const core = "VWRA"
// Hard floors (constitution priority 3): a sleeve below its floor receives all new money
// until the floor is restored — v11 floors: VWRA 55%, SMH 8%, VFEM 6%, BTC 2%.
const floors = new Map(ATLAS_SPEC.funds.filter((f) => f.hardFloor != null).map((f) => [f.ticker, f.hardFloor as number]))
// A governed position's ECONOMIC exposure — its own weight plus every alternate line of
// the same instrument (SMH + SEMI, BTC + IBIT + GBTC; EQAC + EQQQ while legacy rows persist). Floors, caps and the
// combined ceiling judge this, not the single row, so a second exchange line of the same
// ISIN can never read as "underweight" or "over target" on its own.
function sleevePct(positions: PositionInput[], governedTicker: string) {
  return positions.filter((p) => economicSleeveTicker(p.ticker, "atlas-core") === governedTicker).reduce((s, p) => s + p.actualPct, 0)
}
function exposurePct(positions: PositionInput[], p: PositionInput) {
  const sleeve = economicSleeveTicker(p.ticker, "atlas-core")
  return governed.has(sleeve) ? sleevePct(positions, sleeve) : p.actualPct
}
/**
 * The sleeve's TOTAL target. applyBitcoinSleeve splits the 5.6% Bitcoin target across the
 * run-off row (target = its own weight) and the accumulation row (target = the remainder),
 * so summing the sleeve's rows recovers the sleeve total. Comparing a row's own target
 * against the sleeve's combined exposure would double-count BTC's weight.
 */
function sleeveTargetPct(positions: PositionInput[], p: PositionInput) {
  const sleeve = economicSleeveTicker(p.ticker, "atlas-core")
  if (!governed.has(sleeve)) return p.targetPct
  return positions.filter((q) => economicSleeveTicker(q.ticker, "atlas-core") === sleeve).reduce((s, q) => s + q.targetPct, 0)
}
/**
 * Rows new money may actually be routed to. Two sleeves migrate by accumulation: BTC is in
 * run-off and closed to buys while IBIT accumulates, and (v11.1 Art. III) VWRA is held but
 * closed to buys while FWRA accumulates. Alternate exchange lines (SMGB/EQQQ/DBMG) and
 * genuine legacy (GBTC, VWO) are never buy targets, even though the alias lines do count
 * toward their sleeve's exposure.
 */
function isBuyable(positions: PositionInput[], p: PositionInput) {
  if (ACCUMULATION_PAIRS.some((x) => x.accumulate === p.ticker)) return true
  // Fall back to the run-off row only when no accumulation line exists at all — the sleeve
  // transform is a no-op in that case, so the run-off row still legitimately carries the
  // sleeve target and closing it to buys would strand the sleeve with nowhere to fund.
  const pair = ACCUMULATION_PAIRS.find((x) => x.runoff === p.ticker)
  if (pair) return !positions.some((q) => q.ticker === pair.accumulate)
  return governed.has(p.ticker)
}
/** The row that should receive money when a governed SLEEVE needs funding. */
function buyRowFor(positions: PositionInput[], sleeve: string): PositionInput | null {
  const pair = ACCUMULATION_PAIRS.find((x) => x.runoff === sleeve)
  if (pair) {
    return positions.find((p) => p.ticker === pair.accumulate)
      ?? positions.find((p) => p.ticker === pair.runoff) ?? null
  }
  return positions.find((p) => p.ticker === sleeve) ?? null
}
function techPct(positions: PositionInput[]) {
  return positions
    .filter((p) => (COMBINED_TECH_RULE.tickers as readonly string[]).includes(economicSleeveTicker(p.ticker, "atlas-core")))
    .reduce((s, p) => s + p.actualPct, 0)
}
/**
 * A sleeve below its hard floor, paired with the row that can actually be bought. Keyed off
 * the FLOOR MAP rather than the position rows so a floor can never be missed because its
 * sleeve's canonical row is empty (the Bitcoin case: the 2% floor is measured on BTC+IBIT,
 * but only IBIT can receive the money).
 */
function belowFloor(positions: PositionInput[]) {
  // §5.6 binds here too. Floor routing outranks the combined-ceiling pause in the
  // constitution's own priority order, but it does NOT outrank the eligibility restriction:
  // a sleeve whose held vehicle diverges from the mandate cannot receive money for any
  // reason, including being below its floor. The alternative — buying more of a vehicle you
  // may be about to migrate away from, BECAUSE you hold too little of it — is precisely the
  // outcome §5.6 exists to prevent. A divergent sleeve below its floor is a real defect that
  // the divergence panel reports and that the 1 December decision resolves; it is not
  // something a contribution may quietly fix.
  const eligibleSleeves = new Set(divergenceState().contributionEligibleSleeves)
  return [...floors.entries()]
    .filter(([sleeve]) => eligibleSleeves.has(sleeve))
    .map(([sleeve, floor]) => ({ sleeve, floor, pct: sleevePct(positions, sleeve), row: buyRowFor(positions, sleeve) }))
    .filter((c): c is typeof c & { row: PositionInput } => c.row !== null && c.pct < c.floor)
    .filter((c) => c.row.hardCapPct === null || c.pct < c.row.hardCapPct)
    .sort((a, b) => (a.pct - a.floor) - (b.pct - b.floor))[0] ?? null
}
/**
 * The weight a sleeve would carry AFTER a contribution of `amount` lands in it.
 *
 * Both numerator and denominator move: the money is added to the sleeve AND to the portfolio.
 * Checking the pre-trade weight instead lets a single contribution take a sleeve from
 * comfortably inside its band to above its ceiling in one step — a breach the routing itself
 * caused, which is the defect in every cap check that only asks "is it over now?".
 */
function pctAfterContribution(positions: PositionInput[], p: PositionInput, amount: number): number {
  const total = positions.reduce((s, q) => s + Math.max(0, q.value), 0)
  if (total + amount <= 0) return 0
  const sleeve = economicSleeveTicker(p.ticker, "atlas-core")
  const sleeveValue = positions
    .filter((q) => economicSleeveTicker(q.ticker, "atlas-core") === sleeve)
    .reduce((s, q) => s + Math.max(0, q.value), 0)
  return ((sleeveValue + amount) / (total + amount)) * 100
}

function selectedHolding(positions: PositionInput[], opts: EngineOptions = {}, contribution = 0) {
  // §5.6 — while the mandated book and the held book differ, new money reaches only the
  // sleeves whose held vehicle matches the mandate. Read once, at the top, because it gates
  // the floor branch as well as the deficit ranking below.
  const divergence = divergenceState()
  const combined = techPct(positions)
  // v11: pausing at the soft/watch level would deadlock routing (combined target 25.2%
  // exceeds the 22% watch line by design) — additions pause only at the hard ceiling.
  const techPaused = combined >= COMBINED_TECH_RULE.hardCeiling
  // Floor routing outranks the combined-ceiling pause in the constitution's priority order.
  const floorFund = belowFloor(positions)
  if (floorFund) return { selected: floorFund.row, techPaused, combined, floorRouted: true, floor: floorFund, divergence }
  // The v11 "VWO's settled proceeds route to VFEM first" rule is GONE, and its removal is the
  // point rather than a simplification. Under v11 a held VWO row meant an exit was pending and
  // the EM sleeve was about to be out of the market. Under §5.6 VWO IS the emerging-markets
  // sleeve's held vehicle — a divergent stand-in, explicitly not sold to force compliance — so
  // treating it as a pending exit would have fabricated a migration nobody has decided on, and
  // would have front-run a decision that is due 1 December 2026 and is the owner's to make.

  // Eligibility and ranking both judge the SLEEVE, so the Bitcoin sleeve is reachable through
  // its accumulation row instead of being structurally unfundable between floor and target.
  // A look-through hard breach names the sleeve to stop feeding; excluding it here is what
  // makes the breach actually change routing rather than only raising an alert.
  const trimSleeve = opts.lookThroughBreach?.trimTicker
    ? economicSleeveTicker(opts.lookThroughBreach.trimTicker, "atlas-core")
    : null
  // Once the decision is overdue this set is EMPTY: contributions stop, they do not route
  // elsewhere.
  const eligibleSleeves = new Set(divergence.contributionEligibleSleeves)

  const eligible = positions
    .filter((p) => isBuyable(positions, p) && sleeveTargetPct(positions, p) > 0)
    .filter((p) => eligibleSleeves.has(economicSleeveTicker(p.ticker, "atlas-core")))
    .filter((p) => trimSleeve === null || economicSleeveTicker(p.ticker, "atlas-core") !== trimSleeve)
    .filter((p) => !(techPaused && (COMBINED_TECH_RULE.tickers as readonly string[]).includes(economicSleeveTicker(p.ticker, "atlas-core"))))
    .filter((p) => p.hardCapPct === null || exposurePct(positions, p) < p.hardCapPct)
    // Pre-trade: the contribution must not itself vault the sleeve through its ceiling.
    .filter((p) => p.hardCapPct === null || contribution <= 0 || pctAfterContribution(positions, p, contribution) < p.hardCapPct)
    .sort((a, b) => (exposurePct(positions, a) - sleeveTargetPct(positions, a)) - (exposurePct(positions, b) - sleeveTargetPct(positions, b)))

  // No fallback to the core when §5.6 has paused contributions or filtered everything out.
  // The v11 code fell back to VWRA unconditionally, which would quietly resume routing into
  // the core on the very day the constitution says contributions stop.
  const fallback = divergence.contributionsPaused
    ? null
    : positions.find((p) => p.ticker === core && eligibleSleeves.has(core)) ?? null
  return { selected: eligible[0] ?? fallback, techPaused, combined, floorRouted: false, floor: null, divergence }
}

export function computeMarketAwareDca(raw: PositionInput[], monthlyAmount: number, opts: EngineOptions = {}): DcaPlan {
  // Atlas-only engine: every sleeve name it reasons about (SMHLN, IBIT, COMBINED_TECH_RULE)
  // comes from ATLAS_SPEC. SBR routes through lib/portfolio-engine-v2, which takes its scope.
  const positions = withDynamicBtcCap(applyEconomicSleeves(raw, "atlas-core"))
  // The options argument was previously accepted and discarded, so a live look-through hard
  // breach could not stop this planner routing MORE money into the very sleeve driving it.
  const { selected, techPaused, floorRouted, floor } = selectedHolding(positions, opts, monthlyAmount)
  const allocations = positions.map<DcaAllocation>((p) => ({
    ticker: p.ticker, name: p.name, color: p.color,
    amount: selected?.ticker === p.ticker ? monthlyAmount : 0,
    standardAmount: Math.round(monthlyAmount * p.targetPct / 100),
    tag: selected?.ticker === p.ticker ? "boosted" : "zeroed",
    reason: selected?.ticker === p.ticker
      ? (floorRouted && floor
          // Name the SLEEVE that breached and the ROW being bought — for Bitcoin these differ.
          ? `The ${floor.sleeve} sleeve is ${floor.pct.toFixed(1)}%, below its ${floor.floor}% hard floor — all new money routes to ${p.ticker} until the floor is restored.`
          : `${p.ticker} is the furthest-underweight eligible constitutional holding.`)
      : "Not selected by the contribution-first rule.",
  }))
  return {
    allocations,
    headline: selected ? `Route this contribution to ${selected.ticker}` : "Hold contribution in the DCA cash bank",
    marketOverlayActive: techPaused,
    overlayNote: techPaused ? `${COMBINED_TECH_RULE.tickers.join(" and ")} additions are paused at the ${COMBINED_TECH_RULE.hardCeiling}% combined hard ceiling.` : "Contribution-first rebalancing; no price forecast used.",
  }
}

export function computeNextBestMove(raw: PositionInput[], monthlyAmount: number, opts: EngineOptions = {}): NextMove {
  const positions = withDynamicBtcCap(applyEconomicSleeves(raw, "atlas-core"))
  if (!positions.some((p) => p.value > 0)) return { severity:"none",ticker:core,action:"Start with VWRA",what:"Invest the first contribution in VWRA.",why:"VWRA is the broad global core.",when:"At the next permitted dealing window.",color:"#7c3aed" }
  // Constitution priority order: 1) sleeve hard caps, 2) look-through hard limits,
  // 3) hard-floor routing, 4) combined satellite ceiling, then standard routing.
  // Caps judge the economic sleeve (row + alternate lines of the same instrument).
  // Ranked by how far past its cap the sleeve sits, then by the row's OWN weight. The second
  // key matters: caps are measured on the sleeve, so a breach is visible through every row in
  // it — including one holding nothing. Without it the engine could name a run-off trust at
  // 0% and emit "Pause BTC" while IBIT carried the entire breaching position, an instruction
  // that is both wrong and impossible to act on.
  const hard = positions
    .filter((p) => p.hardCapPct !== null && exposurePct(positions, p) >= p.hardCapPct)
    .sort((a,b)=>((exposurePct(positions,b)-(b.hardCapPct??100))-(exposurePct(positions,a)-(a.hardCapPct??100))) || (b.actualPct - a.actualPct))[0]
  if (hard) return { severity:"critical",ticker:hard.ticker,action:`Pause ${hard.ticker}`,what:`${hard.ticker} is ${exposurePct(positions, hard).toFixed(1)}%, above its ${hard.hardCapPct}% hard cap.`,why:"Hard caps require a documented correction; no automatic market order is created.",when:"At the next permitted review.",color:hard.color }
  if (opts.lookThroughBreach) {
    const b=opts.lookThroughBreach, ticker=b.trimTicker ?? COMBINED_TECH_RULE.tickers[0] ?? "VWRA"
    return { severity:"critical",ticker,action:`Pause ${ticker}`,what:`Refresh sources and correct ${b.label}, now ${b.pct.toFixed(1)}% versus its ${b.hard}% hard review level.`,why:"Look-through concentration overrides ticker-level comfort.",when:"Document the correction before trading.",color:"#ef4444" }
  }
  const floorFund = belowFloor(positions)
  if (floorFund) return { severity:"high",ticker:floorFund.row.ticker,action:`Route all new money to ${floorFund.row.ticker}`,what:`The ${floorFund.sleeve} sleeve is ${floorFund.pct.toFixed(1)}%, below its ${floorFund.floor}% hard floor.`,why:"A sleeve below its hard floor takes priority for every new contribution until the floor is restored.",when:"At the next permitted dealing window.",color:floorFund.row.color }
  const combined=techPct(positions)
  if (combined >= COMBINED_TECH_RULE.hardCeiling) return { severity:"critical",ticker:COMBINED_TECH_RULE.tickers[0] ?? null,action:"Pause growth satellites",what:`${COMBINED_TECH_RULE.tickers.join(" plus ")} is ${combined.toFixed(1)}%, above the ${COMBINED_TECH_RULE.hardCeiling}% cap.`,why:"Overlapping technology exposure is governed as one risk.",when:"Route new cash to an eligible core holding.",color:"#ef4444" }
  // Genuinely-legacy = a DIFFERENT instrument outside the plan (VT, QQQM, …).
  //
  // This is the branch that returns with NO contribution destination, so what it classifies
  // decides whether routing works at all. Two things are NOT legacy: an alternate exchange
  // line of a governed instrument (EQQQ/SMGB — same ISIN), and a §5.6 stand-in. On the first
  // run after v1.2 the held book is NASDAQ SMH, VWO and a second bitcoin trust — none of them
  // named in §5.1 — so classifying by "not in the spec's ticker list" would have frozen
  // contribution routing on day one with three sleeves misread as migration remnants.
  const legacy=positions.filter((p)=>p.value>0 && !governed.has(p.ticker) && mandatedSleeveFor(p.ticker)===null && !GOVERNED_LINE_ALIASES[p.ticker])
  if (legacy.length) return { severity:"high",ticker:null,action:"Complete legacy migration",what:`Keep ${legacy.map(p=>p.ticker).join(", ")} visible until sale executions settle.`,why:"History and cost basis must remain attached to the original instruments.",when:"Replacement buys use settled proceeds only.",color:"#d6a74f" }
  const {selected,techPaused,divergence}=selectedHolding(positions,opts,monthlyAmount)
  if (divergence.contributionsPaused) return { severity:"critical",ticker:null,action:"Contributions are paused",what:`The §5.6 decision was due ${divergence.deadline} and has not been logged.`,why:"An overdue §5.6 decision is a Red defect: contributions stop until it is resolved. They do not route elsewhere.",when:"Log the decision — migrate the book to §5.1, or amend §5.1 with evidence.",color:"#ef4444" }
  if (!selected) return { severity:"none",ticker:null,action:"Hold course",what:"No eligible contribution route is available.",why:`Contributions reach only ${divergence.contributionEligibleSleeves.join(" and ")} while §5.6 holds, and every eligible sleeve is at or above its ceiling. The DCA cash bank carries forward.`,when:"Review next month.",color:"#64748b" }
  // Report the sleeve's position, not the row's — otherwise the Bitcoin sleeve reads as its
  // accumulation row alone and understates how far the combined exposure sits from target.
  const sleeveNow=exposurePct(positions,selected), sleeveTarget=sleeveTargetPct(positions,selected)
  const sleeveLabel=economicSleeveTicker(selected.ticker, "atlas-core")
  const gap=sleeveNow-sleeveTarget
  return { severity:gap < -selected.toleranceBand ? "medium" : "none",ticker:selected.ticker,action:`Route cash to ${selected.ticker}`,what:`Direct the next contribution to ${selected.ticker}.`,why:`${sleeveLabel} is ${sleeveNow.toFixed(1)}% versus its ${sleeveTarget.toFixed(1)}% target.${techPaused?` ${COMBINED_TECH_RULE.tickers.join(" and ")} are paused by their combined hard ceiling.`:""}`,when:"At the next permitted dealing window.",color:selected.color }
}
