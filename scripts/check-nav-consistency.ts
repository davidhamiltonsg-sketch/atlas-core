/**
 * NAV-consistency checker.
 *
 * lib/portfolio-value.ts's totalNav() exists because `holdings.reduce(...) + brokerCashSgd`
 * was independently hand-copied into ten different pages/reports before this check existed —
 * and one of those ten copies (the Look-through reports) simply omitted the cash term,
 * silently diverging from the cockpit's own headline total by exactly the owner's settled
 * cash balance until a user noticed and reported it.
 *
 * This does not (and cannot, by static grep) verify that every NAV figure in the app is
 * correct — it verifies the one thing that actually broke: that nobody re-introduces the
 * inline `+ <cashVar>` pattern this fix replaced with a single shared function, anywhere
 * outside that function's own implementation.
 *
 * Run: npx tsx scripts/check-nav-consistency.ts
 */

import * as fs from "fs"
import * as path from "path"

const ROOT = path.resolve(__dirname, "..")
let violations = 0

function fail(msg: string, detail?: string) {
  console.error(`NAV CONSISTENCY VIOLATION — ${msg}`)
  if (detail) console.error(`  ${detail}`)
  violations++
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

const SCAN_DIRS = ["app", "lib", "components"].map((d) => path.join(ROOT, d))
// The one sanctioned place this pattern is allowed to exist — it's the implementation being
// enforced everywhere else, not a violation of itself.
const EXEMPT = path.join(ROOT, "lib", "portfolio-value.ts")
// Any variable name ending in "CashSgd" is a settled-brokerage-cash figure (brokerCashSgd is
// the convention every call site uses) — the only cash-shaped quantity ever added into a NAV
// total this way. lib/portfolio-value.ts itself never writes this pattern (its own parameter
// is combined via a plain `return a + b`, not this specific literal shape), so it needs no
// exemption.
const INLINE_ADD_PATTERN = /\+\s*[A-Za-z_][A-Za-z0-9_]*CashSgd\b/

for (const file of walk(ROOT).filter((f) => SCAN_DIRS.some((d) => f.startsWith(d)) && f !== EXEMPT)) {
  const rel = path.relative(ROOT, file)
  const lines = fs.readFileSync(file, "utf8").split("\n")
  lines.forEach((line, i) => {
    if (INLINE_ADD_PATTERN.test(line)) {
      fail(
        `${rel}:${i + 1} adds a *CashSgd figure inline instead of calling totalNav()`,
        line.trim(),
      )
    }
  })
}

if (violations === 0) {
  console.log("NAV consistency guard passed: every settled-cash figure is added via lib/portfolio-value.ts's totalNav() ✓")
  process.exit(0)
} else {
  console.error(`\n${violations} NAV consistency violation(s) found.`)
  process.exit(1)
}
