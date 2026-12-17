"use server"

import { redirect } from "next/navigation"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import { createSession } from "@/lib/session"
import { isBlockedEmail } from "@/lib/access"
import { hashResetToken, RESET_TOKEN_PREFIX } from "@/lib/reset-token"

export async function resetPasswordAction(formData: FormData) {
  const token = formData.get("token") as string
  const password = formData.get("password") as string
  const confirm = formData.get("confirm") as string

  if (!token) return { error: "Invalid reset link." }
  if (!password || password.length < 8) return { error: "Password must be at least 8 characters." }
  if (password !== confirm) return { error: "Passwords do not match." }

  // Tokens are stored hashed. Also accept a raw match so links issued by the previous release
  // (plaintext rows in the shared database) keep working for their one-hour lifetime.
  const record =
    (await db.passwordResetToken.findUnique({ where: { token: hashResetToken(token) }, include: { user: true } })) ??
    (token.startsWith(RESET_TOKEN_PREFIX) ? null : await db.passwordResetToken.findUnique({ where: { token }, include: { user: true } }))

  if (!record || isBlockedEmail(record.user.email)) return { error: "Invalid or already-used reset link." }
  if (record.expiresAt < new Date()) {
    await db.passwordResetToken.delete({ where: { id: record.id } })
    return { error: "This reset link has expired. Please request a new one." }
  }

  const passwordHash = await bcrypt.hash(password, 12)

  // Consume the token first so two concurrent requests cannot both use it.
  const consumed = await db.passwordResetToken.deleteMany({ where: { id: record.id } })
  if (consumed.count !== 1) return { error: "Invalid or already-used reset link." }

  await db.user.update({
    where: { id: record.userId },
    data: { passwordHash, updatedAt: new Date() },
  })

  // Log them in immediately after reset
  await createSession({
    userId: record.user.id,
    email: record.user.email,
    name: record.user.name,
    role: record.user.role,
  })

  redirect("/")
}
