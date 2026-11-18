/**
 * Out-of-band password reset, for an account whose email cannot receive mail.
 *
 * History: the seeded owner account used to be admin@atlas.local. `.local` is
 * a reserved mDNS TLD, so it was not routable mail and Resend could never
 * deliver to it — but /forgot-password returns success regardless
 * (deliberately, to block email enumeration), so the reset looked like it
 * worked while nothing arrived. The token was created either way; this script
 * read it back out of the database instead of out of an inbox. On 18 Nov 2026
 * David retired that address: the Atlas login is davidhamiltonsg@gmail.com,
 * a real mailbox, so /forgot-password now reaches an inbox and this script is
 * a fallback for a lost inbox, not the only path. It still reads the token
 * back out of the database.
 *
 *   npx tsx scripts/admin-reset.ts                          # mint a reset link
 *   npx tsx scripts/admin-reset.ts --user other@example.com # for a different account
 *   npx tsx scripts/admin-reset.ts --set-email me@gmail.com # repoint at a real inbox
 *   NEW_PASSWORD='...' npx tsx scripts/admin-reset.ts --set-password
 *
 * The link is the default because it reuses the app's own reset flow: the password is typed
 * into the browser, never into a shell argument or a process environment. --set-email falls
 * through to it, so repointing the address and getting a link is one command.
 *
 * Run from the project root, against whatever DATABASE_URL points at. There is no dry-run —
 * every mode writes.
 */
import crypto from "node:crypto"
import { PrismaClient } from "@prisma/client"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import bcrypt from "bcryptjs"
import "dotenv/config"
import { REGISTERED_CONSTITUTION_EMAILS } from "../lib/constitutions"

const url = process.env.DATABASE_URL
if (!url) throw new Error("DATABASE_URL is not set. Run this from the project root, where .env lives.")
const prisma = new PrismaClient({ adapter: new PrismaLibSql({ url, authToken: process.env.DATABASE_AUTH_TOKEN }) })

const args = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? undefined : args[i + 1]
}

const email = (flag("user") ?? "davidhamiltonsg@gmail.com").trim().toLowerCase()
const newEmail = flag("set-email")?.trim().toLowerCase()
const setPassword = args.includes("--set-password")
const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"

// Matches app/reset-password/actions.ts — one hour, and bcrypt cost 12. Kept in step with
// that file: a reset minted here must behave exactly like one minted by the email flow.
const TOKEN_TTL_MS = 60 * 60 * 1000
const BCRYPT_COST = 12

async function main() {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true, role: true },
  })

  if (!user) {
    const all = await prisma.user.findMany({ select: { email: true, role: true }, orderBy: { email: "asc" } })
    console.error(`No account with email ${email}. Accounts on this database:`)
    for (const u of all) console.error(`  ${u.email}  (${u.role})`)
    process.exitCode = 1
    return
  }

  console.log(`Account: ${user.name} <${user.email}> [${user.role}]`)

  if (newEmail) {
    const clash = await prisma.user.findUnique({ where: { email: newEmail }, select: { id: true, name: true } })
    if (clash && clash.id !== user.id) {
      console.error(`Cannot repoint: ${newEmail} already belongs to another account (${clash.name}).`)
      console.error("Delete or rename that account first, or pick a different address.")
      process.exitCode = 1
      return
    }

    // Constitution ownership is keyed off the email address, not a column, so changing the
    // address moves the account between constitutions. An unregistered address falls through
    // to the atlas-core default (lib/constitutions.ts constitutionIdForEmail) — which is
    // silent, and wrong for an SBR owner. Refuse rather than route by accident.
    if (!REGISTERED_CONSTITUTION_EMAILS.includes(newEmail)) {
      console.error(`\n${newEmail} is not registered in CONSTITUTION_BY_EMAIL (lib/constitutions.ts).`)
      console.error("Constitution ownership is resolved from the email address, so an unregistered")
      console.error("address would silently default to atlas-core. Registered addresses:")
      for (const e of REGISTERED_CONSTITUTION_EMAILS) console.error(`  ${e}`)
      console.error("\nAdd the new address to CONSTITUTION_BY_EMAIL first, then re-run.")
      process.exitCode = 1
      return
    }

    await prisma.user.update({ where: { id: user.id }, data: { email: newEmail, updatedAt: new Date() } })
    console.log(`Email changed to ${newEmail} — /forgot-password now reaches a real inbox.`)
    console.log("Log in with the new address from here on.")
    console.log("Note: scripts/ci-seed.ts still seeds davidhamiltonsg@gmail.com for the Playwright suite; that is a separate CI database and is unaffected.")
  }

  if (setPassword) {
    const password = process.env.NEW_PASSWORD
    if (!password || password.length < 8) {
      console.error("Set NEW_PASSWORD in the environment (at least 8 characters).")
      process.exitCode = 1
      return
    }
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST)
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash, updatedAt: new Date() } })
    // Any outstanding link would still be redeemable against the new password; revoke them.
    const { count } = await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } })
    console.log(`Password updated. ${count} outstanding reset link(s) revoked.`)
    return
  }

  // Default: mint the token the email would have carried, and print the URL directly.
  // deleteMany first, matching app/forgot-password/actions.ts — one live link per account.
  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } })
  const token = crypto.randomBytes(32).toString("hex")
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS)
  await prisma.passwordResetToken.create({ data: { userId: user.id, token, expiresAt } })

  console.log(`\nOpen this within the hour (expires ${expiresAt.toISOString()}):\n`)
  console.log(`  ${appUrl}/reset-password?token=${token}\n`)
  console.log("Single use — the app deletes the token and signs you in once the password is set.")
  if (appUrl === "http://localhost:3000") {
    console.log("(NEXT_PUBLIC_APP_URL is unset, so that host is a guess — swap in your real origin if you are resetting against the deployed app.)")
  }
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
