-- LookThroughRefreshAttempt: one row per ticker, upserted on every look-through
-- refresh attempt (success or failure) — lib/look-through-refresh.ts.
-- Apply to the Turso database by hand after deploying the justETF refresh:
--   npx prisma migrate deploy
-- or, for the Turso database, apply this file's statement directly. The
-- runtime schema guard (lib/db-schema-guard.ts) also creates this table
-- with CREATE TABLE IF NOT EXISTS, so a missed manual step degrades to
-- "no attempts known" rather than a failed render — but run the migration
-- deliberately so the table is a known, versioned fact, not a side effect.
CREATE TABLE IF NOT EXISTS "LookThroughRefreshAttempt" (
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
);
