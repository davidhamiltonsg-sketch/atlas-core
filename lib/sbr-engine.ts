import type { DcaPlan, DcaAllocation, NextMove } from "@/lib/next-best-move"
import { SILICON_BRICK_ROAD, type Constitution } from "@/lib/constitutions"
import { getBitcoinSleeveHardCap, isBitcoinSleeveTicker } from "@/lib/bitcoin-cycle"

export interface SbrPosition {
  ticker: string; name: string; color: string; value: number; actualPct: number
  targetPct: number; rangeLow: number; rangeHigh: number; hardCap: number | null
  floor?: number; latestPrice: number; hi52: number
  /**
   * Provenance for latestPrice, which is an SGD figure. latestPrice is only
   * meaningful with these three: which currency the quote arrived in, whether
   * it is a live quote or the last snapshot's price, and which FX rate produced
   * the SGD figure. A price without them is how DBMFE's €132.76 quote was read
   * as S$132.76 on 16 Nov 2026. Callers that do not set them must treat
   * latestPrice as snapshot-sourced and unconverted.
   */
  latestPriceCurrency?: string | null
  latestPriceSource?: "live" | "snapshot"
  latestPriceFxRate?: number | null
}
export interface SbrEngineOpts {
  drawdownPct?: number
  // Set by callers that persist pause state: once the combined ceiling has been breached,
  // the pause holds until the combined allocation falls below the resume level (hysteresis).
  previouslyPaused?: boolean
}
export type SbrBranch =
  | { tag: "empty" }
  | { tag: "hard_cap"; fund: SbrPosition; cap: number }
  | { tag: "floor"; fund: SbrPosition; floor: number }
  | { tag: "combined_hard"; combined: number }
  | { tag: "combined_watch"; combined: number }
  | { tag: "underweight"; fund: SbrPosition }
  | { tag: "standard"; fund: SbrPosition }

/**
 * PERFORMANCE card figure — the TRUE return, not the snapshot-to-snapshot change.
 *
 * When cost basis is known for every positive holding, totalUnrealised (portfolio value
 * minus cost basis) is the return that matters — it is what the owner actually gained or
 * lost against what they paid in. Only while cost basis is still missing does the card
 * fall back to valueChange (latest total minus previous total), so it never goes blank.
 * `??` is deliberate: a true return of exactly 0 is a real answer, not a missing one.
 */
export function resolvePerformanceFigure(totalUnrealised: number | null, valueChange: number | null): number | null {
  return totalUnrealised ?? valueChange
}

// Article II Bitcoin sleeve halving-cycle overlay — every one of the four public entry points
// below (sbrRoute, computeSbrNextMove, computeSbrDca, computeSbrHealth) patches ONCE at its
// own boundary and threads the SAME patched array into both route()'s breach detection and
// result()'s eligibleDestination() selection. Patching only inside route() and separately
// re-reading the caller's raw positions inside result() was the earlier design — that let
// destination-selection silently use a stale cap even though the breach check used the live
// one. Patch at the entry point, not inside a helper, so a future entry point can't repeat it.
export function withLiveBitcoinCap(positions: SbrPosition[]): SbrPosition[] {
  return positions.map((p) => (isBitcoinSleeveTicker(p.ticker) ? { ...p, hardCap: getBitcoinSleeveHardCap("silicon-brick-road") } : p))
}

/** Tickers marked contributionsClosed in the constitution (currently A35 and IBKR) — held
 *  at their standing target and weighed normally in NAV/drift, but never a contribution
 *  destination. Centralized here rather than threaded through every SbrPosition-building
 *  call site: the constitution `c` is already load-bearing for every other rule this
 *  engine reads. */
function closedTickers(c: Constitution): Set<string> {
  return new Set(c.funds.filter(f => f.contributionsClosed).map(f => f.ticker))
}

