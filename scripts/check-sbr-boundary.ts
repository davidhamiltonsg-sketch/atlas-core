/**
 * Boundary checker — Atlas Core ↔ SBR separation.
 *
 * Both portfolios now share the same fund universe (VWRA/EQAC/SMH/BTC/DBMFE), so
 * "SBR-only tickers" is no longer a meaningful boundary. What still matters:
 *
 *   1. Import boundary — SBR experience files must not import Atlas-only business
 *      logic (health engine, decision ladder, governance digest), and the Atlas
 *      engine must not import SBR-specific modules.
 *   2. IBKR (a single-stock satellite) and A35 (a held, contributions-closed
 *      bond fund) are the two tickers that exist ONLY in SBR — neither must
 *      ever appear in Atlas-only engine files.
 *   3. Ownership routing — dutszm@gmail.com must map to silicon-brick-road, the
 *      Atlas owner and unknown emails to atlas-core (lib/constitutions.ts).
 *   4. SbrDashboard must only be rendered behind a silicon-brick-road gate.
 *
 * Run: npx tsx scripts/check-sbr-boundary.ts
 */

import * as fs from "fs"
import * as path from "path"
import { constitutionIdForEmail } from "../lib/constitutions"
import { SBR_SPEC } from "../lib/portfolio-spec"
import { applyEconomicSleeves } from "../lib/atlas-sleeves"

const ROOT = path.resolve(__dirname, "..")
let violations = 0

function fail(msg: string, detail?: string) {
  console.error(`BOUNDARY VIOLATION — ${msg}`)
  if (detail) console.error(`  ${detail}`)
  violations++
}

// ─── 1+2. Static import/content rules ────────────────────────────────────────
// Each rule is { files, forbidden }: any file matching `files` must not contain
// a line matching any pattern in `forbidden`.
//
// SHARED INTERFACES (NextMove, DcaPlan, DcaAllocation, EngineMarket) live in
// lib/next-best-move.ts and are used by both portfolios as TYPE-only imports —
// those are allowed. The boundary blocks BUSINESS LOGIC, not shared types.
// lib/constitution.ts exports generic calendar utilities (getDealingWindow, etc.)
// used by both portfolios; those are also allowed.

