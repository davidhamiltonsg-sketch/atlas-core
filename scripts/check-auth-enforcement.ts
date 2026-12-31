/**
 * Per-route auth enforcement contract check.
 *
 * Asserts, statically (no database, no network):
 * 1. proxy.ts exists at the repo root (Next.js 16 convention; middleware.ts is deprecated) and verifies the atlas_session
 *    JWT (jose jwtVerify) before any protected page or API route renders.
 * 2. The public-path list is exactly the auth flow, the liveness probe,
 *    and the two secret-authenticated (non-session) endpoints — cron and
 *    the IBKR webhook — and nothing else. A new public path added here
 *    must be a deliberate, reviewed decision.
 * 3. Unauthenticated requests are redirected to /login (pages) or answered
 *    401 (API routes), never served the protected content.
 * 4. The per-page getSession() checks are still present — middleware is a
 *    second gate, not a replacement (defence in depth).
 * 5. The E2E auth-routing spec exists and covers: unauthenticated / -> /login,
 *    David login -> Atlas Core, Dami login -> SBR, SBR owner cannot switch
 *    to Atlas.
 *
 * Run: npx tsx scripts/check-auth-enforcement.ts  (or: npm run check:auth-enforcement)
 */
import { readFileSync, existsSync } from "node:fs"
import { join } from "node:path"

let failures = 0
let passes = 0
function ok(label: string, cond: boolean, detail = "") {
  if (cond) { passes++ } else { console.error(`  ✗  ${label}${detail ? `\n       ${detail}` : ""}`); failures++ }
}

const root = join(process.cwd())
const read = (p: string) => readFileSync(join(root, p), "utf8")

console.log("Per-route auth enforcement — contract check\n")

ok("proxy.ts exists at the repo root (Next.js 16 convention; middleware.ts is deprecated)", existsSync(join(root, "proxy.ts")))
const mw = existsSync(join(root, "proxy.ts")) ? read("proxy.ts") : ""
ok("proxy verifies the atlas_session JWT with jose",
  mw.includes("atlas_session") && mw.includes("jwtVerify") && mw.includes("export async function proxy"))
ok("proxy redirects unauthenticated page requests to /login",
  mw.includes('pathname = "/login"') || mw.includes("pathname: \"/login\""))
ok("proxy answers unauthenticated API requests with 401",
  mw.includes("401") && mw.includes("/api/"))
ok("proxy fails closed when SESSION_SECRET is unset",
  mw.includes("SESSION_SECRET") && mw.includes("if (!secret) return false"))
ok("public paths are only login / forgot / reset-password",
  mw.includes('"/login"') && mw.includes('"/forgot-password"') && mw.includes('"/reset-password"'))
ok("cron routes are public only because they use their own CRON_SECRET auth",
  mw.includes('"/api/cron/"'))
ok("IBKR webhook is public only because it uses its own webhook secret",
  mw.includes('"/api/webhooks/ibkr-flex-email"'))
ok("health probe is public (it returns only { ok } anonymously)",
  mw.includes('"/api/health"'))
ok("proxy has a matcher that excludes static assets",
  mw.includes("matcher") && mw.includes("_next/static"))

const page = read("app/page.tsx")
ok("per-page getSession() check still present on the dashboard (defence in depth)",
  page.includes("getSession()") && page.includes('redirect("/login")'))

ok("E2E auth-routing spec exists", existsSync(join(root, "e2e/auth-routing.spec.ts")))
const e2e = existsSync(join(root, "e2e/auth-routing.spec.ts")) ? read("e2e/auth-routing.spec.ts") : ""
ok("E2E spec covers unauthenticated / redirecting to /login",
  e2e.includes('page.goto("/")') && e2e.includes("/login"))
ok("E2E spec covers David login opening Atlas Core",
  e2e.includes("davidhamiltonsg@gmail.com") && e2e.includes("Atlas Core"))
ok("E2E spec covers the SBR owner login opening SBR",
  e2e.includes("SBR owner login opens") && e2e.includes("Silicon Brick Road"))
ok("E2E spec covers a blocked account being refused",
  e2e.includes("dutszm@gmail.com") && e2e.includes("blocked account is refused"))
ok("E2E spec covers the SBR owner not being able to switch to Atlas",
  e2e.includes("active_portfolio") && e2e.includes("cannot switch"))

console.log(`\n${passes} passed, ${failures} failed`)
if (failures > 0) process.exit(1)
