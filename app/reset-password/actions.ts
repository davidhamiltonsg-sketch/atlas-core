"use server"

import { redirect } from "next/navigation"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import { createSession } from "@/lib/session"
import { isBlockedEmail } from "@/lib/access"
import { hashResetToken } from "@/lib/reset-token"

export async function resetPasswordAction(formData: FormData) {
  const token = formData.get("token") as string
  const password = formData.get("password") as string
  const confirm = formData.get("confirm") as string

  if (!token) return { error: "Invalid reset link." }
  if (!password || password.length < 8) return { error: "Password must be at least 8 characters." }
  if (password !== confirm) return { error: "Passwords do not match." }

  const record = await db.passwordResetToken.findUnique({
    where: { token: hashResetToken(token) },
    select: {
      id: true,
      userId: true,
      expiresAt: true,
      user: { select: { id: true, email: true, name: true, role: true } },
    },
  })

  if (!record || isBlockedEmail(record.user.email)) return { error: "Invalid or already-used reset link." }
  if (record.expiresAt < new Date()) {
    await db.passwordResetToken.deleteMany({ where: { id: record.id } })
    return { error: "This reset link has expired. Please request a new one." }
  }

  const passwordHash = await bcrypt.hash(password, 12)

  const changed = await db.$transaction(async (tx) => {
    const consumed = await tx.passwordResetToken.deleteMany({
      where: { id: record.id, expiresAt: { gt: new Date() } },
    })
    if (consumed.count !== 1) return false
    await tx.user.update({
      where: { id: record.userId },
      data: { passwordHash, updatedAt: new Date() },
      select: { id: true },
    })
    await tx.passwordResetToken.deleteMany({ where: { userId: record.userId } })
    return true
  })
  if (!changed) return { error: "Invalid or already-used reset link." }

  // Log them in immediately after reset
  await createSession({
    userId: record.user.id,
    email: record.user.email,
    name: record.user.name,
    role: record.user.role,
  })

  redirect("/")
}
