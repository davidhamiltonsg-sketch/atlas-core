/**
 * Contribution-routing contract check — the engine that decides where real money goes.
 *
 * scripts/check-spec.ts proves the NUMBERS are the constitution's. This proves the
 * BEHAVIOUR those numbers produce is still sane, which is a different question and the one
 * that actually moves cash. It exists because the v11.1 ratification broke routing in a way
 * no number check could see: retiring MMLP removed it from ATLAS_SPEC, which made a held
 * MMLP row "legacy", and the legacy branch of computeNextBestMove returns early with no
 * destination — freezing every contribution while a single residual unit was held.
 *
 * Run:  npx tsx scripts/check-routing.ts   (or: npm run check:routing)
 */
import { computeNextBestMove, computeMarketAwareDca, type PositionInput } from "../lib/next-best-move"
import { ATLAS_SPEC } from "../lib/portfolio-spec"
import { ACCUMULATION_PAIRS } from "../lib/constants"
import { getBitcoinSleeveHardCap } from "../lib/bitcoin-cycle"
import { economicSleeveTicker } from "../lib/instrument-identity"

let failures = 0
let passes = 0
function eq(label: string, actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    console.error(`  ✗  ${label}\n       want: ${JSON.stringify(expected)}\n       got:  ${JSON.stringify(actual)}`)
    failures++
  } else { passes++ }
}
function ok(label: string, cond: boolean, detail = "") {
  if (cond) { passes++ } else { console.error(`  ✗  ${label}${detail ? `\n       ${detail}` : ""}`); failures++ }
}

const pos = (ticker: string, actualPct: number, targetPct: number, hardCapPct: number | null = null): PositionInput => ({
  ticker, name: ticker, color: "#000", value: actualPct * 1000,
  actualPct, targetPct, hardCapPct, toleranceBand: 1.5, latestPrice: 100,
})

/**
 * The book under v1.2 targets, parameterised on the bits under test.
 *
 * MMLP is included at its 4% target — v1.2 RESTORES the sleeve v11.1 had retired — and the
 * second bitcoin trust (ticker BTC) sits at zero unless a test funds it.
 *
 * THE BITCOIN SLEEVE SITS AT 6, NOT AT ITS 8 TARGET. §5.3's bear_risk_off hard cap is 8 — the
 * same number as the target — and the engine re-resolves the cap from the live halving-cycle
 * phase (withDynamicBtcCap) regardless of the 10 written on the row. So a fixture holding IBIT
 * exactly at target is a hard breach ("Pause IBIT") whenever the reference prices in
 * lib/bitcoin-cycle.ts read as a bear, which they did from the 5 December 2026 refresh on.
 * Every check below is about routing, not about the bitcoin cap, so the default book must be
 * clean in all three phases; 6 is inside the 5–8 clamped band and the 5–10 unclamped one.
 *
 * Note what §5.6 does to every assertion below: while the held book diverges from the
 * mandated one, contributions reach only VWRA and IBIT. SMHLN and VFEA appear here so the
 * weights are real, but they are never destinations, and a check that expected them to be
 * would be testing the fixture rather than the constitution.
 */
function book(over: Partial<Record<string, number>> = {}): PositionInput[] {
  const a = { VWRA: 68, SMHLN: 8, VFEA: 14, IBIT: 6, BTC: 0, MMLP: 4, ...over }
  const rows: PositionInput[] = [
    pos("VWRA", a.VWRA!, 66, 75),
    pos("SMHLN", a.SMHLN!, 8, 12),
    pos("VFEA", a.VFEA!, 14, 18),
    pos("BTC", a.BTC!, 8, 10),
    pos("IBIT", a.IBIT!, 0, 10),
  ]
  if (a.MMLP! > 0) rows.push(pos("MMLP", a.MMLP!, 4, 8))
  return rows
}

console.log("Contribution routing — behavioural contract check\n")

