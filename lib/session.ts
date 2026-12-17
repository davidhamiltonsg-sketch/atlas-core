import { createHash } from "node:crypto"
import { SignJWT, jwtVerify } from "jose"
import { cookies } from "next/headers"
import { db } from "@/lib/db"
import { isBlockedEmail } from "@/lib/access"

// Ties a token to the password it was issued under: changing or resetting the
// password (or deleting the user) revokes every outstanding session.
function passwordStamp(passwordHash: string): string {
  return createHash("sha256").update(passwordHash).digest("base64url").slice(0, 22)
}

function getSecret(): Uint8Array {
  const rawSecret = process.env.SESSION_SECRET ?? (process.env.NODE_ENV === "production" ? "" : "atlas-core-local-development-only")
  if (!rawSecret) {
    // Validate when authentication is used, not while Next.js examines the module graph.
    // Production requests still fail closed; builds do not require runtime secrets.
    throw new Error("[atlas-core] SESSION_SECRET env var is not set.")
  }
  return new TextEncoder().encode(rawSecret)
}
const COOKIE = "atlas_session"
const EXPIRES_IN = 60 * 60 * 24 * 7 // 7 days

export interface SessionPayload {
  userId: string
  email: string
  name: string
  role: string
}

export async function createSession(payload: SessionPayload) {
  // Scoped select: must not depend on the live database's migration state (see login action).
  const user = await db.user.findUnique({ where: { id: payload.userId }, select: { passwordHash: true } })
  if (!user) throw new Error("[atlas-core] Cannot create a session for an unknown user.")

  const token = await new SignJWT({ ...payload, pwd: passwordStamp(user.passwordHash) })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${EXPIRES_IN}s`)
    .sign(getSecret())

  const cookieStore = await cookies()
  cookieStore.set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: EXPIRES_IN,
    path: "/",
  })
}

export async function getSession(): Promise<SessionPayload | null> {
  try {
    const cookieStore = await cookies()
    const token = cookieStore.get(COOKIE)?.value
    if (!token) return null
    const { payload } = await jwtVerify(token, getSecret(), { algorithms: ["HS256"] })
    if (typeof payload.userId !== "string") return null
    // Identity and role come from the database, so demotions, deletions and blocks apply at once.
    const user = await db.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, email: true, name: true, role: true, passwordHash: true },
    })
    if (!user || isBlockedEmail(user.email) || payload.pwd !== passwordStamp(user.passwordHash)) return null
    return { userId: user.id, email: user.email, name: user.name, role: user.role }
  } catch {
    return null
  }
}

export async function deleteSession() {
  const cookieStore = await cookies()
  cookieStore.delete(COOKIE)
}

// ─── Portfolio hint ─────────────────────────────────────────────────────────
// A small, non-httpOnly cookie recording which constitution the signed-in user
// belongs to. It carries no auth value (the real session lives in the signed
// JWT above) — it exists purely so the loading splash can show the right
// single brand mark instead of the "which portfolio?" dual splash once a user
// is known, without an extra DB round trip during a Suspense fallback.
const HINT_COOKIE = "portfolio_hint"

export async function setPortfolioHint(constitutionId: "atlas-core" | "silicon-brick-road") {
  const cookieStore = await cookies()
  cookieStore.set(HINT_COOKIE, constitutionId, {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: EXPIRES_IN,
    path: "/",
  })
}

export async function clearPortfolioHint() {
  const cookieStore = await cookies()
  cookieStore.delete(HINT_COOKIE)
}

export async function getPortfolioHint(): Promise<"atlas-core" | "silicon-brick-road" | null> {
  const cookieStore = await cookies()
  const value = cookieStore.get(HINT_COOKIE)?.value
  return value === "atlas-core" || value === "silicon-brick-road" ? value : null
}
