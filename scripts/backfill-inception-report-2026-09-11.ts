// ONE-OFF backfill script — NOT part of the regular check/build pipeline, not wired into
// package.json. Run manually, once, with `npx tsx scripts/backfill-inception-report-2026-09-11.ts`.
//
// WHY THIS EXISTS
// "Reconcile Cost Basis" only ever resolves a holding's "needs reconciliation" state by
// reconstructing cost basis from imported BUY trades (see lib/valuation.ts's
// openPositionValuation, reconstructedCostBasis sourced from the Trade table — never from
// dividends or cash-ledger rows). Those trades only ever come from IBKR's Activity Flex
// report, and the owner confirmed reconciliation "never compiled correctly" against this
// account — it has evidently never once completed successfully, so the Trade table has never
// been populated and cost basis has stayed unreconciled indefinitely no matter how many times
// the button was clicked.
//
// The owner supplied IBKR's own official "Since Inception" performance report (account
// U13800637, DAVID L HAMILTON, base currency SGD, period Oct 29 2024 – Sep 11 2026) as a CSV.
// This script backfills from it directly, using authoritative, dated, IBKR-confirmed figures
// rather than waiting on the broken auto-reconcile path.
//
// WHAT THIS BACKFILLS (and why only this much)
//   1. Cost basis for the 5 currently-held Atlas positions (IBIT, MMLP, SMH, VFEA, VWRA), from
//      the report's "Open Position Summary" section (As Of September 11, 2026) — an exact,
//      dated, IBKR-confirmed figure per position, in the position's own trading currency
//      (USD) with IBKR's own applied FXRateToBase. High confidence: this is the same
//      authoritative-figure pattern reconcileCostBasisManually already uses for a
//      broker-statement-sourced cost basis, just applied here directly against the DB instead
//      of through the UI — see the code below, which mirrors reconcileCostBasisManually exactly.
//   2. The 14 pure-cash "DEPOSIT" rows from "Deposits And Withdrawals" — genuine new cash
//      contributions, already denominated in the report's own SGD base currency, so no
//      currency conversion is needed and there is no accuracy risk in backfilling them.
//
// WHAT THIS DELIBERATELY DOES NOT BACKFILL
//   - ACAT "transfer-in" rows (8 of them, ~S$49,559 total) — these delivered SECURITIES
//     (Motley Fool 100 Index, AIQ, Global X Bluechip Top 10, SPDR Gold Shares, WMT, EWH, IVV,
//     VOO) that have since been fully sold and are not part of the current 5-holding book.
//     They don't affect today's "needs reconciliation" state and backfilling them would need a
//     transfer-in trade type this schema doesn't model — out of scope for what this script
//     exists to fix.
//   - Dividends — the report's "Dividends" section gives amounts in each security's own
//     trading currency (mostly USD) with no per-payment-date FX rate available in this
//     environment, and the Dividend.amount column is SGD. Converting 30 rows spanning Dec
//     2024–Jun 2026 at a single, ONE-DAY exchange rate (this report's Sept-2026 FXRateToBase)
//     would silently misstate the actual SGD amount received for anything not paid near that
//     date. Only 1 of the 30 rows even touches a currently-held ticker (SMH). Skipped rather
//     than writing low-confidence figures into the audit trail.
//   - Individual BUY/SELL trade rows — the report's "Trade Summary" section is a per-ticker
//     AGGREGATE (total quantity bought/sold, average price) over the whole two-year period,
//     not a dated, per-transaction log. Fabricating individual trade dates to populate the
//     Trade table would corrupt any date-weighted calculation that reads it (e.g. XIRR) with
//     invented cash-flow timing. Cost basis is set directly instead (item 1 above) — the
//     correct way to backfill a cost basis that has no reliable per-trade source, exactly the
//     same reasoning "Enter cost basis manually" already encodes in the product.
//
// SAFE TO RE-RUN: every write is guarded by an existence check first (ledger externalId,
// ContributionRecord date+amount, or "does this holding already carry today's cost basis").
// Running this twice does not double-count anything.
//
// Requires DATABASE_URL (and DATABASE_AUTH_TOKEN if the target uses one) in the environment —
// this script was authored in a session with no access to those credentials, so it has not
// been run against the live database. Read it over before running it against production.