// ── The regression this file exists for ──────────────────────────────────────
// A retired sleeve still held must never freeze routing. MMLP carries a 0% target, so it
// is governed (not legacy) and is never itself a destination.
console.log("Held rows outside the target set must not freeze routing")
{
  // The v1.2 shape of the same hazard: three sleeves are held through §5.6 stand-ins that
  // §5.1 does not name. If those read as legacy migration items, the legacy branch returns
  // early with no destination and every contribution freezes on the first run after deploy.
  // Bitcoin sleeve at 6 (4 + 2), not 8 — see book() for why 8 is a breach in a bear phase.
  const standIns = [
    pos("VWRA", 64, 66, 75),
    pos("SMH.US", 8, 8, 12),
    pos("VWO", 14, 14, 18),
    pos("BTC", 4, 8, 10),
    pos("IBIT", 2, 0, 10),
  ]
  const standInMove = computeNextBestMove(standIns, 3000)
  ok("a book held entirely through §5.6 stand-ins still yields a destination",
    standInMove.ticker !== null, `got action "${standInMove.action}" with ticker null`)
  ok("and the destination is an eligible sleeve, not a divergent one",
    standInMove.ticker === null || ["VWRA", "IBIT"].includes(standInMove.ticker), `got ${standInMove.ticker}`)

  const withResidual = book({ MMLP: 4, VWRA: 62 })
  const move = computeNextBestMove(withResidual, 3000)
  ok("a fully-weighted book still yields a contribution destination", move.ticker !== null,
    `got action "${move.action}" with ticker null`)
  // MMLP is mandated but its held vehicle is nothing at all, so §5.6 keeps it ineligible.
  ok("the destination is never an ineligible sleeve", move.ticker !== "MMLP")
  const plan = computeMarketAwareDca(withResidual, 3000)
  ok("the DCA plan funds something rather than banking the month",
    plan.allocations.some((x) => x.amount > 0), `headline: ${plan.headline}`)
  ok("no allocation is made to the retired sleeve",
    !plan.allocations.some((x) => x.ticker === "MMLP" && x.amount > 0))
}

// ── Accumulation pairs: run-off rows are held, never bought ──────────────────
console.log("\nAccumulation pairs route to the accumulating line")
{
  // Bitcoin: the second trust in run-off at zero, IBIT carrying the sleeve and underweight.
  const m = computeNextBestMove(book({ IBIT: 3, VWRA: 71 }), 3000)
  eq("an underweight bitcoin sleeve routes to IBIT, not to a run-off trust", m.ticker, "IBIT")
}
{
  // With the second trust held, the sleeve's weight is BOTH rows — but only IBIT may be
  // bought, and §5.4 says so directly.
  const m = computeNextBestMove(book({ IBIT: 2, BTC: 2, VWRA: 70 }), 3000)
  ok("new bitcoin money never reaches a run-off trust", m.ticker !== "BTC" && m.ticker !== "GBTC", `got ${m.ticker}`)
}
{
  // The core must stay fundable. It is one of only two eligible sleeves under §5.6, so if it
  // were unreachable the app would have almost nowhere to route.
  const m = computeNextBestMove(book({ VWRA: 62, SMHLN: 9, VFEA: 16, MMLP: 7, IBIT: 6 }), 3000)
  ok("the core is fundable when it is the furthest below target", m.ticker === "VWRA",
    `got ${m.ticker} / ${m.action}`)
}

