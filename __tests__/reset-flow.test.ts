import { test, vi, expect } from "vitest"
import { PrismaClient } from "@prisma/client"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const mail = vi.hoisted(() => vi.fn())
vi.mock("@/lib/email", () => ({ sendPasswordResetEmail: mail }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw Error("redirected")
  },
}))
vi.mock("@/lib/session", () => ({ createSession: vi.fn(), setPortfolioHint: vi.fn() }))
vi.mock("@/lib/active-portfolio", () => ({ setActivePortfolio: vi.fn() }))

test("a failed resend preserves the first link, a reset consumes it, and the new password works", async () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-reset-"))
  const db = new PrismaClient({ adapter: new PrismaLibSql({ url: "file:" + join(dir, "test.db") }) })
  vi.doMock("@/lib/db", () => ({ db }))
  try {
    await db.$executeRawUnsafe(
      "CREATE TABLE User(id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT, role TEXT, passwordHash TEXT, updatedAt DATETIME)",
    )
    await db.$executeRawUnsafe(
      "CREATE TABLE PasswordResetToken(id TEXT PRIMARY KEY, userId TEXT, token TEXT UNIQUE, expiresAt DATETIME, createdAt DATETIME DEFAULT CURRENT_TIMESTAMP)",
    )
    await db.$executeRawUnsafe(
      "INSERT INTO User VALUES ('test','test@example.org','Test','admin','unused',CURRENT_TIMESTAMP)",
    )
    const { forgotPasswordAction } = await import("@/app/forgot-password/actions")
    const { resetPasswordAction } = await import("@/app/reset-password/actions")
    const { loginAction } = await import("@/app/login/actions")
    const data = new FormData()
    data.set("email", "test@example.org")
    await forgotPasswordAction(data)
    const token = mail.mock.calls[0][2]
    mail.mockResolvedValueOnce({ skipped: true })
    expect(await forgotPasswordAction(data)).toEqual({ success: true })
    expect(await db.passwordResetToken.count()).toBe(1)
    data.set("token", token)
    data.set("password", "test-only-password")
    data.set("confirm", "test-only-password")
    await expect(resetPasswordAction(data)).rejects.toThrow("redirected")
    expect((await resetPasswordAction(data)).error).toMatch(/already-used/)
    await expect(loginAction(data)).rejects.toThrow("redirected")
  } finally {
    await db.$disconnect()
    rmSync(dir, { recursive: true, force: true })
  }
}, 15000)