function route(positions: SbrPosition[], totalValue: number, c: Constitution, opts: SbrEngineOpts = {}): SbrBranch {
  if (totalValue <= 0) return { tag: "empty" }
  const closed = closedTickers(c)
  // Routable = everything except contribution-closed funds. A closed fund's own hard cap
  // never fires (there is nothing to pause — no purchase can ever trigger it) and it is
  // never the underweight/standard destination, but it still counts fully in `totalValue`
  // and the combined-ceiling check below (unaffected here since neither A35 nor IBKR is in
  // any combined set today).
  const routable = positions.filter(p => !closed.has(p.ticker))
  // Inclusive (>=/<=) — a fund sitting exactly at its hard cap/floor is already AT the limit
  // Decision-ladder Step 1 names ("above a hard cap or below a required floor" is the
  // constitution's plain-English framing, but "at 8%, stop adding" in the same Article II
  // box is explicit that landing exactly on the number already triggers the stop). Matches
  // evaluateFundLimits (lib/governance-engine.ts) — routing must never send a contribution
  // toward a fund the compliance check already calls a breach.
  const byGap = [...routable].sort((a,b) => (a.actualPct-a.targetPct)-(b.actualPct-b.targetPct))
  const cap = routable.filter(p => p.hardCap !== null && p.actualPct >= p.hardCap).sort((a,b) => (b.actualPct-(b.hardCap??100))-(a.actualPct-(a.hardCap??100)))[0]
  if (cap) return { tag: "hard_cap", fund: cap, cap: cap.hardCap! }
  const floor = routable.filter(p => p.floor !== undefined && p.actualPct <= p.floor).sort((a,b) => (a.actualPct-(a.floor??0))-(b.actualPct-(b.floor??0)))[0]
  if (floor) return { tag: "floor", fund: floor, floor: floor.floor! }
  const combined = positions.filter(p => c.combined?.tickers.includes(p.ticker)).reduce((s,p)=>s+p.actualPct,0)
  // Constitution levels (Article II, derived from each fund's own hard cap — same method as
  // Atlas's combinedTech rule): pause satellites only above the hard ceiling; a prior
  // pause holds until combined falls back below the soft band; crossing the soft band
  // on the way up is an early warning only and never blocks routing. Values live in
  // SBR_SPEC.combined (lib/portfolio-spec.ts) — SILICON_BRICK_ROAD always sets it, so these
  // fallbacks only exist for a hypothetical caller passing a Constitution without one, and
  // must track the current live numbers (24.17/18.14) rather than a stale pre-rescale set —
  // a past drift incident already showed a silent stale fallback can cause exactly that.
  const hard = c.combined?.hard ?? 24.17, warning = c.combined?.warning ?? 18.14, resume = c.combined?.resume ?? 18.14
  if (combined >= hard || (opts.previouslyPaused && combined >= resume)) return { tag: "combined_hard", combined }
  if (combined >= warning) return { tag: "combined_watch", combined }
  const under = byGap.find(p => p.actualPct < p.rangeLow && p.actualPct < p.rangeHigh)
  return under ? { tag: "underweight", fund: under } : { tag: "standard", fund: byGap.find(p=>p.actualPct<p.rangeHigh) ?? byGap[0] }
}

export function sbrRoute(positions: SbrPosition[], totalValue: number, opts: SbrEngineOpts = {}, c: Constitution = SILICON_BRICK_ROAD): SbrBranch {
  return route(withLiveBitcoinCap(positions),totalValue,c,opts)
}

export type SbrLadderStepStatus = "fired" | "watch" | "passed" | "not_evaluated" | "not_reached"

// Maps sbrRoute's real control flow onto SBR's six documented decision-ladder steps
// (SILICON_BRICK_ROAD.decisionLadder). Steps 3 ("Is look-through data stale or a
// concentration trigger active?") and 4 ("Has Dami recorded a real SGD use, amount and
// date?") are never checked by route() — it only evaluates hard cap/floor, the combined
// ceiling, then underweight/standard — so they can never be honestly marked "passed";
// they get "not_evaluated" whenever the ladder gets past step 2 without stopping.
export function sbrLadderStatuses(tag: SbrBranch["tag"]): Record<number, SbrLadderStepStatus> {
  const base: Record<number, SbrLadderStepStatus> = { 1: "not_reached", 2: "not_reached", 3: "not_evaluated", 4: "not_evaluated", 5: "not_reached", 6: "not_reached" }
  if (tag === "hard_cap" || tag === "floor") return { ...base, 1: "fired" }
  if (tag === "combined_hard") return { ...base, 1: "passed", 2: "fired" }
  // A watch-level combined reading is an early-warning note, not a pause — must never
  // borrow step 2's "pause both satellites" language (that state genuinely does not pause).
  if (tag === "combined_watch") return { ...base, 1: "passed", 2: "watch" }
  if (tag === "underweight") return { ...base, 1: "passed", 2: "passed", 5: "fired" }
  // "standard" | "empty" — the underweight check (step 5's real logic) ran and found
  // nothing, so step 5 is honestly "passed" before falling to step 6's on-mandate case.
  return { ...base, 1: "passed", 2: "passed", 5: "passed", 6: "fired" }
}

function eligibleDestination(positions: SbrPosition[], excluded: Set<string>, c: Constitution): SbrPosition | null {
  const closed = closedTickers(c)
  return [...positions]
    .filter(p => !excluded.has(p.ticker) && !closed.has(p.ticker) && (p.hardCap === null || p.actualPct < p.hardCap))
    .sort((a,b) => (a.actualPct-a.targetPct)-(b.actualPct-b.targetPct))[0] ?? null
}

