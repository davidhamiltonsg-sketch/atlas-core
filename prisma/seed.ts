import { PrismaClient } from "@prisma/client"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import bcrypt from "bcryptjs"
import "dotenv/config"
import { HOLDINGS_SEED as holdings, GOVERNANCE_RULES as governanceRules } from "./governance-data"

// ── Art. IX Risk Register seed data ──────────────────────────────────────
const RISK_REGISTER_ITEMS = [
  {
    key:   "ucits-migration",
    title: "US Estate Tax — UCITS Migration",
    level: "high",
    description:
      "The nonresident-alien US estate-tax exemption is a fixed USD 60k in aggregate — above it, the entire US-sited estate is taxable, not just the excess. " +
      "Article VII (Legacy migration): a watch is raised at USD 45k (75% of the exemption); a mandatory REVIEW is triggered above USD 54k (90% of the exemption). " +
      "The review must confirm migration is the correct action under current law and tax advice before executing. " +
      "Applies to US-sited instruments: legacy VT, VWO, QQQM, US-listed SMH and GBTC (migrate to the Irish UCITS lines already governed), plus the PERMANENT slice — the Bitcoin sleeve and Visa — which has no UCITS equivalent and is monitored against the Article X.2 portfolio-value triggers instead. No action required below USD 45k.",
    preCommittedResponseId: "A1",
  },
  {
    key:   "single-broker",
    title: "Single-Broker Concentration (IBKR)",
    level: "medium",
    description:
      "All holdings are custodied at IBKR Singapore. Risk of regulatory action, sanctions, " +
      "capital controls, or platform failure creating temporary or permanent access restriction. " +
      "Current policy: single-broker is accepted. Review a second custodian on any of: " +
      "regulatory change, sanctions risk materialising, or balance exceeding a material single-point risk threshold.",
    preCommittedResponseId: "B1",
  },
  {
    key:   "sgd-depreciation",
    title: "SGD Depreciation vs USD",
    level: "low",
    description:
      "Atlas's base currency is USD while the retirement liability is denominated in SGD. " +
      "Structural FX mismatch: USD weakness (or SGD strength) reduces portfolio NAV in SGD terms. " +
      "Mitigated by VWRA's diversified global exposure and the portfolio's long 20-year horizon. " +
      "No active hedging — currency drag is accepted as the cost of global diversification.",
  },
  {
    key:   "tech-concentration",
    title: "Tech Sector Concentration",
    level: "medium",
    description:
      "SMH and VFEM hold correlated growth exposure (0.74 measured on synchronized weekly closes). " +
      "Combined SMH+VFEM is watched past 22% and hard-capped at 30% (Art. II). " +
      "Individual caps (SMH 18%, VFEM 18%) understate the combined concentration because of that " +
      "correlation. The combined ceiling is the binding constraint when both are elevated.",
  },
] as const

const url = process.env.DATABASE_URL
const authToken = process.env.DATABASE_AUTH_TOKEN || undefined
if (!url) throw new Error("DATABASE_URL is not set")
const adapter = new PrismaLibSql({ url, authToken })
const prisma = new PrismaClient({ adapter })

// Holdings (§1/§2/§3) and the governed rule register live in ./governance-data — the single
// source of truth shared with prisma/governance-data.ts so they never drift apart.

async function main() {
  console.log("Seeding Atlas Core v11.0...")

  // Checked before anything is deleted. Never ship a default password.
  const adminPassword = process.env.SEED_ADMIN_PASSWORD
  if (!adminPassword || adminPassword.length < 14) {
    throw new Error("Set SEED_ADMIN_PASSWORD (at least 14 characters) before seeding.")
  }

  // Clear all data
  await prisma.snapshot.deleteMany()
  await prisma.dividend.deleteMany()
  await prisma.holding.deleteMany()
  await prisma.trade.deleteMany()
  await prisma.contributionRecord.deleteMany()
  await prisma.watchlistItem.deleteMany()
  await prisma.governanceRule.deleteMany()
  await prisma.behaviourLog.deleteMany()
  await prisma.governanceLog.deleteMany()
  await prisma.throttleState.deleteMany()
  await prisma.riskRegisterItem.deleteMany()
  await prisma.passwordResetToken.deleteMany()
  await prisma.user.deleteMany()

  // Create admin user
  const passwordHash = await bcrypt.hash(adminPassword, 12)
  const admin = await prisma.user.create({
    data: {
      email: "davidhamiltonsg@gmail.com",
      name: "Portfolio Owner",
      passwordHash,
      role: "admin",
      monthlyContribution: 3000,
      annualLumpSum: 20000,
      contributionGrowthRate: 0.05,
    },
  })
  console.log(`  ✓ Admin user: davidhamiltonsg@gmail.com`)

  // Create holdings for admin
  for (const h of holdings) {
    const holding = await prisma.holding.create({
      data: {
        userId: admin.id,
        ticker: h.ticker,
        name: h.name,
        targetPct: h.targetPct,
        hardCapPct: h.hardCapPct,
        toleranceBand: h.toleranceBand,
        color: h.color,
      },
    })
    await prisma.snapshot.create({
      data: {
        holdingId: holding.id,
        units: h.snapshot.units,
        price: h.snapshot.price,
        value: h.snapshot.value,
        currency: "SGD",
        date: new Date(),
      },
    })
    console.log(`  ✓ ${h.ticker} — target ${h.targetPct}%`)
  }

  for (const rule of governanceRules) {
    await prisma.governanceRule.create({ data: rule })
  }
  console.log(`  ✓ ${governanceRules.length} governance rules`)

  for (const item of RISK_REGISTER_ITEMS) {
    await prisma.riskRegisterItem.create({ data: item })
  }
  console.log(`  ✓ ${RISK_REGISTER_ITEMS.length} risk register items`)

  console.log("Done.")
  console.log("")
  console.log("  Login: davidhamiltonsg@gmail.com / your SEED_ADMIN_PASSWORD")
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(async () => { await prisma.$disconnect() })
