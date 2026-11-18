import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildGovernanceDigest } from "@/lib/governance-digest"
import { buildSbrDigest } from "@/lib/sbr-digest"
import { constitutionIdForEmail } from "@/lib/constitutions"
import { authorizeCron } from "@/lib/cron-auth"
import { refreshEtfLookThrough } from "@/lib/look-through-refresh"
import { ensureRuntimeSchema } from "@/lib/db-schema-guard"
import { buildFreshnessAlerts } from "@/lib/freshness-alerts"
import {
  sendGovernanceDigestEmail,
  sendSbrDigestEmail,
  sendCrashProtocolEmail,
  emailConfigured,
} from "@/lib/email"

export const maxDuration = 60
export const dynamic = "force-dynamic"

// Daily scheduled job — evaluates each user's portfolio against their constitution's
// rules and emails when there is something to act on.
//
// Atlas Core users → buildGovernanceDigest + sendGovernanceDigestEmail
// SBR users        → buildSbrDigest + sendSbrDigestEmail
// Crash protocol   → separate sendCrashProtocolEmail if threshold is breached
//
// Auth: Bearer CRON_SECRET header (sent automatically by Vercel Cron; set manually
// in Railway cron configuration).
export async function GET(req: Request) {
  const authError = authorizeCron(req)
  if (authError) return authError

  // The refresh upserts LookThroughRefreshAttempt rows; make sure the table
  // exists on Turso before the first run after deploy (the schema guard is
  // the safety net until the migration is applied by hand).
  await ensureRuntimeSchema()

  // Live look-through refresh BEFORE the digests, so today's §4 concentration
  // estimates are computed from the funds' current compositions, not last
  // quarter's fact sheets. Failure is non-fatal: the digests fall back to the
  // most recent stored weights and the freshness logic flags the age.
  let lookThrough: { updated: string[]; errors: string[] } | { error: string }
  try {
    lookThrough = await refreshEtfLookThrough()
  } catch (e) {
    console.error("[cron/daily] look-through refresh threw", e)
    lookThrough = { error: e instanceof Error ? e.message : "look-through refresh failed" }
  }

  const users = await db.user.findMany({ select: { id: true, email: true } })
  const results: Array<{
    userId: string
    portfolio: string
    actionable: boolean
    emailed: boolean
    items: number
    reason?: string
  }> = []

  for (const u of users) {
    const portfolioId = constitutionIdForEmail(u.email)

    if (portfolioId === "silicon-brick-road") {
      // ── SBR path ──────────────────────────────────────────────────────────
      // Failure is non-fatal to the loop: one user's bad/missing data must not
      // crash the whole cron and skip every other user's email.
      let digest: Awaited<ReturnType<typeof buildSbrDigest>>
      try {
        digest = await buildSbrDigest(u.id)
      } catch (e) {
        results.push({
          userId: u.id,
          portfolio: "sbr",
          actionable: false,
          emailed: false,
          items: 0,
          reason: `digest build failed: ${e instanceof Error ? e.message : "unknown"}`,
        })
        continue
      }
      if (!digest) {
        results.push({ userId: u.id, portfolio: "sbr", actionable: false, emailed: false, items: 0, reason: "no digest" })
        continue
      }

      // Freshness observability (#7): FX fallback use and SBR snapshot age
      // reach David in the digest he already gets, not only in console.warn
      // and an on-page banner. Appending here also makes the digest
      // actionable, so it is actually emailed when something is stale.
      // Weekly cadence (#4): the SBR snapshot item is added on Mondays only
      // (the weekly cron covers the other days' nudge), while an FX breach
      // is added every day it persists.
      {
        const freshness = await buildFreshnessAlerts(u.id, "silicon-brick-road")
        const isMonday = new Date().getDay() === 1
        const toAdd = freshness.filter((i) => i.title.startsWith("FX fallback") || (isMonday && i.title === "SBR values are stale"))
        if (toAdd.length > 0) {
          digest.items.push(...toAdd)
          digest.actionable = true
        }
      }

      let emailed = false
      let reason: string | undefined
      if (digest.actionable && emailConfigured()) {
        try {
          const r = await sendSbrDigestEmail(
            digest.user.email,
            digest.user.name,
            digest.items,
            digest.nextMove,
            digest.phase,
            digest.totalValue,
          )
          emailed = !r.skipped
          if (r.skipped) reason = r.reason
        } catch (e) {
          reason = e instanceof Error ? e.message : "email failed"
        }
      } else if (!emailConfigured()) {
        reason = "RESEND_API_KEY not set"
      } else {
        reason = "nothing actionable"
      }

      results.push({ userId: u.id, portfolio: "sbr", actionable: digest.actionable, emailed, items: digest.items.length, reason })

    } else {
      // ── Atlas Core path ────────────────────────────────────────────────────
      // Failure is non-fatal to the loop: one user's bad/missing data must not
      // crash the whole cron and skip every other user's email.
      let digest: Awaited<ReturnType<typeof buildGovernanceDigest>>
      try {
        digest = await buildGovernanceDigest(u.id)
      } catch (e) {
        results.push({
          userId: u.id,
          portfolio: "atlas",
          actionable: false,
          emailed: false,
          items: 0,
          reason: `digest build failed: ${e instanceof Error ? e.message : "unknown"}`,
        })
        continue
      }
      if (!digest) {
        results.push({ userId: u.id, portfolio: "atlas", actionable: false, emailed: false, items: 0, reason: "no digest" })
        continue
      }

      // Freshness observability (#7): a durable FX fallback is an Atlas
      // problem too — append it to the digest so it is emailed, not only
      // logged and bannered.
      {
        const freshness = await buildFreshnessAlerts(u.id, "atlas-core")
        if (freshness.length > 0) {
          digest.items.push(...freshness)
          digest.actionable = true
        }
      }

      let emailed = false
      let reason: string | undefined

      // Crash discipline: send the dedicated urgent email once, when the −25% threshold
      // is freshly crossed (the digest keeps reporting it daily while it stays breached).
      // Gated on a LIVE feed. crashNewlyTriggered compares the two most recent snapshot
      // days; once the feed stalls those two stop advancing, the "freshly crossed" test
      // stays true, and the urgent crash email re-sends every single day. A stale feed
      // makes the comparison meaningless anyway — the digest still reports the drawdown.
      const feedIsLive = digest.snapshotAgeDays !== null && digest.snapshotAgeDays <= 1
      if (digest.drawdownPct !== null && digest.crashNewlyTriggered && feedIsLive && emailConfigured()) {
        try {
          await sendCrashProtocolEmail(digest.user.email, digest.user.name, digest.drawdownPct)
          emailed = true
          reason = `crash protocol email sent (drawdown ${digest.drawdownPct.toFixed(1)}%)`
        } catch (e) {
          reason = `crash protocol email failed: ${e instanceof Error ? e.message : "unknown"}`
        }
      }

      // Regular governance digest — also send if actionable (the crash items are already in digest.items).
      if (digest.actionable && emailConfigured() && !emailed) {
        try {
          const r = await sendGovernanceDigestEmail(digest.user.email, digest.user.name, digest.items)
          emailed = !r.skipped
          if (r.skipped) reason = r.reason
        } catch (e) {
          reason = e instanceof Error ? e.message : "email failed"
        }
      } else if (!emailConfigured()) {
        reason = "RESEND_API_KEY not set"
      } else if (!digest.actionable && !emailed) {
        reason = "nothing actionable"
      }

      results.push({ userId: u.id, portfolio: "atlas", actionable: digest.actionable, emailed, items: digest.items.length, reason })
    }
  }

  return NextResponse.json({ ran: true, at: new Date().toISOString(), lookThrough, results })
}
