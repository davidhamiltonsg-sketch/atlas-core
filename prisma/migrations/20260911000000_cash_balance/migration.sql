-- Settled, uninvested brokerage cash (from IBKR Flex CashReportCurrency) — previously
-- excluded from NAV and every governed sleeve weight/drift band.
CREATE TABLE "CashBalance" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "constitutionId" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "balance" REAL NOT NULL DEFAULT 0,
  "source" TEXT NOT NULL DEFAULT 'ibkr_flex',
  "asOf" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "CashBalance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CashBalance_userId_constitutionId_currency_key" ON "CashBalance"("userId", "constitutionId", "currency");
