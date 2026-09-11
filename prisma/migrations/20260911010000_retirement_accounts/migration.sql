-- Manually-entered retirement accounts with no broker API (Sun Life HK MPF, Australian
-- Retirement Trust super) — real assets the app previously had zero visibility into, despite
-- lib/governance-rules.ts already flagging Australian tax-residency facts as a live concern.
CREATE TABLE "RetirementAccount" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "jurisdiction" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "balance" REAL NOT NULL DEFAULT 0,
  "asOf" DATETIME NOT NULL,
  "note" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "RetirementAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RetirementAccount_userId_provider_key" ON "RetirementAccount"("userId", "provider");
