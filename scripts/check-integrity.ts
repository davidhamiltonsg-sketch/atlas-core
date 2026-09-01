/**
 * Atlas Core Constitution §10.5 — the integrity gate.
 *
 * Deliberately standalone and near-instant: node:crypto, node:fs and two leaf modules, no spec
 * imports, no database, no network. It runs FIRST in `npm run build` and `npm run check` so that
 * a tampered or mis-hashed constitution produces one legible line, rather than surfacing as an
 * arbitrary failure somewhere inside 177 downstream assertions that all derive from it.
 *
 * §10.5: "A mismatch is a hard stop: refuse to display targets or route a contribution until a
 * human reconciles the difference." At build time the honest reading of a hard stop is: do not
 * ship. Exit non-zero.
 */
import fs from "node:fs"
import path from "node:path"
import { verifyIntegrity } from "../lib/ratified/integrity"

const DOC = path.join(process.cwd(), "constitution", "atlas-core-v1.2.json")

if (!fs.existsSync(DOC)) {
  console.error(`Constitution integrity gate FAILED: ${DOC} is missing.`)
  process.exit(1)
}

const result = verifyIntegrity(fs.readFileSync(DOC, "utf8"))

if (!result.ok) {
  console.error("Constitution integrity gate FAILED — §10.5 hard stop.\n")
  console.error(`  document : ${DOC}`)
  console.error(`  version  : ${result.version ?? "unknown"}`)
  console.error(`  reason   : ${result.reason}`)
  if (result.expected) console.error(`  expected : ${result.expected}`)
  if (result.actual) console.error(`  computed : ${result.actual}`)
  console.error(
    "\nThe ratified document and its hash disagree. Either a rule was edited without the Principal\n" +
      "regenerating the hash, or the file is corrupt. Do not 'fix' this by pasting the computed hash\n" +
      "in — that defeats the check. Reconcile against the signed document first.",
  )
  process.exit(1)
}

console.log(`Constitution integrity gate passed: Atlas Core v${result.version} · ${result.sha256.slice(0, 16)}… ✓`)
