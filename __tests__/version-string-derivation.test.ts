import fs from "node:fs"
import path from "node:path"
import { describe, it, expect } from "vitest"
import { ATLAS_CORE, SILICON_BRICK_ROAD } from "@/lib/constitutions"

/**
 * Every user-visible constitution version must DERIVE from the registry.
 *
 * A previous pass claimed this was already true. It was true of the five surfaces that pass
 * touched, and false of four others — the cockpit header, the login screen, the forecast glide
 * path and the mission-control boot log all still rendered a literal "v11.0" while the registry
 * said 11.4. Nobody noticed because nothing failed.
 *
 * So this test does not enumerate known-good files. It scans the whole app and component tree
 * for a hardcoded version literal, which is the only form that catches the surface nobody
 * thought to list.
 */
// app/ and components/ only — the surfaces a person actually reads. lib/ carries the
// amendment history (pending-amendment.ts, redesign-budget.ts) and design commentary, which
// must be free to name the versions they are a record OF.
const ROOTS = ["app", "components"]
const SKIP_DIRS = new Set(["node_modules", ".next", "downloads"])

// A served download filename names the version it IS, which is correct, not stale.
const HISTORICAL = [/constitution-v\d+\.\d+(-\w+)?\.html/, /public\/downloads/]

// The compliance page's amendment panel and the mission-control divergence tracker's resolved
// state are RECORDS of a specific past amendment — a v11.0-against-v11.1 comparison, or "§5.6
// resolved in v1.3", is meaningless if the version labels float to whatever is current.
// Excluded by path, deliberately, rather than by loosening the rule everywhere.
const HISTORICAL_FILES = new Set(["app/compliance/page.tsx", "components/mission-control/divergence-tracker-card.tsx"])

/** Strips whole-line comments. A version named in a comment is documentation, not UI. */
function isComment(line: string): boolean {
  const t = line.trim()
  return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(path.join(dir, entry.name), out)
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(path.join(dir, entry.name))
    }
  }
  return out
}

describe("constitution version strings derive from the registry", () => {
  it("renders the registry version, not a literal, everywhere in the UI", () => {
    // Any "v<major>.<minor>" that looks like a constitution version.
    const literal = /v\d{1,2}\.\d{1,2}(?![\d.])/g
    const offenders: string[] = []

    for (const root of ROOTS) {
      for (const file of walk(path.join(process.cwd(), root))) {
        const rel = path.relative(process.cwd(), file)
        const src = fs.readFileSync(file, "utf8")
        for (const line of src.split("\n")) {
          const hits = line.match(literal)
          if (!hits) continue
          if (isComment(line)) continue
          if (HISTORICAL_FILES.has(rel)) continue
          if (HISTORICAL.some((re) => re.test(line) || re.test(rel))) continue
          // A line that already interpolates a version is derived, not literal.
          if (line.includes(".version")) continue
          offenders.push(`${rel}: ${line.trim().slice(0, 120)}`)
        }
      }
    }

    expect(offenders).toEqual([])
  })

  it("the registry versions are the ones the app should be showing", () => {
    // Guards the inverse failure: a test that passes because everything derives from a
    // registry that is itself wrong.
    expect(ATLAS_CORE.version).toMatch(/^\d+\.\d+$/)
    expect(SILICON_BRICK_ROAD.version).toMatch(/^\d+\.\d+$/)
    expect(ATLAS_CORE.docPath).toContain(ATLAS_CORE.version)
    expect(SILICON_BRICK_ROAD.docPath).toContain(SILICON_BRICK_ROAD.version)
  })
})
