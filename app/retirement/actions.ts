"use server"

import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { activePortfolioContext } from "@/lib/active-portfolio"
import { assertCanMutateOwner } from "@/lib/mutation-auth"

// Retirement accounts have no broker API — the owner types in a balance and re-confirms it
// periodically (Sun Life HK MPF, Australian Retirement Trust super). Atlas-only: SBR's
// constitution has no equivalent account concept.

type ActionResult = { success: true } | { success: false; error: string }

const MAX_ABS_BALANCE = 50_000_000 // sanity ceiling, native currency
const VALID_JURISDICTIONS = new Set(["HK", "AU"])
const VALID_CURRENCIES = new Set(["HKD", "AUD"])

function parseAsOfDate(raw: string): Date | null {
  const d = new Date(raw)
  if (!Number.isFinite(d.getTime())) return null
  if (d.getTime() > Date.now() + 86_400_000) return null // tomorrow+ is a typo, not a plan
  return d
}

type AuthResult = { error: string } | { ownerId: string }

async function requireAtlasOwner(): Promise<AuthResult> {
  const session = await getSession()
  if (!session) return { error: "Not authenticated" }
  const active = await activePortfolioContext(session)
  if (active.constitutionId !== "atlas-core") {
    return { error: "Retirement accounts are an Atlas Core concept — not applicable to this portfolio." }
  }
  try { assertCanMutateOwner(session, active.owner.id) } catch (e) {
    return { error: e instanceof Error ? e.message : "Read-only access." }
  }
  return { ownerId: active.owner.id }
}

/** Create or update one retirement account, keyed by (owner, provider name). */
export async function upsertRetirementAccount(input: {
  provider: string
  jurisdiction: string
  currency: string
  balance: number
  asOf: string
  note?: string
}): Promise<ActionResult> {
  const auth = await requireAtlasOwner()
  if ("error" in auth) return { success: false, error: auth.error }

  const provider = input.provider.trim()
  if (!provider) return { success: false, error: "Enter the account/provider name." }
  const jurisdiction = input.jurisdiction.trim().toUpperCase()
  if (!VALID_JURISDICTIONS.has(jurisdiction)) return { success: false, error: "Jurisdiction must be HK or AU." }
  const currency = input.currency.trim().toUpperCase()
  if (!VALID_CURRENCIES.has(currency)) return { success: false, error: "Currency must be HKD or AUD." }
  const balance = Number(input.balance)
  if (!Number.isFinite(balance) || balance < 0 || balance > MAX_ABS_BALANCE) {
    return { success: false, error: "Enter a non-negative balance." }
  }
  const asOf = parseAsOfDate(input.asOf)
  if (!asOf) return { success: false, error: "Enter a valid confirmation date that is not in the future." }

  await db.retirementAccount.upsert({
    where: { userId_provider: { userId: auth.ownerId, provider } },
    create: { userId: auth.ownerId, provider, jurisdiction, currency, balance, asOf, note: input.note?.trim() || null },
    update: { jurisdiction, currency, balance, asOf, note: input.note?.trim() || null },
  })

  revalidatePath("/retirement")
  revalidatePath("/")
  return { success: true }
}

export async function deleteRetirementAccount(id: string): Promise<ActionResult> {
  const auth = await requireAtlasOwner()
  if ("error" in auth) return { success: false, error: auth.error }

  const account = await db.retirementAccount.findUnique({ where: { id } })
  if (!account || account.userId !== auth.ownerId) return { success: false, error: "Account not found." }

  await db.retirementAccount.delete({ where: { id } })
  revalidatePath("/retirement")
  revalidatePath("/")
  return { success: true }
}