function result(branch: SbrBranch, c: Constitution, positions: SbrPosition[]): { move: NextMove; selected: string | null } {
  const core=c.funds[0], combined=c.combined
  if(branch.tag==="empty") return { selected:core.ticker, move:{severity:"none",ticker:core.ticker,action:`Start with ${core.ticker}`,what:`Invest the first contribution in ${core.ticker}.`,why:"SBR currently holds no securities; the global core is the first building block.",when:"At the next permitted dealing window.",color:core.color} }
  if(branch.tag==="hard_cap") { const destination=eligibleDestination(positions,new Set([branch.fund.ticker]),c); return { selected:destination?.ticker??null, move:{severity:"critical",ticker:branch.fund.ticker,action:`Pause ${branch.fund.ticker}`,what:`${branch.fund.ticker} is ${branch.fund.actualPct.toFixed(1)}%, above its ${branch.cap}% hard cap.`,why:destination?`Document the correction and route new cash to ${destination.ticker}; no automatic sale is created.`:"No governed fund is currently eligible for new cash; bank the contribution pending review.",when:"Before the next contribution.",color:branch.fund.color} } }
  if(branch.tag==="floor") return { selected:branch.fund.ticker, move:{severity:"high",ticker:branch.fund.ticker,action:`Restore ${branch.fund.ticker}`,what:`${branch.fund.ticker} is ${branch.fund.actualPct.toFixed(1)}%, below its ${branch.floor}% hard floor.`,why:"The documented reserve floor takes priority for new cash.",when:"At the next permitted dealing window.",color:branch.fund.color} }
  if(branch.tag==="combined_hard") { const destination=eligibleDestination(positions,new Set(combined?.tickers??[]),c); return { selected:destination?.ticker??null, move:{severity:"critical",ticker:destination?.ticker??core.ticker,action:"Pause growth satellites",what:`${combined?.label??"The growth satellites"} total ${branch.combined.toFixed(1)}%, above the ${combined?.hard}% ceiling. ${destination?`Route new cash to ${destination.ticker}.`:"Bank new cash pending review."}`,why:`Overlapping growth exposure is governed as one risk; the pause holds until the combined allocation falls below the ${combined?.resume}% resume level.`,when:`Until the combined allocation is below ${combined?.resume}%.`,color:destination?.color??core.color} } }
  if(branch.tag==="combined_watch") { const destination=eligibleDestination(positions,new Set(),c); return { selected:destination?.ticker??null, move:{severity:"medium",ticker:destination?.ticker??core.ticker,action:destination?`Route cash to ${destination.ticker}`:"Bank this contribution",what:`${combined?.label??"The growth satellites"} total ${branch.combined.toFixed(1)}%, above the ${combined?.warning}% watch level. Contributions continue as normal${destination?` — new cash goes to ${destination.ticker}`:""}.`,why:`The watch level is an early warning only; a pause begins above ${combined?.hard}%.`,when:"At the next permitted dealing window.",color:destination?.color??core.color} } }
  return { selected:branch.fund.ticker, move:{severity:branch.tag==="underweight"?"medium":"none",ticker:branch.fund.ticker,action:`Route cash to ${branch.fund.ticker}`,what:`Direct the next contribution to ${branch.fund.ticker}.`,why:`It is ${branch.fund.actualPct.toFixed(1)}% versus its ${branch.fund.targetPct}% target and is the furthest-underweight eligible holding.`,when:"At the next permitted dealing window.",color:branch.fund.color} }
}

export function computeSbrNextMove(positions:SbrPosition[],totalValue:number,opts:SbrEngineOpts={},c:Constitution=SILICON_BRICK_ROAD):NextMove {
  const live=withLiveBitcoinCap(positions)
  return result(route(live,totalValue,c,opts),c,live).move
}

export function computeSbrDca(positions:SbrPosition[],monthly:number,opts:SbrEngineOpts={},c:Constitution=SILICON_BRICK_ROAD):DcaPlan {
  const live=withLiveBitcoinCap(positions)
  const {selected,move}=result(route(live,live.reduce((s,p)=>s+p.value,0),c,opts),c,live)
  const allocations=c.funds.map<DcaAllocation>(f=>({ticker:f.ticker,name:f.name,color:f.color,amount:f.ticker===selected?monthly:0,standardAmount:Math.round(monthly*f.target/100),tag:f.ticker===selected?"boosted":"zeroed",reason:f.ticker===selected?move.why:"Not selected by the contribution-first rule."}))
  return {allocations,headline:selected?`Route this contribution to ${selected}`:"Bank this contribution pending review",marketOverlayActive:move.severity==="critical",overlayNote:move.why}
}

