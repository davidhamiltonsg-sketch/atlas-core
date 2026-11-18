/**
 * Atlas Core — FX + snapshot freshness alerts, one place, used by every
 * channel that already emails David (daily digest cron, weekly SBR cron,
 * monthly reminder). This is the observability surface for enhancement #7:
 * fallback use and snapshot age must reach David, not only console.warn
 * and an on-page banner.
 *
 * Rules:
 * - FX fallback in use >24h (durable record, lib/fx-history.ts) → "breach".
 * - FX fallback in use <24h → "watch" (visible, not yet alarming).
 * - SBR snapshots >=7 days old → "breach" for the SBR owner; Atlas snapshot
 *   age is already covered by the governance digest itself, so it is not
 *   duplicated here.
 *
 * DigestItem shape is { severity: "breach" | "watch" | "info", title, detail }
 * (lib/governance-status.ts). These items are appended to the daily digest
 * items, which makes the digest actionable and therefore emailed — no new
 * notification service, no new email channel.
 */
import { db } from "@/lib/db"
import { checkFxFallbackAlert, type FxPair } from "@/lib/fx-history"
import { refreshedLookThroughData } from "@/lib/look-through-data"
import { GOVERNED_REFRESH_TICKERS } from "@/lib/look-through-refresh"
import type { DigestItem } from "@/lib/governance-status"

const SBR_STALE_DAYS = 7

export async function buildFxAlerts(): Promise<DigestItem[]> {
  const items: DigestItem[] = []
  for (const pair of ["USD/SGD", "EUR/SGD"] as FxPair[]) {
    try {
      const alert = await checkFxFallbackAlert(pair)
      if (!alert.inFallback || !alert.since) continue
      const age = alert.ageHours ?? 0
      items.push({
        severity: alert.alert ? "breach" : "watch",
        title: `FX fallback in use — ${pair}`,
        detail: `Live ${pair} fetch has failed; NAV in SGD is computed from the hardcoded fallback${alert.since ? ` since ${alert.since.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""} (${age}h). ${alert.alert ? "Over 24 hours — check Yahoo, Finnhub and er-api.com availability." : "Values are indicative until a live rate returns."}`,
      })
    } catch {
      // Alerting must never break the cron that carries it.
    }
  }
  return items
}

/** SBR snapshot age for one user, in days (999 when there is no snapshot). */
export async function getSbrSnapshotAgeDays(userId: string): Promise<number> {
  try {
    const holdings = await db.holding.findMany({
      where: { userId },
      include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
    })
    const latest = holdings.reduce<Date | null>((d, h) => {
      const s = h.snapshots[0]?.date
      return s && (h.snapshots[0]?.value ?? 0) > 0 && (!d || s > d) ? s : d
    }, null)
    return latest ? Math.floor((Date.now() - new Date(latest).getTime()) / 86_400_000) : 999
  } catch {
    return 999
  }
}

export async function buildSbrFreshnessAlerts(userId: string): Promise<DigestItem[]> {
  const age = await getSbrSnapshotAgeDays(userId)
  if (age < SBR_STALE_DAYS) return []
  return [{
    severity: "breach",
    title: "SBR values are stale",
    detail: `Silicon Brick Road has no automatic sync and its latest snapshot is ${age} days old. Update values before acting on any recommendation from this book.`,
  }]
}

/** Look-through refresh failures for the governed live tickers (Atlas only;
 *  SBR's engine does not consume EtfLookThrough rows). A ticker with no
 *  attempt row at all raises nothing — the cron has not run yet, which is
 *  not a failure. A failed attempt is a breach: the §4 concentration checks
 *  are still running on the July 2026 fact-sheet baselines. */
export async function buildLookThroughAlerts(): Promise<DigestItem[]> {
  try {
    const { attempts } = await refreshedLookThroughData()
    return GOVERNED_REFRESH_TICKERS.filter((t) => attempts[t]?.lastOutcome === "failure").map((ticker) => {
      const a = attempts[ticker]!
      return {
        severity: "breach" as const,
        title: `Fund composition refresh failed — ${ticker}`,
        detail: `The daily look-through refresh for ${ticker} failed${a.lastAttemptAt ? ` (last tried ${a.lastAttemptAt.toISOString().slice(0, 10)})` : ""}${a.lastError ? `: ${a.lastError}` : ""}. Concentration checks for this fund are still using fact-sheet weights from July 2026.`,
      }
    })
  } catch {
    // Alerting must never break the cron that carries it.
    return []
  }
}

/** All freshness alerts for one user/portfolio, for the daily digest. */
export async function buildFreshnessAlerts(
  userId: string,
  portfolioId: "atlas-core" | "silicon-brick-road",
): Promise<DigestItem[]> {
  const fx = await buildFxAlerts()
  if (portfolioId === "silicon-brick-road") {
    return [...fx, ...(await buildSbrFreshnessAlerts(userId))]
  }
  return [...fx, ...(await buildLookThroughAlerts())]
}
