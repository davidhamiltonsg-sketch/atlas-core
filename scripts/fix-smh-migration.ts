/**
 * One-off: reconcile the semiconductor sleeve after the §5.6 migration.
 *
 * The broker now reports SMH @LSEETF (the mandated Irish UCITS line) where it used to report
 * SMH @NASDAQ. The Flex sync that would normally write this is blocked by IBKR rate limiting,
 * so this applies the same two corrections by hand.
 *
 * READ-ONLY BY DEFAULT. Pass --apply to write.
 *
 *   npx tsx scripts/_tmp-fix-smh.ts             # dry run, shows the diff
 *   npx tsx scripts/_tmp-fix-smh.ts --apply     # writes
 *
 * Uses the app's own upsertSnapshotToday, so the snapshot shape, cost-basis clearing and
 * same-day upsert semantics are identical to what correctPositions does in the UI. Nothing is
 * deleted; snapshots are append-only and a governance-log entry is written for each change.
 */
import { readFileSync } from "node:fs"

function loadEnv(path = ".env") {
  let raw: string
  try { raw = readFileSync(path, "utf8") } catch {
    console.error(`No ${path} in ${process.cwd()} — run this from the atlas-core root.`); process.exit(1)
  }
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*([\w.-]+)\s*=\s*(.*)?\s*$/.exec(line)
    if (!m) continue
    let v = (m[2] ?? "").trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    if (!process.env[m[1]]) process.env[m[1]] = v
  }
}
loadEnv()
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL missing from .env"); process.exit(1) }

const APPLY = process.argv.includes("--apply")
const argUnits = process.argv.find((a) => a.startsWith("--smh-units="))
const SMH_UNITS = argUnits ? Number(argUnits.split("=")[1]) : 102

const { db } = await import("@/lib/db")
const { upsertSnapshotToday } = await import("@/lib/holdings-sync")
const { constitutionIdForEmail } = await import("@/lib/constitutions")
const { yahooSymbolFor } = await import("@/lib/yahoo-symbols")
const { getUsdSgdRate } = await import("@/lib/fx-cache")

async function yahooPrice(symbol: string): Promise<number | null> {
  for (const host of ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]) {
    try {
      const r = await fetch(`https://${host}/v8/finance/chart/${symbol}?interval=1d&range=1d`,
        { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store" })
      if (!r.ok) continue
      const d = await r.json()
      const p = d?.chart?.result?.[0]?.meta?.regularMarketPrice
      if (p && p > 0) return p
    } catch { /* try next host */ }
  }
  return null
}

async function main() {
  const users = await db.user.findMany({ select: { id: true, email: true, name: true } })
  const owner = users.find((u) => constitutionIdForEmail(u.email) === "atlas-core")
  if (!owner) { console.error("No atlas-core user found."); process.exit(1) }
  console.log(`Owner: ${owner.name} <${owner.email}>\n`)

  const rows = await db.holding.findMany({
    where: { userId: owner.id, ticker: { in: ["SMH", "SMH.US"] } },
    include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
  })
  const smh = rows.find((r) => r.ticker === "SMH")
  const smhUs = rows.find((r) => r.ticker === "SMH.US")
  if (!smh) { console.error("No SMH row — expected the mandated line to be provisioned."); process.exit(1) }

  const symbol = yahooSymbolFor("SMH")           // "SMH.L" — the Irish UCITS line
  const [price, fx] = await Promise.all([yahooPrice(symbol), getUsdSgdRate()])
  if (!price) { console.error(`Could not price ${symbol} from Yahoo. Aborting rather than guessing.`); process.exit(1) }
  const valueSgd = SMH_UNITS * price * fx
  console.log(`${symbol} = ${price} USD   USDSGD = ${fx.toFixed(4)}\n`)

  const cur = (h: { snapshots: { units: number; value: number }[] } | undefined) => {
    const s = h?.snapshots[0]
    return s ? `${s.units} u, S$${s.value.toFixed(2)}` : "no snapshot"
  }
  console.log("                     now                     ->  proposed")
  console.log(`  SMH      (mandate) ${cur(smh).padEnd(24)}->  ${SMH_UNITS} u, S$${valueSgd.toFixed(2)}`)
  console.log(`  SMH.US  (stand-in) ${cur(smhUs).padEnd(24)}->  ${smhUs ? "0 u, S$0.00 (closed)" : "row absent — nothing to do"}`)

  if (!APPLY) { console.log("\nDry run. Re-run with --apply to write."); return }

  // Mandated line: real units at the live mark. Cost basis is cleared explicitly — the next
  // successful IBKR sync restores the authoritative figure, exactly as correctPositions does.
  const smhOld = smh.snapshots[0]
  await upsertSnapshotToday(smh.id, {
    units: SMH_UNITS, price, value: valueSgd, costBasis: null, unrealizedPnl: null,
  })
  await db.governanceLog.create({ data: {
    userId: owner.id, event: "EXCEPTION_LOGGED",
    details: `Data correction: SMH ${(smhOld?.units ?? 0).toLocaleString("en-SG")} units (S$${Math.round(smhOld?.value ?? 0).toLocaleString("en-SG")}) -> ${SMH_UNITS.toLocaleString("en-SG")} units (S$${Math.round(valueSgd).toLocaleString("en-SG")}). §5.6 migration to the mandated Irish UCITS line, entered by the owner while the IBKR Flex sync was rate limited. History retained.`,
  } })
  console.log(`\n  wrote SMH: ${SMH_UNITS} units @ ${price} (S$${valueSgd.toFixed(2)})`)

  if (smhUs && (smhUs.snapshots[0]?.units ?? 0) !== 0) {
    const old = smhUs.snapshots[0]
    await upsertSnapshotToday(smhUs.id, { units: 0, price: 0, value: 0, costBasis: null, unrealizedPnl: null })
    await db.governanceLog.create({ data: {
      userId: owner.id, event: "EXCEPTION_LOGGED",
      details: `Data correction: SMH.US ${(old?.units ?? 0).toLocaleString("en-SG")} units (S$${Math.round(old?.value ?? 0).toLocaleString("en-SG")}) -> 0 units (S$0). NASDAQ stand-in sold in the §5.6 migration. History retained.`,
    } })
    console.log(`  wrote SMH.US: 0 units (was ${old?.units ?? 0})`)
    // Deliberately NOT set to CLOSED: SMH.US resolves to the governed SMHLN sleeve, and
    // correctPositions only closes rows outside the governed universe.
  } else {
    console.log("  SMH.US already zero — nothing to do")
  }
  console.log("\nDone. Open /portfolio to confirm the semiconductor sleeve reads ~8.6% and is no longer provisional.")
}

main().catch((e) => { console.error(e); process.exitCode = 1 }).finally(() => db.$disconnect())