export interface SbrHealth { overall:number; overallLabel:"Good standing"|"Review recommended"|"Action required"; governance:number; risk:number; allocation:number; contribution:number; behavioural:number; liquidity:number; documentation:number }
export function computeSbrHealth(positions:SbrPosition[],totalValue:number,snapshotAgeDays:number,c:Constitution=SILICON_BRICK_ROAD,externalLiquidityVerified=false):SbrHealth {
  if(totalValue<=0) return {overall:0,overallLabel:"Action required",governance:0,risk:0,allocation:0,contribution:0,behavioural:0,liquidity:0,documentation:0}
  const b=route(withLiveBitcoinCap(positions),totalValue,c), breach=b.tag==="hard_cap"||b.tag==="floor"||b.tag==="combined_hard", watch=b.tag==="combined_watch"||b.tag==="underweight"
  const governance=breach?35:watch?75:100, risk=breach?25:watch?70:100
  const allocation=Math.max(0,100-positions.reduce((s,p)=>s+Math.min(20,Math.abs(p.actualPct-p.targetPct)*4),0))
  const freshness=snapshotAgeDays<=7?100:snapshotAgeDays<=35?75:snapshotAgeDays<=95?45:10
  // DBMFE diversifies market risk; it is not the owner's external emergency reserve.
  const liquidity=externalLiquidityVerified ? 100 : 0
  const overall=Math.round(governance*.25+risk*.20+allocation*.15+freshness*.20+100*.10+liquidity*.10)
  return {overall,overallLabel:overall>=80?"Good standing":overall>=60?"Review recommended":"Action required",governance,risk,allocation,contribution:freshness,behavioural:100,liquidity,documentation:freshness}
}

export interface AccrualBalance { [ticker:string]:number }
export interface ShareBuyInstruction { ticker:string; sharesToBuy:number; lotSize:number; costSgd:number; carryForward:number; priceSgd:number }
export interface WholeSharBuyResult { instructions:ShareBuyInstruction[]; totalDeployed:number; totalCarried:number; note:string|null }
/**
 * NOTE (16 Nov 2026): `prices` here MUST be SGD per-unit prices — the field is
 * literally named priceSgd. A native-currency quote (e.g. DBMFE's €132.76) fed
 * in raw buys ~1.42× too many units. Convert first via lib/sbr-currency's
 * toSgdPrice() with the live EUR/SGD rate, or derive the SGD unit price from
 * the snapshot (value / units) as lib/next-move-plan.ts does. This function has
 * no callers today; anyone wiring it up must pass converted prices.
 */
export function computeWholeShareBuy(plan:DcaPlan,prices:Record<string,number>,accrual:AccrualBalance={},commissionSgd=0,c:Constitution=SILICON_BRICK_ROAD):WholeSharBuyResult {
  const closed=closedTickers(c)
  const instructions:ShareBuyInstruction[]=[]; let totalDeployed=0,totalCarried=0; let commissionRemaining=Math.max(0,commissionSgd)
  for(const a of plan.allocations){
    // A contribution-closed ticker (A35, IBKR) never converts cash into shares here, even a stale
    // accrual balance left over from before it was closed — its own leftover carries forward
    // untouched rather than being spent on more of a fund routing is never allowed to buy.
    if(closed.has(a.ticker)){ const carry=accrual[a.ticker]??0; instructions.push({ticker:a.ticker,sharesToBuy:0,lotSize:1,costSgd:0,carryForward:carry,priceSgd:prices[a.ticker]??0}); totalCarried+=carry; continue }
    // Commission is drawn from this allocation's own cash (amount + accrual) first, and
    // only what it actually covers is consumed — zeroing the remainder unconditionally
    // (as this previously did once amount > 0) let a commission larger than the first
    // allocation silently vanish instead of carrying to the next one, so deployed +
    // carried came up short of the cash that went in.
    const gross = Math.max(0, a.amount + (accrual[a.ticker] ?? 0))
    const deducted = Math.min(commissionRemaining, gross)
    commissionRemaining -= deducted
    const available = gross - deducted
    const price = prices[a.ticker] ?? 0
    const shares = price > 0 ? Math.floor(available / price) : 0
    const cost = shares * price
    const carry = available - cost
    instructions.push({ ticker: a.ticker, sharesToBuy: shares, lotSize: 1, costSgd: cost, carryForward: carry, priceSgd: price })
    totalDeployed += cost
    totalCarried += carry
  }
  return {instructions,totalDeployed,totalCarried,note:totalCarried>0?`SGD ${totalCarried.toFixed(2)} remains in the SBR DCA cash bank for a future whole-share purchase.`:null}
}
