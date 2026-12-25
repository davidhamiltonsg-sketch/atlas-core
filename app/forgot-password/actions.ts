"use server"

import crypto from "crypto"
import { headers } from "next/headers"
import { db } from "@/lib/db"
import { sendPasswordResetEmail } from "@/lib/email"
import { isBlockedEmail } from "@/lib/access"
import { hashResetToken } from "@/lib/reset-token"

// ── Simple in-memory rate limiter ────────────────────────────────────────────
// Same tradeoff as app/login/actions.ts: per-instance, resets after WINDOW_MS.
// Good enough for a personal app; caps repeated reset-email sends to a known
// address (email-bombing / Resend-quota exhaustion), not a multi-instance guard.
const MAX_ATTEMPTS = 5
const WINDOW_MS = 10 * 60 * 1000 // 10 minutes

const rateLimitMap = new Map<string, { attempts: number; firstAttempt: number }>()

function isRateLimited(ip: string): boolean {
  const now = Date.now()
  const entry = rateLimitMap.get(ip)
  if (!entry || now - entry.firstAttempt > WINDOW_MS) {
    rateLimitMap.set(ip, { attempts: 1, firstAttempt: now })
    return false
  }
  entry.attempts += 1
  return entry.attempts > MAX_ATTEMPTS
}
// ─────────────────────────────────────────────────────────────────────────────

export async function forgotPasswordAction(formData: FormData) {
  const headerStore = await headers()
  const ip =
    headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ?? headerStore.get("x-real-ip") ?? "unknown"

  // Rate-limited requests still return success — no enumeration signal.
  if (isRateLimited(ip)) return { success: true }

  const email = (formData.get("email") as string)?.trim().toLowerCase()

  if (!email) return { error: "Email is required." }

  // Scoped for the same reason as the login read — the reset flow must not depend on the
  // live database's migration state.
  const user = await db.user.findUnique({ where: { email }, select: { id: true, email: true, name: true } })

  // Always return success to avoid email enumeration
  if (!user || isBlockedEmail(user.email)) return { success: true }

  // Keep the last working link until the provider accepts its replacement.
  const previous = await db.passwordResetToken.findMany({
    where: { userId: user.id },
    select: { id: true },
  })

  // Create a new token (1-hour expiry)
  const token = crypto.randomBytes(32).toString("hex")
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000)

  // Only the digest is stored, so a database leak does not hand out usable reset links.
  const pending = await db.passwordResetToken.create({
    data: { userId: user.id, token: hashResetToken(token), expiresAt },
  })

  try {
    const delivery = await sendPasswordResetEmail(user.email, user.name, token)
    if (delivery?.skipped) throw new Error("Reset mail unavailable")
  } catch (err) {
    await db.passwordResetToken.deleteMany({ where: { id: pending.id } })
    console.error(
      "[reset-mail] Delivery failed",
      err instanceof Error && err.message.startsWith("Reset mail") ? err.message : "provider unavailable",
    )
    return { success: true }
  }
  if (previous.length) {
    await db.passwordResetToken.deleteMany({
      where: { userId: user.id, id: { in: previous.map((row) => row.id) } },
    })
  }
  return { success: true }
}