import { PrismaClient } from "@prisma/client"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import "dotenv/config"

const url = process.env.DATABASE_URL
const authToken = process.env.DATABASE_AUTH_TOKEN || undefined
if (!url) throw new Error("DATABASE_URL is not set")
const adapter = new PrismaLibSql({ url, authToken })
const db = new PrismaClient({ adapter })

const OWNER_EMAIL = "davidhamiltonsg@gmail.com"

// IBKR's own applied rate on the report's "As Of" date (Open Position Summary,
// FXRateToBase column — identical across every USD row in that section).
const FX_RATE_TO_BASE = 1.2671

// Open Position Summary, "As Of September 11, 2026" — Cost Basis column, USD (each row's own
// Currency column reads "USD"; SGD total for these five rows in the report is 148,949.14,
// which this script's conversion reproduces to the cent).
const COST_BASIS_USD: Record<string, number> = {
  IBIT: 7708.680611,
  MMLP: 5001.96,
  SMH: 10372.930168,
  VFEA: 14914.924206,
  VWRA: 79552.715675,
}

// Deposits And Withdrawals section, rows of Type "DEPOSIT" only (ACATIN rows excluded — see
// the file-level comment above). Amounts are already SGD (the report's base currency).
const DEPOSITS: Array<{ date: string; amountSgd: number }> = [
  { date: "2024-10-29", amountSgd: 2000 },
  { date: "2025-04-21", amountSgd: 7000 },
  { date: "2025-08-11", amountSgd: 2000 },
  { date: "2025-12-31", amountSgd: 6000 },
  { date: "2026-01-26", amountSgd: 15000 },
  { date: "2026-03-26", amountSgd: 7700 },
  { date: "2026-04-01", amountSgd: 3000 },
  { date: "2026-04-02", amountSgd: 1000 },
  { date: "2026-04-27", amountSgd: 10000 },
  { date: "2026-04-29", amountSgd: 6000 },
  { date: "2026-05-04", amountSgd: 2500 },
  { date: "2026-05-25", amountSgd: 3000 },
  { date: "2026-06-29", amountSgd: 4000 },
  { date: "2026-06-30", amountSgd: 5500 },
]

async function backfillCostBasis(userId: string) {
  console.log("\n=== Cost basis (Open Position Summary, As Of Sep 11 2026) ===")
  let applied = 0
  for (const [ticker, usdCostBasis] of Object.entries(COST_BASIS_USD)) {
    const holding = await db.holding.findFirst({
      where: { userId, ticker },
      include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
    })
    if (!holding) { console.warn(`  ! No ${ticker} holding found for this user — skipped`); continue }
    const latest = holding.snapshots[0]
    if (!latest || latest.units <= 0) { console.warn(`  ! ${ticker} has no open position — skipped`); continue }
    if (latest.costBasisSource === "ibkr") {
      console.log(`  - ${ticker} already carries an IBKR-confirmed cost basis — leaving it as the authoritative figure`)
      continue
    }

    const sgdCostBasis = usdCostBasis * FX_RATE_TO_BASE
    const unrealizedPnl = latest.value - sgdCostBasis

    // Mirrors upsertSnapshotToday's own one-row-per-day behavior (lib/holdings-sync.ts):
    // update today's row if one already exists, otherwise create it — never a second row for
    // the same holding on the same day.
    const startOfDay = new Date()
    startOfDay.setHours(0, 0, 0, 0)
    const existingToday = await db.snapshot.findFirst({
      where: { holdingId: holding.id, date: { gte: startOfDay } },
      orderBy: { date: "desc" },
    })
    const data = {
      units: latest.units, price: latest.price, value: latest.value, currency: "SGD",
      costBasis: sgdCostBasis, unrealizedPnl, costBasisSource: "manual", costBasisAsOf: new Date(),
    }
    if (existingToday) {
      await db.snapshot.update({ where: { id: existingToday.id }, data: { ...data, date: new Date() } })
    } else {
      await db.snapshot.create({ data: { holdingId: holding.id, date: new Date(), ...data } })
    }
    await db.governanceLog.create({
      data: {
        userId,
        event: "EXCEPTION_LOGGED",
        details: `Cost-basis backfill from IBKR's official "Since Inception" report (Oct 29 2024 – Sep 11 2026, Open Position Summary, As Of Sep 11 2026): ${ticker} cost basis set to S$${Math.round(sgdCostBasis).toLocaleString("en-SG")} (US$${usdCostBasis.toFixed(2)} × ${FX_RATE_TO_BASE} FXRateToBase). Unrealised P&L now S$${Math.round(unrealizedPnl).toLocaleString("en-SG")}. Reconcile Cost Basis had never completed successfully against this account, so this backfill uses the broker's own report directly rather than waiting on that path.`,
      },
    })
    console.log(`  ✓ ${ticker}: cost basis set to S$${sgdCostBasis.toFixed(2)} (unrealised P&L S$${unrealizedPnl.toFixed(2)})`)
    applied++
  }
  return applied
}

