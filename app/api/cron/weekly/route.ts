import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { constitutionIdForEmail } from "@/lib/constitutions"
import { authorizeCron } from "@/lib/cron-auth"
import { emailConfigured, sendFreshnessAlertEmail } from "@/lib/email"
import { buildFreshnessAlerts, getSbrSnapshotAgeDays } from "@/lib/freshness-alerts"

export const maxDuration = 60
export const dynamic = "force-dynamic"

// Weekly scheduled job — SBR freshness cadence (enhancement #4).
//
// The monthly reminder (14th) was the only SBR nudge, so a book that went
// stale on the 15th sat unflagged for a month. This job runs weekly and
// emails the SBR owner only when the book is >=7 days old, plus a durable
// FX-fallback alert (over 24h on a hardcoded rate) to either owner.
//
// Scheduled in vercel.json (same as the other cron routes):
// { "path": "/api/cron/weekly", "schedule": "0 1 * * 1" }
// — Mondays 01:00 UTC = 09:00 SGT. Auth: Bearer CRON_SECRET header,
// same as the other cron routes. The cron only runs once this branch
// is merged and deployed; until then the route exists but is unscheduled.
export async function GET(req: Request) {
  const authError = authorizeCron(req)
  if (authError) return authError

  if (!emailConfigured()) {
    return NextResponse.json({ ran: false, reason: "RESEND_API_KEY not set" })
  }

  const users = await db.user.findMany({ select: { id: true, email: true, name: true } })
  const results: Array<{ userId: string; emailed: boolean; reason?: string }> = []

  for (const u of users) {
    const portfolioId = constitutionIdForEmail(u.email)
    try {
      const alerts = await buildFreshnessAlerts(u.id, portfolioId)
      // Weekly cadence is only for the SBR snapshot nudge and the durable
      // FX-fallback breach. A sub-24h FX watch is visible on the dashboard
      // and in the daily digest; it does not earn a weekly email on its own.
      const weekly = alerts.filter(
        (a) => a.title === "SBR values are stale" || (a.title.startsWith("FX fallback") && a.severity === "breach"),
      )
      if (weekly.length === 0) {
        results.push({ userId: u.id, emailed: false, reason: "nothing stale" })
        continue
      }
      const age = portfolioId === "silicon-brick-road" ? await getSbrSnapshotAgeDays(u.id) : null
      const r = await sendFreshnessAlertEmail(u.email, u.name, portfolioId, weekly, age)
      results.push({ userId: u.id, emailed: !r.skipped, reason: r.skipped ? r.reason : undefined })
    } catch (e) {
      results.push({ userId: u.id, emailed: false, reason: e instanceof Error ? e.message : "unknown error" })
    }
  }

  return NextResponse.json({ ran: true, at: new Date().toISOString(), results })
}
