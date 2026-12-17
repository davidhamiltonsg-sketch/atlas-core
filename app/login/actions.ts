"use server"

import { redirect } from "next/navigation"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import { createSession, setPortfolioHint } from "@/lib/session"
import { setActivePortfolio } from "@/lib/active-portfolio"
import { constitutionIdForEmail } from "@/lib/constitutions"
import { isBlockedEmail } from "@/lib/access"
import { clearHits, clientIp, limitedFor, recordHit } from "@/lib/rate-limit"

// Failed attempts are limited per IP and, more loosely, per account so that
// rotating IPs does not give unlimited guesses.
const MAX_PER_IP = 5
const MAX_PER_EMAIL = 20
const WINDOW_MS = 15 * 60 * 1000

// Compared against when the account does not exist, so both paths cost the same.
let dummyHash: Promise<string> | undefined

export async function loginAction(formData: FormData) {
  const email = (formData.get("email") as string)?.trim().toLowerCase()
  const password = formData.get("password") as string

  if (!email || !password) {
    return { error: "Email and password are required." }
  }

  const ipKey = `login:ip:${await clientIp()}`
  const emailKey = `login:email:${email}`
  const wait = Math.max(limitedFor(ipKey, MAX_PER_IP), limitedFor(emailKey, MAX_PER_EMAIL))
  if (wait > 0) {
    return { error: `Too many failed attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.` }
  }

  // Scoped to the columns the login flow uses. An unscoped read makes Prisma name every
  // scalar, so a column present in schema.prisma but not yet migrated into the live Turso
  // database takes down LOGIN ITSELF — and an unloginable app puts every other runtime
  // schema guard out of reach.
  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true, role: true, passwordHash: true },
  })
  const valid = await bcrypt.compare(password, user?.passwordHash ?? await (dummyHash ??= bcrypt.hash("no-such-user", 12)))
  if (!user || !valid || isBlockedEmail(user.email)) {
    recordHit(ipKey, WINDOW_MS)
    recordHit(emailKey, WINDOW_MS)
    return { error: "Invalid email or password." }
  }

  clearHits(ipKey)
  clearHits(emailKey)

  await createSession({
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  })
  const defaultPortfolio = user.role === "admin" ? "atlas-core" : constitutionIdForEmail(user.email)
  await setPortfolioHint(defaultPortfolio)
  await setActivePortfolio(defaultPortfolio)

  redirect("/")
}
