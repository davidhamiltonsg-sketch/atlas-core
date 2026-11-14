-- FxRateEvent: one row per fresh FX fetch, per pair (lib/fx-history.ts).
-- Apply to the Turso database by hand after deploying PR #118's follow-up:
--   npx prisma migrate deploy
-- or, for the Turso database, apply this file's statement directly. The
-- runtime schema guard (lib/db-schema-guard.ts) also creates this table
-- with CREATE TABLE IF NOT EXISTS, so a missed manual step degrades to
-- "no history yet" rather than a failed render — but run the migration
-- deliberately so the table is a known, versioned fact, not a side effect.
CREATE TABLE IF NOT EXISTS "FxRateEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "pair" TEXT NOT NULL,
  "rate" REAL NOT NULL,
  "source" TEXT NOT NULL,
  "stale" BOOLEAN NOT NULL DEFAULT false,
  "fallback" BOOLEAN NOT NULL DEFAULT false,
  "fallbackSince" DATETIME,
  "asOf" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "FxRateEvent_pair_createdAt_idx" ON "FxRateEvent" ("pair", "createdAt");
