/**
 * Runtime schema guard — the Turso half of scripts/init-db.mjs's idempotent initializer.
 *
 * init-db.mjs keeps FILE-backed SQLite databases up to date on every startup (its
 * ensureColumn helper), but it resolves a local path and therefore never touches the
 * libsql/Turso database production actually runs on. Prisma migrations in prisma/migrations
 * are applied to Turso out-of-band, by hand — so between a deploy and that manual step,
 * code selecting a newly-added column raises "no such column" and takes the page down.
 * Prisma names every scalar explicitly in its SELECT, so a single missing column breaks
 * any query against the table, not just the feature that introduced it.
 *
 * This closes that window for ADDITIVE, NULLABLE columns: check once per process, add if
 * absent, never block a request for more than the one PRAGMA. It is deliberately not a
 * migration runner — anything destructive, or anything needing a backfill, still belongs
 * in prisma/migrations and still gets applied deliberately.
 */

import { db } from "@/lib/db"

interface GuardedColumn {
  table: string
  column: string
  /** Must be nullable with no default — this guard never rewrites existing rows. */
  definition: string
  migration: string
}

const GUARDED_COLUMNS: GuardedColumn[] = [
  {
    table: "User",
    column: "externalReserveSgd",
    definition: "REAL",
    migration: "20260815190000_external_reserve_sgd",
  },
]

let applied: Promise<void> | null = null

// FxRateEvent (lib/fx-history.ts): created here with CREATE TABLE IF NOT
// EXISTS so a Turso database where prisma/migrations/*_fx_rate_event has
// not yet been applied by hand still gets the table on first use — and, more
// importantly, so a missing table can never take a page down. The migration
// file remains the versioned record; this is the safety net, not a
// replacement for running it deliberately.
const FX_RATE_EVENT_DDL = `CREATE TABLE IF NOT EXISTS "FxRateEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "pair" TEXT NOT NULL,
  "rate" REAL NOT NULL,
  "source" TEXT NOT NULL,
  "stale" BOOLEAN NOT NULL DEFAULT false,
  "fallback" BOOLEAN NOT NULL DEFAULT false,
  "fallbackSince" DATETIME,
  "asOf" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`

// LookThroughRefreshAttempt (lib/look-through-refresh.ts): same pattern —
// created here so a Turso database where the migration has not yet been
// applied by hand still records attempts on the first post-deploy cron run,
// and a missing table can never take the Compliance page down (the reader in
// lib/look-through-data.ts is never-throw). The migration file remains the
// versioned record.
const LOOK_THROUGH_REFRESH_ATTEMPT_DDL = `CREATE TABLE IF NOT EXISTS "LookThroughRefreshAttempt" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "ticker" TEXT NOT NULL UNIQUE,
  "source" TEXT NOT NULL,
  "lastAttemptAt" DATETIME NOT NULL,
  "lastOutcome" TEXT NOT NULL,
  "lastError" TEXT,
  "lastSuccessAt" DATETIME,
  "dataAsOf" TEXT,
  "updatedAt" DATETIME NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`

async function apply(): Promise<void> {
  try {
    await db.$executeRawUnsafe(FX_RATE_EVENT_DDL)
    await db.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS "FxRateEvent_pair_createdAt_idx" ON "FxRateEvent" ("pair", "createdAt")`
    )
    await db.$executeRawUnsafe(LOOK_THROUGH_REFRESH_ATTEMPT_DDL)
  } catch (error) {
    // Never take a page down for the guard itself; fx-history readers are
    // never-throw and degrade to "no history" when the table is absent.
    console.warn("[schema-guard] runtime table check failed", error)
  }
  let allSettled = true
  for (const { table, column, definition, migration } of GUARDED_COLUMNS) {
    try {
      const rows = await db.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(${table})`)
      // An empty result means the table itself is missing — that is a real migration
      // problem, not something to paper over by adding a column to nothing.
      if (!Array.isArray(rows) || rows.length === 0) continue
      if (rows.some((r) => r.name === column)) continue
      await db.$executeRawUnsafe(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
      console.warn(`[schema-guard] added ${table}.${column} (${migration} had not been applied)`)
    } catch (error) {
      // Never take a page down for the guard itself. A concurrent cold start may have won
      // the race and added the column already, which surfaces here as a duplicate-column
      // error; the next call's PRAGMA sees it and returns cleanly.
      allSettled = false
      console.warn(`[schema-guard] ${table}.${column} check failed`, error)
    }
  }
  // Memoising a FAILED run would disable the guard for the whole process lifetime after a
  // single transient error — exactly when it is most needed. Clear the cache so the next
  // caller retries; a run in which every column was confirmed or added stays memoised.
  if (!allSettled) applied = null
}

/** Idempotent. Memoised only on a fully successful run. Await before the first query on a guarded table. */
export function ensureRuntimeSchema(): Promise<void> {
  if (!applied) {
    applied = apply().catch((error) => {
      applied = null
      console.warn("[schema-guard] guard run failed", error)
    })
  }
  return applied
}
