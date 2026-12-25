"use server"
import { getSession } from "@/lib/session"
import { activePortfolioContext } from "@/lib/active-portfolio"
import { assertCanMutateOwner } from "@/lib/mutation-auth"
import { updatePaper } from "@/lib/paper-store"
import { sleeves } from "@/lib/atlas-shadow"
import type { Quotes } from "@/lib/paper-book"

export async function refreshPaper(form?: FormData) {
  const session = await getSession()
  if (!session) throw Error("Sign in again")
  const active = await activePortfolioContext(session)
  if (active.constitutionId !== "atlas-core") throw Error("Atlas only")
  assertCanMutateOwner(session, active.owner.id)
  const manual: Quotes = {}
  if (form) {
    const day = String(form.get("day"))
    const age = Date.now() - Date.parse(day + "T00:00:00Z")
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(age) || age < 0 || age > 7 * 86400000)
      throw Error("Invalid date")
    for (const ticker of sleeves) {
      const input = form.get(ticker)
      if (!input) continue
      const price = Number(input)
      if (!Number.isFinite(price) || price <= 0 || price > 1e6) throw Error("Invalid price")
      manual[ticker] = { price, day, manual: true }
    }
  }
  return updatePaper(active.owner.id, manual)
}
