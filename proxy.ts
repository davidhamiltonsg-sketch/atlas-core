/**
 * Atlas Core — per-route auth enforcement (proxy).
 *
 * Next.js 16 renamed middleware.ts to proxy.ts; this file uses the
 * current proxy.ts convention (Node.js runtime, exported `proxy`
 * function). The old middleware.ts name still runs but is deprecated.
 *
 * Before this file existed auth was per-page: every page had to remember to
 * call getSession(), so any new route that forgot was public by default.
 * The middleware is the second line of defence — it runs before any page or
 * API route renders and redirects unauthenticated visitors to /login. It does
 * NOT replace the per-page getSession() checks: those stay, so a page is
 * still safe if middleware is ever bypassed or misconfigured. Defence in
 * depth, not a single gate.
 *
 * Public paths (no session required):
 * - /login, /forgot-password, /reset-password — the auth flow itself.
 * - /api/health — liveness probe; it already returns only { ok } to
 *   anonymous callers and full diagnostics to authenticated ones.
 * - /api/webhooks/ibkr-flex-email — verified by its own webhook secret, not
 *   by a user session (a webhook has no user to log in as).
 * - /api/cron/* — verified by the CRON_SECRET bearer header in each route
 *   (authorizeCron); a cron caller has no user session either.
 * - Static assets: /_next/*, /favicon.ico, /icon.svg.
 *
 * Everything else — every page and every other /api route, including
 * /api/admin/*, /api/reports/*, /api/smart-money/* and /api/sync-ibkr/* —
 * requires a valid atlas_session JWT.
 *
 * Auth properties, identical to lib/session.ts: jose HS256 JWT in the
 * httpOnly `atlas_session` cookie, 7-day expiry. Fail-closed: if
 * SESSION_SECRET is unset, no one gets in (except the public paths above).
 * In development the local-dev fallback in lib/session.ts does not apply
 * here — middleware has no dev secret, so a missing SESSION_SECRET in dev
 * also redirects to /login; set SESSION_SECRET in .env.local to work locally.
 */
import { NextResponse, type NextRequest } from "next/server"
import { jwtVerify } from "jose"

const COOKIE = "atlas_session"

const PUBLIC_PREFIXES = [
  "/login",
  "/forgot-password",
  "/reset-password",
  "/api/health",
  "/api/webhooks/ibkr-flex-email",
  "/api/cron/",
]

function isPublicPath(pathname: string): boolean {
  if (pathname === "/") return false
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p))
}

async function hasValidSession(req: NextRequest): Promise<boolean> {
  const secret = process.env.SESSION_SECRET
  if (!secret) return false
  const token = req.cookies.get(COOKIE)?.value
  if (!token) return false
  try {
    await jwtVerify(token, new TextEncoder().encode(secret))
    return true
  } catch {
    return false
  }
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl
  if (isPublicPath(pathname)) return NextResponse.next()
  if (await hasValidSession(req)) return NextResponse.next()
  // API routes get a 401 JSON, not a redirect to an HTML login page — a
  // redirect would look like a successful (200) JSON fetch to the caller.
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 })
  }
  const loginUrl = req.nextUrl.clone()
  loginUrl.pathname = "/login"
  loginUrl.search = ""
  return NextResponse.redirect(loginUrl)
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
}
