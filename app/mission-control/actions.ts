"use server"

import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { activePortfolioContext } from "@/lib/active-portfolio"
import { assertCanMutateOwner } from "@/lib/mutation-auth"
import { formatSweepLogDetails } from "@/lib/mission-control-sweeps"

/**
 * Persist one Mission Control sweep to the governance audit trail (Art. XXII).
 *
 * Sweeps and their history used to live only in React state — nothing survived a page
 * reload, so there was no durable answer to "when was this book last verified compliant."
 * Written only when the owner presses SWEEP ALL / RUN ALL (dispatchAll is exclusively a
 * click handler) — never on page load, never automatically.
 *
 * The flagged list is embedded as compact JSON after a `[sweep]` marker, same convention
 * as logThisMonthExecution's `[this-month:YYYY-MM]` marker: GovernanceLog.details is a
 * plain-text field with no structured-data column, so a parseable marker is how this
 * codebase already round-trips small structured facts through it.
 */
export async function recordGovernanceSweep(input: {
  totalAgents: number
  flagged: Array<{ name: string; msg: string }>
}): Promise<{ success?: true; error?: string }> {
  const session = await getSession()
  if (!session) return { error: "Unauthenticated." }
  const active = await activePortfolioContext(session)
  try { assertCanMutateOwner(session, active.owner.id) } catch (error) {
    return { error: error instanceof Error ? error.message : "Read-only access." }
  }

  const isSbr = active.constitutionId === "silicon-brick-road"
  const details = formatSweepLogDetails({ total: input.totalAgents, unit: isSbr ? "helpers" : "agents", flagged: input.flagged })

  await db.governanceLog.create({
    data: { userId: active.owner.id, event: "GOVERNANCE_SWEEP_RUN", details },
  })

  revalidatePath("/mission-control")
  return { success: true }
}