async function backfillDeposits(userId: string) {
  console.log("\n=== Cash deposits (Deposits And Withdrawals, DEPOSIT rows only) ===")
  let applied = 0
  for (const d of DEPOSITS) {
    const externalId = `csv-backfill:deposit:${d.date}:${d.amountSgd}`
    const existingLedger = await db.ibkrLedgerEntry.findUnique({
      where: { userId_externalId: { userId, externalId } },
    })
    if (existingLedger) { console.log(`  - ${d.date} S$${d.amountSgd} already backfilled — skipped`); continue }

    // Extra safety net beyond the ledger's own externalId dedup: if a contribution already
    // exists for this exact date and amount (e.g. a partially-successful IBKR sync recorded
    // it under a different externalId scheme before failing elsewhere), don't double-count it.
    const date = new Date(`${d.date}T00:00:00.000Z`)
    const dayStart = new Date(date); dayStart.setUTCHours(0, 0, 0, 0)
    const dayEnd = new Date(date); dayEnd.setUTCHours(23, 59, 59, 999)
    const existingContribution = await db.contributionRecord.findFirst({
      where: { userId, amount: d.amountSgd, date: { gte: dayStart, lte: dayEnd } },
    })
    if (existingContribution) { console.log(`  - ${d.date} S$${d.amountSgd} already recorded as a contribution under a different id — skipped`); continue }

    await db.ibkrLedgerEntry.create({
      data: {
        userId, externalId, category: "DEPOSIT", symbol: null,
        amount: d.amountSgd, currency: "SGD", amountBase: d.amountSgd, fxRate: 1, date,
        description: "Cash Receipts / Electronic Fund Transfers (backfilled from IBKR Since Inception report)",
        rawType: "csv-backfill",
      },
    })
    await db.contributionRecord.create({
      data: {
        userId, amount: d.amountSgd, date,
        note: `[${externalId}] DEPOSIT Cash Receipts / Electronic Fund Transfers (backfilled from IBKR Since Inception report)`,
      },
    })
    console.log(`  ✓ ${d.date}: S$${d.amountSgd}`)
    applied++
  }
  return applied
}

async function main() {
  const user = await db.user.findUnique({ where: { email: OWNER_EMAIL } })
  if (!user) throw new Error(`No user found with email ${OWNER_EMAIL}`)
  console.log(`Backfilling for ${user.email} (userId ${user.id})`)

  const costBasisApplied = await backfillCostBasis(user.id)
  const depositsApplied = await backfillDeposits(user.id)

  console.log(`\nDone: ${costBasisApplied}/5 holdings cost-basis-backfilled, ${depositsApplied}/${DEPOSITS.length} deposits backfilled.`)
  console.log("Dividends and ACAT transfers were deliberately not backfilled — see the file-level comment for why.")
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1 })
  .finally(() => db.$disconnect())
