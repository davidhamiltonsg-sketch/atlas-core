import { screenshotMode } from "@/lib/ibkr-config"
import { NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { syncIbkrSnapshotsAllUsers, syncIbkrActivityAllUsers } from "@/lib/holdings-sync"
import { recordIbkrSync } from "@/lib/ibkr-rate-limiter"
import { recordSyncAttempt } from "@/lib/sync-status"
import { authorizeCron } from "@/lib/cron-auth"
import { db } from "@/lib/db"

// 60 was previously believed to be a hard platform ceiling ("this project is on Vercel's
// Hobby plan") — that assumption was never actually checked against the account and was
// wrong: this team is on Vercel Pro, which supports a far higher maxDuration. Confirmed via
// Vercel's own runtime logs that this was the real, live failure: the 2026-09-14 10:00 UTC
// cron run reached this route, genuinely started syncing (logged real output from
// lib/holdings-sync.ts), and was killed by "Vercel Runtime Timeout Error: Task timed out
// after 60 seconds" — a platform-level 504, not an IBKR error.
//
// The 60s that kept getting eaten has a concrete cause, not just "Flex is slow": IBKR's own
// recommended retry cadence for a RETRYABLE error (lib/ibkr-flex.ts) is up to 3 SendRequest
// attempts (waits of 5s, 12s) then up to 3 GetStatement polls (waits of 5s, 7s, 7s) — roughly
// 40-45s worst case for ONE report. This route fetches positions THEN activity sequentially,
// each once per configured book (Atlas, SBR), so a run under transient IBKR failures can
// legitimately need 90s+ with only Atlas configured, and up to ~180s once SBR's own IBKR
// integration is set up too. 180 gives real headroom for that worst case while staying well
// inside Pro's own ceiling.
export const maxDuration = 180
export const dynamic = "force-dynamic"

// Scheduled portfolio snapshot (Vercel Cron → vercel.json). Pulls live positions from IBKR
// Flex so the portfolio stays fresh even when the owner forgets to update it manually.
// No-op when IBKR isn't configured. Guarded by CRON_SECRET (same scheme as cron/daily).
export async function GET(req: Request) {
  const authError = authorizeCron(req)
  if (authError) return authError
  if (screenshotMode) return NextResponse.json({ ran: false, reason: "screenshot-mode" })

  // 1) Refresh position snapshots (units/value). 2) Import any new trades + contributions +
  // dividends so monthly activity is captured automatically instead of only on a manual import.
  const result = await syncIbkrSnapshotsAllUsers()
  const activity = await syncIbkrActivityAllUsers()
  const ok = result.ok && activity.ok
  const portfolioOwners = await db.user.findMany({ select: { id: true } })
  for (const owner of portfolioOwners) {
    await recordSyncAttempt(owner.id, "cron", ok ? "success" : "failure", ok ? undefined : (result.reason ?? activity.reason))
  }
  // Either sync can change what a page renders, so either is reason to revalidate.
  if ((result.ok && result.snapshots > 0) || (activity.ok && (activity.trades > 0 || activity.dividends > 0))) {
    for (const p of ["/", "/portfolio", "/contributions", "/next", "/compliance", "/reports", "/forecast", "/risk", "/mission-control"]) revalidatePath(p)
  }

  // The rate-limit window is a POSITIONS window, and only a positions sync may open it.
  //
  // This used to sit inside the revalidate branch above, sharing its `||`. So an activity
  // import that found trades recorded six hours of "recently synced" even when the positions
  // fetch had just failed — and the two are fetched in the same request, so that is not a rare
  // interleaving. It is guaranteed on any day the owner trades: activity finds the fills,
  // positions is the thing that actually needed to run, and the fills lock it out until the
  // evening. The day the book changes is exactly the day the ledger goes stale.
  if (result.ok && result.snapshots > 0) {
    for (const owner of portfolioOwners) {
      await recordIbkrSync(owner.id)
    }
  }
  return NextResponse.json({ ran: true, at: new Date().toISOString(), snapshots: result, activity })
}