// ── Hard floors and caps ─────────────────────────────────────────────────────
console.log("\nHard floors and caps behave as the constitution states")
{
  const m = computeNextBestMove(book({ IBIT: 2, VWRA: 72 }), 3000)
  eq("the bitcoin sleeve below its 3% floor takes contribution priority", m.ticker, "IBIT")
  ok("and is reported as a floor breach", /hard floor/.test(m.what), m.what)
}
{
  // Under v1.2 a floored sleeve whose held vehicle diverged was ineligible even below its
  // floor — buying more of a vehicle you might be about to migrate away from, BECAUSE you hold
  // too little of it, was the outcome §5.6 existed to prevent. §5.6 resolved in v1.3 (the
  // Principal confirmed the mandated vehicles are held), so every sleeve is eligible again and
  // a floor breach now takes contribution priority exactly like any other sleeve.
  const m = computeNextBestMove(book({ SMHLN: 3, VWRA: 73 }), 3000)
  ok("a floored sleeve is funded now that §5.6 is resolved", m.ticker === "SMHLN", `got ${m.ticker}`)
  ok("and is reported as a floor breach", /hard floor/.test(m.what), m.what)
}
{
  // The mandated sleeve with no position row at all — MMLP today. Must degrade to normal
  // routing, not crash and not return a null destination.
  const noMmlpRow = book().filter((p) => p.ticker !== "MMLP")
  const m = computeNextBestMove(noMmlpRow, 3000)
  ok("a mandated sleeve with no position row does not strand routing", m.ticker !== null,
    `got action "${m.action}" with ticker null`)
}
{
  const m = computeNextBestMove(book({ VWRA: 76, IBIT: 4 }), 3000)
  eq("a sleeve above its hard cap pauses rather than sells", m.severity, "critical")
  ok("and the instruction is a pause, never a sale", /^Pause/.test(m.action) && !/sell/i.test(m.action), m.action)
  eq("and it names the sleeve, not whichever row happened to sort first", m.ticker, "VWRA")
}
{
  // The cap is measured on the SLEEVE, so a breach can be detected through a row that holds
  // nothing. Naming that row produces "Pause BTC" for a trust at 0% while IBIT carries the
  // whole 16% — an instruction that is both wrong and impossible to act on.
  const m = computeNextBestMove(book({ VWRA: 58, IBIT: 16 }), 3000)
  eq("a sleeve breach names a row that actually holds the position", m.ticker, "IBIT")
}
{
  // Pre-trade: a contribution must not itself vault a sleeve through its ceiling. IBIT sits
  // 0.4pp inside the LIVE cap (9.6 against 10 in a normal phase, 7.6 against 8 in a bear) on a
  // 100k book; a 3,000 contribution adds ~2.5pp and takes it through. Derived from the live cap
  // because the engine ignores the 10 on the row and re-resolves it from the cycle phase.
  const liveCap = getBitcoinSleeveHardCap("atlas-core")
  const ibitNearCap = liveCap - 0.4
  const nearCap = [
    pos("VWRA", 76 - liveCap, 66, 75),
    pos("SMHLN", 8, 8, 12),
    pos("VFEA", 14, 14, 18),
    pos("MMLP", 2.4, 4, 8),
    pos("BTC", 0, 8, 10),
    pos("IBIT", ibitNearCap, 0, 10),
  ]
  const m = computeNextBestMove(nearCap, 3000)
  ok("a contribution cannot vault a sleeve through its hard cap", m.ticker !== "IBIT",
    `routed ${m.ticker}: a 3,000 contribution would take the sleeve past its ceiling`)
}

// ── The spec's own shape ─────────────────────────────────────────────────────
console.log("\nSpec shape the engine depends on")
// v1.2 INVERTS the v11 shape of this pair, and the inversion is the whole migration hazard.
// Under v11 the sleeve was keyed on the RUN-OFF row (BTC) and IBIT aggregated into it; under
// §5.4 the sleeve is keyed on the MANDATED row (IBIT) and the trusts aggregate into it. The
// two assertions below are therefore the mirror images of the ones they replace — and if they
// were left as they were, they would have passed only by requiring exactly the wrong shape.
eq("every accumulating line IS a spec row — it is the mandated vehicle",
  ACCUMULATION_PAIRS.filter((x) => !ATLAS_SPEC.funds.some((f) => f.ticker === x.accumulate)).map((x) => x.accumulate), [])
eq("no run-off row is itself a spec row (it aggregates into its sleeve)",
  ACCUMULATION_PAIRS.filter((x) => ATLAS_SPEC.funds.some((f) => f.ticker === x.runoff)).map((x) => x.runoff), [])
// And every run-off row must still resolve INTO a governed sleeve, or its value silently
// leaves the book — the USD 5,353 failure mode.
eq("every run-off row resolves into a governed sleeve",
  ACCUMULATION_PAIRS.filter((x) => economicSleeveTicker(x.runoff, "atlas-core") !== x.accumulate).map((x) => x.runoff), [])

console.log(`\n${"─".repeat(54)}`)
if (failures === 0) { console.log(`  All ${passes} routing checks passed ✓`); process.exit(0) }
else { console.error(`  ${failures} routing check(s) failed, ${passes} passed.`); process.exit(1) }
