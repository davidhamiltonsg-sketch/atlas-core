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
    headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    headerStore.get("x-real-ip") ??
    "unknown"

  // Rate-limited requests still return success — no enumeration signal.
  if (isRateLimited(ip)) return { success: true }

  const email = (formData.get("email") as string)?.trim().toLowerCase()

  if (!email) return { error: "Email is required." }

  // Scoped for the same reason as the login read — the reset flow must not depend on the
  // live database's migration state.
  const user = await db.user.findUnique({ where: { email }, select: { id: true, email: true, name: true } })

  // Always return success to avoid email enumeration
  if (!user || isBlockedEmail(user.email)) return { success: true }

  // Delete any existing tokens for this user
  await db.passwordResetToken.deleteMany({ where: { userId: user.id } })

  // Create a new token (1-hour expiry)
  const token = crypto.randomBytes(32).toString("hex")
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000)

  // Only the digest is stored, so a database leak does not hand out usable reset links.
  await db.passwordResetToken.create({
    data: { userId: user.id, token: hashResetToken(token), expiresAt },
  })

  try {
    await sendPasswordResetEmail(user.email, user.name, token)
  } catch (err) {
    // Logged server-side only. Returning an error here would leak registration:
    // this branch is reachable ONLY when the email belongs to a real user (an
    // unregistered email returns success above, before any send is attempted),
    // so a visible failure would confirm the address is registered. The page
    // already says "If that email is registered, you'll receive a reset link
    // shortly" — the honest wording for both cases.
    console.error("Failed to send reset email:", err)
  }

  return { success: true }
}