const RULES: Array<{ name: string; files: RegExp; forbidden: RegExp[] }> = [
  {
    name: "SBR engine files must not import Atlas-only business logic modules",
    files: /\/(lib\/sbr[-_]|components\/sbr\/)/,
    forbidden: [
      /from ['"]@\/lib\/health['"]/, // Atlas 4-dimension health engine (not SBR)
      /from ['"]@\/lib\/ladder['"]/, // Atlas decision ladder
      /from ['"]@\/lib\/governance-digest['"]/, // Atlas governance digest (not SBR)
    ],
  },
  {
    name: "Atlas Core engine must not import SBR-specific modules",
    files: /\/(lib\/(next-best-move|health|ladder|governance-digest)\.ts)/,
    forbidden: [
      /from ['"]@\/lib\/sbr[-_]/, // any lib/sbr-* module
    ],
  },
  {
    // Both portfolios share VWRA/EQAC/SMH/BTC/DBMFE; IBKR (Interactive Brokers Group stock,
    // admitted after the account was found actually holding it) and A35 (ABF Singapore Bond
    // Index Fund, reinstated in v1.1 — held, closed to new contributions, never actually
    // retired from SBR) are the two tickers that remain SBR-only. Not to be confused with
    // "IBKR" the broker, which legitimately appears throughout these files as "IBKR
    // Singapore" and similar (this rule matches only the bare, standalone ticker string).
    // Neither must ever leak into Atlas-only engine paths.
    name: "Atlas Core engine must not reference the SBR-only tickers IBKR or A35",
    files: /\/(lib\/(constants|next-best-move|health|ladder|cycle|core-holdings)\.tsx?)/,
    forbidden: [/["']IBKR["']/, /["']A35["']/],
  },
]

function getAllTs(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  const files: string[] = []
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory() && !["node_modules", ".next", ".git"].includes(e.name)) {
      files.push(...getAllTs(full))
    } else if (e.isFile() && (e.name.endsWith(".ts") || e.name.endsWith(".tsx"))) {
      files.push(full)
    }
  }
  return files
}

const allFiles = getAllTs(ROOT)

for (const rule of RULES) {
  const inScope = allFiles.filter((f) => rule.files.test(f.replace(/\\/g, "/")))
  for (const file of inScope) {
    const rel = path.relative(ROOT, file).replace(/\\/g, "/")
    const lines = fs.readFileSync(file, "utf8").split("\n")
    for (let i = 0; i < lines.length; i++) {
      for (const pattern of rule.forbidden) {
        if (pattern.test(lines[i])) {
          fail(rule.name, `File: ${rel}:${i + 1}\n  Line: ${lines[i].trim()}`)
        }
      }
    }
  }
}

// ─── 3. Ownership routing ────────────────────────────────────────────────────
// The email → constitution map is what keeps Dami inside SBR and everyone else
// (including unknown emails) inside Atlas Core.

if (constitutionIdForEmail("dutszm@gmail.com") !== "silicon-brick-road") {
  fail('dutszm@gmail.com must map to "silicon-brick-road"')
}
if (constitutionIdForEmail("davidhamiltonsg@gmail.com") !== "atlas-core") {
  fail('davidhamiltonsg@gmail.com must map to "atlas-core"')
}
if (constitutionIdForEmail("someone-unknown@example.com") !== "atlas-core") {
  fail('unknown emails must default to "atlas-core"')
}
if (constitutionIdForEmail("  DUTSZM@GMAIL.COM  ") !== "silicon-brick-road") {
  fail("email → constitution mapping must be case/whitespace-insensitive")
}

// ─── 4. SbrDashboard rendered only behind a silicon-brick-road gate ──────────
// Every file that renders <SbrDashboard must contain an explicit
// silicon-brick-road constitution check on an earlier line than the render.

for (const file of allFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, "/")
  if (!rel.startsWith("app/") && !rel.startsWith("components/")) continue // only UI render paths
  if (rel.startsWith("components/sbr/")) continue // the component's own module
  const lines = fs.readFileSync(file, "utf8").split("\n")
  const renderLine = lines.findIndex((l) => l.includes("<SbrDashboard"))
  if (renderLine === -1) continue
  const gateLine = lines.findIndex((l) => l.includes('=== "silicon-brick-road"'))
  if (gateLine === -1 || gateLine > renderLine) {
    fail(
      "SbrDashboard must only render behind a silicon-brick-road constitution gate",
      `File: ${rel}:${renderLine + 1} — no '=== "silicon-brick-road"' check before the render`,
    )
  }
}

// ── 5. The Atlas sleeve model must be a deep no-op on an SBR book ────────────
//
// Behavioural, not textual — the rest of this file greps source. app/mission-control/page.tsx
// calls applyEconomicSleeves for WHICHEVER constitution is active, SBR included, so the Atlas
// sleeve model runs over SBR's holdings on a page SBR users can open.
//
// The books disagree on names by design: SBR's bitcoin sleeve is keyed BTC where Atlas keys
// it IBIT, and SBR's semiconductor fund is SMH where Atlas's sleeve is SMHLN. If the Atlas
// model ever rewrote an SBR target, SBR's own limit checks would be measuring a book its
// constitution does not describe — and every check would still pass, which is the failure
// mode this file exists to catch.
{
  const sbrBook = SBR_SPEC.funds.map((f) => ({ ticker: f.ticker, actualPct: f.target, targetPct: f.target }))
  const after = applyEconomicSleeves(sbrBook, "silicon-brick-road")
  if (JSON.stringify(after) !== JSON.stringify(sbrBook)) {
    fail(
      "the Atlas sleeve model altered an SBR book",
      `before: ${JSON.stringify(sbrBook)}\n  after:  ${JSON.stringify(after)}`,
    )
  }
  // And with a real SBR position mix rather than exactly-on-target weights.
  const drifted = sbrBook.map((p, i) => ({ ...p, actualPct: p.actualPct + (i % 2 === 0 ? 2 : -2) }))
  if (JSON.stringify(applyEconomicSleeves(drifted, "silicon-brick-road")) !== JSON.stringify(drifted)) {
    fail("the Atlas sleeve model altered a drifted SBR book")
  }
}

if (violations === 0) {
  console.log("✓ Atlas ↔ SBR boundary clean — imports, IBKR, ownership routing, and SbrDashboard gating all verified.")
  process.exit(0)
} else {
  console.error(`\n${violations} boundary violation${violations === 1 ? "" : "s"} found. Fix before committing.`)
  process.exit(1)
}
