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

/** The book as it stands under v11.1 targets, parameterised on the bits under test. */
function book(over: Partial<Record<string, number>> = {}): PositionInput[] {
  const a = { VWRA: 57.4, SMH: 10, VFEM: 12, IBIT: 5.6, V: 5, DBMF: 10, MMLP: 0, FWRA: 0, ...over }
  const rows: PositionInput[] = [
    pos("VWRA", a.VWRA!, 57.4, 70),
    pos("SMH", a.SMH!, 10, 18),
    pos("VFEM", a.VFEM!, 12, 18),
    pos("BTC", 0, 5.6, 8),
    pos("IBIT", a.IBIT!, 0, 8),
    pos("V", a.V!, 5, 6),
    pos("DBMF", a.DBMF!, 10, 15),
  ]
  if (a.MMLP! > 0) rows.push(pos("MMLP", a.MMLP!, 0, 8))
  if (a.FWRA! > 0) rows.push(pos("FWRA", a.FWRA!, 0, 70))
  return rows
}

console.log("Contribution routing — behavioural contract check\n")

// ── The regression this file exists for ──────────────────────────────────────
// A retired sleeve still held must never freeze routing. MMLP carries a 0% target, so it
// is governed (not legacy) and is never itself a destination.
console.log("Retired sleeves must not freeze routing")
{
  const withResidual = book({ MMLP: 4, VWRA: 53.4, DBMF: 10 })
  const move = computeNextBestMove(withResidual, 3000)
  ok("a residual MMLP holding still yields a contribution destination", move.ticker !== null,
    `got action "${move.action}" with ticker null`)
  ok("the destination is never the retired sleeve", move.ticker !== "MMLP")
  const plan = computeMarketAwareDca(withResidual, 3000)
  ok("the DCA plan funds something rather than banking the month",
    plan.allocations.some((x) => x.amount > 0), `headline: ${plan.headline}`)
  ok("no allocation is made to the retired sleeve",
    !plan.allocations.some((x) => x.ticker === "MMLP" && x.amount > 0))
}

// ── Accumulation pairs: run-off rows are held, never bought ──────────────────
console.log("\nAccumulation pairs route to the accumulating line")
{
  // Bitcoin: BTC in run-off at zero, IBIT carrying the sleeve and underweight.
  const m = computeNextBestMove(book({ IBIT: 3, VWRA: 60 }), 3000)
  eq("an underweight Bitcoin sleeve routes to IBIT, not the BTC run-off row", m.ticker, "IBIT")
}
{
  // Core: once an FWRA line exists, new core money goes there and never to held VWRA.
  const withFwra = book({ VWRA: 40, FWRA: 5, DBMF: 10, SMH: 10, VFEM: 12, IBIT: 5.6, V: 5 })
  const m = computeNextBestMove(withFwra, 3000)
  eq("core money routes to FWRA when the line exists", m.ticker, "FWRA")
}
{
  // Before any FWRA line exists the core must still be fundable, or the sleeve would be
  // structurally unreachable between its floor and its target.
  const m = computeNextBestMove(book({ VWRA: 50, DBMF: 10, SMH: 10, VFEM: 12, IBIT: 5.6, V: 5 }), 3000)
  ok("the core is still fundable before an FWRA line exists", m.ticker === "VWRA",
    `got ${m.ticker} / ${m.action}`)
}

// ── Hard floors and caps ─────────────────────────────────────────────────────
console.log("\nHard floors and caps behave as the constitution states")
{
  const m = computeNextBestMove(book({ DBMF: 2, VWRA: 65.4 }), 3000)
  eq("a trend sleeve below its 5% floor takes contribution priority", m.ticker, "DBMF")
  ok("and is reported as a floor breach", /hard floor/.test(m.what), m.what)
}
{
  // The sleeve has a floor but no position row yet — the real state of the account today.
  // This must degrade to normal routing, not crash and not return a null destination.
  const noDbmfRow = book().filter((p) => p.ticker !== "DBMF")
  const m = computeNextBestMove(noDbmfRow, 3000)
  ok("a floored sleeve with no position row does not strand routing", m.ticker !== null,
    `got action "${m.action}" with ticker null`)
}
{
  const m = computeNextBestMove(book({ VWRA: 72, DBMF: 5 }), 3000)
  eq("a sleeve above its hard cap pauses rather than sells", m.severity, "critical")
  ok("and the instruction is a pause, never a sale", /^Pause/.test(m.action) && !/sell/i.test(m.action), m.action)
}

// ── The spec's own shape ─────────────────────────────────────────────────────
console.log("\nSpec shape the engine depends on")
eq("every accumulation run-off row exists in the spec",
  ACCUMULATION_PAIRS.filter((x) => !ATLAS_SPEC.funds.some((f) => f.ticker === x.runoff)).map((x) => x.runoff), [])
eq("no accumulating line is itself a spec row (it aggregates into its sleeve)",
  ACCUMULATION_PAIRS.filter((x) => ATLAS_SPEC.funds.some((f) => f.ticker === x.accumulate)).map((x) => x.accumulate), [])

console.log(`\n${"─".repeat(54)}`)
if (failures === 0) { console.log(`  All ${passes} routing checks passed ✓`); process.exit(0) }
else { console.error(`  ${failures} routing check(s) failed, ${passes} passed.`); process.exit(1) }
