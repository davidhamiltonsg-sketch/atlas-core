/**
 * Atlas Core — durable FX rate history + durable fallback alerting.
 *
 * Why this file exists: lib/fx-cache.ts kept `fallbackSince` in serverless
 * module state, which resets whenever the instance is recycled — so the
 * ">24h on a hardcoded fallback" warning was best-effort only, and there
 * was no record at all of what the live rate actually was on any past day.
 *
 * This module records every fresh (uncached) FX fetch into the Prisma
 * `FxRateEvent` table — one row per fetch, per pair — and answers:
 * - getDurableFallbackSince(pair): when the current fallback period started,
 *   from the record, not from this instance's memory.
 * - checkFxFallbackAlert(pair): is a fallback in use, and has it lasted >24h?
 * - getFxReferenceRate(): the median live USD/SGD rate over the last 12
 *   months — the replacement for the hardcoded 1.35 reference in the SBR
 *   dashboard's FX deviation band.
 * - getFxRateHistory(pair, days): recent live rates, for "as-of" provenance.
 *
 * Never-throw contract: FX history is observability, not the critical path.
 * Every function here catches its own errors and returns null / [] — a
 * missing table, an unapplied migration, or no DATABASE_URL must never take
 * down a dashboard render or a unit test. Callers must not await these
 * functions on the render path unless they can tolerate a slow DB: record
 * calls are fire-and-forget from lib/fx-cache.ts.
 *
 * Persistence: the existing Prisma / libSQL (Turso) database — no new paid
 * service. The table is created by prisma/migrations/*_fx_rate_event and,
 * for a Turso database where that migration has not yet been applied by hand,
 * by the runtime schema guard (lib/db-schema-guard.ts, CREATE TABLE IF NOT
 * EXISTS). Rows older than 90 days are pruned on record (best-effort).
 */
import type { FxRateInfo } from "@/lib/fx-cache"

export type FxPair = "USD/SGD" | "EUR/SGD"

const HISTORY_RETENTION_DAYS = 90
const REFERENCE_WINDOW_DAYS = 365
const FALLBACK_ALERT_AFTER_MS = 24 * 60 * 60 * 1000

async function getDbOrNull(): Promise<unknown> {
  try {
    if (!process.env.DATABASE_URL) return null
    const mod = await import("@/lib/db")
    return mod.db
  } catch {
    return null
  }
}

/** Record one fresh FX fetch. Fire-and-forget: never throws. */
export async function recordFxRate(pair: FxPair, info: FxRateInfo): Promise<void> {
  try {
    const db = (await getDbOrNull()) as {
      fxRateEvent?: { create: (a: { data: Record<string, unknown> }) => Promise<unknown>; deleteMany: (a: { where: Record<string, unknown> }) => Promise<unknown> }
    } | null
    if (!db?.fxRateEvent) return
    await db.fxRateEvent.create({
      data: {
        pair,
        rate: info.rate,
        source: info.source,
        stale: info.stale,
        fallback: info.fallback,
        fallbackSince: info.fallbackSince ? new Date(info.fallbackSince) : null,
        asOf: info.asOf ? new Date(info.asOf) : null,
      },
    })
    // Prune rows older than the retention window (best-effort, never throws).
    try {
      await db.fxRateEvent.deleteMany({
        where: { createdAt: { lt: new Date(Date.now() - HISTORY_RETENTION_DAYS * 86_400_000) } },
      })
    } catch {}
  } catch {
    // History is observability — a missing table or a down DB must never
    // break the FX fetch that just succeeded.
  }
}

interface FxRateRow {
  rate: number
  source: string
  stale: boolean
  fallback: boolean
  fallbackSince: Date | null
  asOf: Date | null
  createdAt: Date
}

/** Most recent recorded events for a pair, newest first. Empty on any error. */
export async function getFxRateHistory(pair: FxPair, limit = 100): Promise<FxRateRow[]> {
  try {
    const db = (await getDbOrNull()) as {
      fxRateEvent?: { findMany: (a: Record<string, unknown>) => Promise<FxRateRow[]> }
    } | null
    if (!db?.fxRateEvent) return []
    return await db.fxRateEvent.findMany({
      where: { pair },
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(limit, 1), 1000),
    })
  } catch {
    return []
  }
}

/**
 * When the current fallback period started, from the durable record.
 * Walks the newest events backwards: the fallback period starts at the
 * oldest consecutive fallback row. Returns null when a live rate is in use
 * (or when there is no record at all).
 */
export async function getDurableFallbackSince(pair: FxPair): Promise<Date | null> {
  const rows = await getFxRateHistory(pair, 200)
  if (rows.length === 0 || !rows[0].fallback) return null
  let since: Date | null = rows[0].fallbackSince ?? rows[0].createdAt
  for (const row of rows) {
    if (!row.fallback) break
    since = row.fallbackSince ?? row.createdAt
  }
  return since
}

export interface FxFallbackAlert {
  pair: FxPair
  inFallback: boolean
  since: Date | null
  ageHours: number | null
  /** True when a fallback has been in use for more than 24 hours. */
  alert: boolean
}

/** Durable version of the old in-memory >24h fallback warning. */
export async function checkFxFallbackAlert(pair: FxPair): Promise<FxFallbackAlert> {
  const since = await getDurableFallbackSince(pair)
  if (!since) return { pair, inFallback: false, since: null, ageHours: null, alert: false }
  const ageHours = Math.round(((Date.now() - since.getTime()) / 3_600_000) * 10) / 10
  return { pair, inFallback: true, since, ageHours, alert: Date.now() - since.getTime() >= FALLBACK_ALERT_AFTER_MS }
}

/**
 * Reference USD/SGD rate for the SBR FX deviation band: the median live
 * rate over the last 12 months of recorded history. Replaces the hardcoded
 * 1.35 that used to sit in components/sbr/sbr-dashboard.tsx — a rate that
 * was already stale the day it was written and could never move.
 * Returns null when there is no live history yet (fresh install, or the
 * table has not been created) — callers must then disable the band, not
 * fall back to a hardcoded number.
 */
export async function getFxReferenceRate(): Promise<number | null> {
  try {
    const db = (await getDbOrNull()) as {
      fxRateEvent?: { findMany: (a: Record<string, unknown>) => Promise<FxRateRow[]> }
    } | null
    if (!db?.fxRateEvent) return null
    const rows = await db.fxRateEvent.findMany({
      where: { pair: "USD/SGD", fallback: false, stale: false, createdAt: { gte: new Date(Date.now() - REFERENCE_WINDOW_DAYS * 86_400_000) } },
      orderBy: { createdAt: "desc" },
      take: 1000,
      select: { rate: true },
    })
    const rates = (rows as Array<{ rate: number }>).map((r) => r.rate).filter((r) => r > 0).sort((a, b) => a - b)
    if (rates.length === 0) return null
    const mid = Math.floor(rates.length / 2)
    return rates.length % 2 === 0 ? (rates[mid - 1] + rates[mid]) / 2 : rates[mid]
  } catch {
    return null
  }
}
