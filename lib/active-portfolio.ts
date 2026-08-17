import { cookies } from "next/headers"
import { db } from "@/lib/db"
import type { SessionPayload } from "@/lib/session"
import { canViewAllPortfolios, constitutionIdForEmail, type ConstitutionId } from "@/lib/constitutions"
import { ensureRuntimeSchema } from "@/lib/db-schema-guard"

const COOKIE = "active_portfolio"
export const SBR_OWNER_EMAIL = process.env.SBR_OWNER_EMAIL ?? "dutszm@gmail.com"

// The portfolio a user lands on by default: admins and mapped emails → Atlas Core,
// the SBR owner → Silicon Brick Road.
export function homePortfolioId(session: SessionPayload): ConstitutionId {
  return session.role === "admin" ? "atlas-core" : constitutionIdForEmail(session.email)
}

export async function activePortfolioId(session: SessionPayload): Promise<ConstitutionId> {
  const home = homePortfolioId(session)
  const value = (await cookies()).get(COOKIE)?.value
  if (value === "atlas-core" || value === "silicon-brick-road") {
    // Honor the switcher cookie only for the user's own portfolio, or for accounts
    // permitted to view all portfolios (admins, cross-view emails).
    if (value === home || canViewAllPortfolios(session.email, session.role)) return value
  }
  return home
}

export async function setActivePortfolio(id: ConstitutionId) {
  ;(await cookies()).set(COOKIE, id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 30,
    path: "/",
  })
}
export async function clearActivePortfolio(){;(await cookies()).delete(COOKIE)}

/**
 * Identity columns only. Prisma names every scalar explicitly in its SELECT, so an unscoped
 * read here would break on ANY column that exists in schema.prisma but not yet in the live
 * Turso database — taking down every page that resolves a portfolio owner, not just the
 * feature that added the column. Selecting the four fields consumers actually use makes
 * this query independent of the migration state entirely.
 */
const OWNER_IDENTITY = { id: true, email: true, name: true, role: true } as const

export async function portfolioOwner(id: ConstitutionId) {
  if (id === "silicon-brick-road") {
    return db.user.findUnique({ where: { email: SBR_OWNER_EMAIL }, select: OWNER_IDENTITY })
  }
  const atlasEmail=process.env.ATLAS_OWNER_EMAIL??process.env.ADMIN_EMAIL
  if(atlasEmail)return db.user.findUnique({where:{email:atlasEmail},select:OWNER_IDENTITY})
  return db.user.findFirst({ where: { role: "admin" }, orderBy: { createdAt: "asc" }, select: OWNER_IDENTITY })
}

export async function activePortfolioContext(session: SessionPayload) {
  // Guard here, not at each call site: every guarded page resolved its owner BEFORE calling
  // ensureRuntimeSchema(), so the guard could never fire first. Ordering that lives in the
  // shared helper cannot regress the next time a page is added.
  await ensureRuntimeSchema()
  const constitutionId = await activePortfolioId(session)
  const owner = await portfolioOwner(constitutionId)
  if (!owner) throw new Error(`${constitutionId === "atlas-core" ? "Atlas Core" : "Silicon Brick Road"} owner is not configured.`)
  return { constitutionId, owner }
}
