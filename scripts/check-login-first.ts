/**
 * Login-first routing + FX freshness contract check.
 *
 * Asserts, statically (no database, no network):
 * 1. The root page redirects unauthenticated visitors to "/login" with no
 *    portfolio parameter — the login, not the URL, decides the portfolio.
 * 2. The login page carries no portfolio-specific branding pre-authentication
 *    (no "Atlas Core" / "Silicon Brick Road" name, mark or email placeholder
 *    selected by a ?portfolio= parameter).
 * 3. The FX module marks its hardcoded fallback as stale and records when the
 *    fallback started (fallbackSince), so NAV can never be presented as live
 *    while it is computed from a fallback rate.
 * 4. The SBR dashboard computes "latest snapshot" as the MAXIMUM snapshot
 *    date across holdings (s > d), not the minimum.
 *
 * Run: npx tsx scripts/check-login-first.ts  (or: npm run check:login-first)
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

let failures = 0
let passes = 0
function ok(label: string, cond: boolean, detail = "") {
  if (cond) { passes++ } else { console.error(`  ✗  ${label}${detail ? `\n       ${detail}` : ""}`); failures++ }
}

const root = join(process.cwd())
const read = (p: string) => readFileSync(join(root, p), "utf8")

console.log("Login-first routing + FX freshness — contract check\n")

const page = read("app/page.tsx")
ok('root redirects unauthenticated visitors to "/login"',
  page.includes('redirect("/login")'))
ok("root redirect carries no portfolio parameter",
  !page.includes('redirect("/login?portfolio='))
ok("root page surfaces FX provenance (fxInfo) on the dashboard",
  page.includes("fxInfo") && page.includes("STALE fallback"))

const login = read("app/login/page.tsx")
ok("login page has no portfolio-specific branding map",
  !login.includes("PORTFOLIO_META") && !login.includes("PORTFOLIO_MARK"))
ok("login page does not read a ?portfolio= parameter",
  !login.includes('searchParams.get("portfolio")'))
ok("login page is portfolio-neutral by name",
  login.includes("Atlas Universe") && !login.includes('"Atlas Core"') && !login.includes('"Silicon Brick Road"'))

const fx = read("lib/fx-cache.ts")
ok("FX fallback is typed as stale with a fallbackSince timestamp",
  fx.includes("fallbackSince") && fx.includes("stale: true"))
ok("FX tries a second live source before the hardcoded fallback",
  fx.includes("er-api") && fx.includes("fetchYahooRate"))
ok("FX logs a warning when the fallback has been in use >24h",
  fx.includes("FALLBACK_ALERT_AFTER_MS") && fx.includes(">24h"))

const sbr = read("components/sbr/sbr-dashboard.tsx")
ok("SBR latest snapshot is the maximum date across holdings",
  sbr.includes("(!d || s > d) ? s : d"))
ok("SBR shows a snapshot-age warning at >=7 days",
  sbr.includes("snapshotAgeDays >= 7"))

const monthly = read("app/api/cron/monthly/route.ts")
ok("monthly cron nudges SBR when snapshots are >=7 days old",
  monthly.includes("snapshotAgeDays >= 7"))

// ── Follow-up enhancements (PR #118, second batch) ─────────────────────────
const mw = read("proxy.ts")
ok("proxy enforces auth per route (see check-auth-enforcement.ts)",
  mw.includes("jwtVerify") && mw.includes("atlas_session"))

const fxHistory = read("lib/fx-history.ts")
ok("FX history persists every fresh fetch (durable fallback alerting)",
  fxHistory.includes("FxRateEvent") && fxHistory.includes("getDurableFallbackSince"))
ok("SBR FX reference is the median live rate, not a hardcoded number",
  fxHistory.includes("getFxReferenceRate") && fxHistory.includes("median"))
ok("FX fallback alert is durable (>24h from the record, not module state)",
  fxHistory.includes("checkFxFallbackAlert") && fxHistory.includes("FALLBACK_ALERT_AFTER_MS"))

ok("FX tries Finnhub forex before er-api.com",
  fx.includes("finnhub-live") && fx.includes("fetchFinnhubRate"))
ok("Yahoo quote time is used as the FX as-of timestamp",
  fx.includes("regularMarketTime"))

const sbrFx = read("components/sbr/sbr-dashboard.tsx")
ok("SBR dashboard no longer has a hardcoded 1.35 FX reference",
  !sbr.includes("FX_REFERENCE_USDSGD = 1.35"))
ok("SBR FX deviation uses the history-based reference rate",
  sbr.includes("getFxReferenceRate"))

const pageBudget = read("app/page.tsx")
ok("dashboard live-price step is deadline-bound (render budget)",
  pageBudget.includes("withDeadline") && pageBudget.includes("DASHBOARD_RENDER_BUDGET_MS"))

ok("weekly SBR freshness cron exists",
  read("app/api/cron/weekly/route.ts").includes("buildFreshnessAlerts"))
ok("daily cron appends freshness alerts to the digest",
  read("app/api/cron/daily/route.ts").includes("buildFreshnessAlerts"))
ok("secrets rotation cadence is documented",
  read("docs/secrets-rotation.md").includes("Rotation cadence"))

console.log(`\n${passes} passed, ${failures} failed`)
if (failures > 0) process.exit(1)
