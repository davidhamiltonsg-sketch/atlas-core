import { db } from "@/lib/db"

/**
 * Server-side IBKR sync rate limiting. Enforces a 6-hour minimum between syncs
 * per user to avoid API quota abuse. Replaces client-side localStorage checks
 * which can be easily bypassed.
 */

const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6 hours — after a sync that WORKED
const RETRY_INTERVAL_MS = 30 * 60 * 1000    // 30 minutes — after one that did not

interface IbkrSyncLog {
  id: string
  userId: string
  syncedAt: Date
  createdAt: Date
}

export interface IbkrSyncHistory {
  /** Most recent sync that SUCCEEDED (IbkrSyncLog). */
  lastSuccessAt: Date | null
  /** Most recent ATTEMPT, successful or not (SyncStatus). */
  lastAttemptAt: Date | null
  lastOutcome: "success" | "failure" | null
}

export interface IbkrSyncGate {
  allowed: boolean
  remainingMs: number
  reason: "never-synced" | "fresh" | "backoff"
}

/**
 * Decide whether an IBKR sync may run — pure, so the rules are testable without a database
 * and so the gate and the countdown shown to the owner can never drift apart by being
 * derived separately.
 *
 * ONE WINDOW, TWO JOBS. After a success it stops us re-fetching data we already have; after a
 * failure it stops us hammering a broker that is failing. Those want different lengths, and
 * collapsing them into a single six-hour rule gets the failure case badly wrong: a sync that
 * did not work leaves the owner locked out for six hours precisely when the ledger is stale
 * and they most want a retry.
 *
 * Reading the failure case from SyncStatus rather than adding a column to IbkrSyncLog is
 * deliberate: SyncStatus already records every attempt with its outcome (its schema comment
 * says exactly that), and this repository has no working migration path.
 */
export function decideIbkrSyncGate(history: IbkrSyncHistory, now: number): IbkrSyncGate {
  const { lastSuccessAt, lastAttemptAt, lastOutcome } = history

  // A failed attempt more recent than the last success: short backoff, not the full window.
  if (lastAttemptAt && lastOutcome === "failure"
      && (!lastSuccessAt || lastAttemptAt.getTime() > lastSuccessAt.getTime())) {
    const remaining = RETRY_INTERVAL_MS - (now - lastAttemptAt.getTime())
    return { allowed: remaining <= 0, remainingMs: Math.max(0, remaining), reason: "backoff" }
  }

  if (!lastSuccessAt) return { allowed: true, remainingMs: 0, reason: "never-synced" }

  const remaining = SYNC_INTERVAL_MS - (now - lastSuccessAt.getTime())
  return { allowed: remaining <= 0, remainingMs: Math.max(0, remaining), reason: "fresh" }
}

/** Read both tables and apply the rules above. */
async function loadGate(userId: string): Promise<IbkrSyncGate> {
  const [lastSync, status] = await Promise.all([
    db.ibkrSyncLog.findFirst({ where: { userId }, orderBy: { syncedAt: "desc" } }),
    db.syncStatus.findUnique({ where: { userId } }),
  ])
  return decideIbkrSyncGate({
    lastSuccessAt: lastSync?.syncedAt ?? null,
    lastAttemptAt: status?.lastAttemptAt ?? null,
    lastOutcome: status ? (status.lastOutcome as "success" | "failure") : null,
  }, Date.now())
}

/**
 * Check if a user can trigger an IBKR sync. Returns true if enough time has passed
 * since the last sync, false if rate-limited.
 */
export async function canSyncWithIbkr(userId: string): Promise<boolean> {
  return (await loadGate(userId)).allowed
}

/**
 * Get the time (in milliseconds) until the next allowed IBKR sync.
 * Returns 0 if sync is allowed now.
 */
export async function getTimeUntilNextIbkrSync(userId: string): Promise<number> {
  return (await loadGate(userId)).remainingMs
}

/**
 * Record a successful IBKR sync for rate limiting purposes.
 * Called after a sync completes successfully.
 */
export async function recordIbkrSync(userId: string): Promise<void> {
  await db.ibkrSyncLog.create({
    data: {
      userId,
      syncedAt: new Date(),
    },
  })
}

/**
 * Format remaining time until next sync as human-readable string.
 */
export function formatTimeRemaining(ms: number): string {
  const hours = Math.floor(ms / (60 * 60 * 1000))
  const minutes = Math.floor((ms % (60 * 60 * 1000)) / (60 * 1000))

  if (hours > 0) {
    return `${hours}h ${minutes}m`
  }
  return `${minutes}m`
}
