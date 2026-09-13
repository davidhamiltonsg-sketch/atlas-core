-- ONE-OFF backfill script — raw-SQL twin of scripts/backfill-inception-report-2026-09-11.ts.
-- Not part of the regular check/build pipeline. Run it once, directly against Turso:
--   turso db shell <your-database-name> < scripts/backfill-inception-report-2026-09-11.sql
-- or paste its contents into the Turso web console's SQL editor.
--
-- See the .ts sibling script for the full rationale (why this exists, what it deliberately
-- does NOT backfill, and why). Short version: "Reconcile Cost Basis" has never once completed
-- successfully against this account, so the 5 current Atlas holdings have stayed permanently
-- unreconciled. IBKR's own official "Since Inception" report (account U13800637, Oct 29 2024 –
-- Sep 11 2026) gives an exact, dated, authoritative cost basis for each — used directly here.
--
-- IMPORTANT — DATE FORMAT: every DateTime value written below uses the exact
-- 'YYYY-MM-DDTHH:MM:SS.sssZ' shape (strftime('%Y-%m-%dT%H:%M:%fZ', ...)), matching Prisma's own
-- writes exactly. This app already hit a real bug once from writing dates in SQLite's default
-- space-separated datetime('...') format instead: Snapshot.date is stored as TEXT and sorted
-- lexicographically, and a space (0x20) sorts before 'T' (0x54), silently reversing "latest
-- snapshot" ordering wherever the two formats were mixed. Do not "simplify" the date
-- expressions below to datetime('now') or similar — that reintroduces exactly that bug.
--
-- SAFE TO RE-RUN: every INSERT is guarded by a NOT EXISTS / OR IGNORE check, so running this
-- twice does not double-count anything (verified against a disposable local SQLite DB: cost
-- basis correctly UPDATEs in place on a second run rather than inserting a second snapshot row,
-- and the 14 deposit rows stay at 14). The one exception is GovernanceLog: each run appends its
-- own audit-trail entry by design, the same way any other reconcile action would.

-- ── 1. Cost basis for the 5 currently-held Atlas positions ──────────────────────────────────
-- Source: Open Position Summary, "As Of September 11, 2026". Cost Basis column is USD (each
-- row's own Currency column reads "USD"); FXRateToBase (1.2671) is IBKR's own applied rate that
-- day, identical across all five rows. SGD total reproduces the report's own stated
-- "Total,ETFs,SGD" cost basis (148,949.14) to the cent.
--
-- Each ticker below runs an UPDATE (if a snapshot already exists for today) and then an
-- INSERT..SELECT guarded by "no row exists for today yet" (only one of the two will actually
-- write anything). Units/price/value are carried forward unchanged from the holding's own
-- latest snapshot — this backfill only ever touches cost basis, never a position's size.

-- IBIT — US$7,708.680611 × 1.2671 = S$9,769.679...
UPDATE "Snapshot"
SET costBasis = 7708.680611 * 1.2671,
    unrealizedPnl = value - (7708.680611 * 1.2671),
    costBasisSource = 'manual',
    costBasisAsOf = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    date = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com') AND h.ticker = 'IBIT')
  AND date >= date('now');

INSERT INTO "Snapshot" (id, holdingId, date, units, price, value, currency, costBasis, unrealizedPnl, costBasisSource, costBasisAsOf, createdAt)
SELECT lower(hex(randomblob(16))), s.holdingId, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), s.units, s.price, s.value, 'SGD',
       7708.680611 * 1.2671, s.value - (7708.680611 * 1.2671), 'manual', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM "Snapshot" s
WHERE s.holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com') AND h.ticker = 'IBIT')
  AND s.date = (SELECT MAX(date) FROM "Snapshot" WHERE holdingId = s.holdingId)
  AND NOT EXISTS (SELECT 1 FROM "Snapshot" WHERE holdingId = s.holdingId AND date >= date('now'));

-- MMLP — US$5,001.96 × 1.2671
UPDATE "Snapshot"
SET costBasis = 5001.96 * 1.2671,
    unrealizedPnl = value - (5001.96 * 1.2671),
    costBasisSource = 'manual',
    costBasisAsOf = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    date = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com') AND h.ticker = 'MMLP')
  AND date >= date('now');

INSERT INTO "Snapshot" (id, holdingId, date, units, price, value, currency, costBasis, unrealizedPnl, costBasisSource, costBasisAsOf, createdAt)
SELECT lower(hex(randomblob(16))), s.holdingId, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), s.units, s.price, s.value, 'SGD',
       5001.96 * 1.2671, s.value - (5001.96 * 1.2671), 'manual', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM "Snapshot" s
WHERE s.holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com') AND h.ticker = 'MMLP')
  AND s.date = (SELECT MAX(date) FROM "Snapshot" WHERE holdingId = s.holdingId)
  AND NOT EXISTS (SELECT 1 FROM "Snapshot" WHERE holdingId = s.holdingId AND date >= date('now'));

-- SMH — US$10,372.930168 × 1.2671
UPDATE "Snapshot"
SET costBasis = 10372.930168 * 1.2671,
    unrealizedPnl = value - (10372.930168 * 1.2671),
    costBasisSource = 'manual',
    costBasisAsOf = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    date = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com') AND h.ticker = 'SMH')
  AND date >= date('now');

INSERT INTO "Snapshot" (id, holdingId, date, units, price, value, currency, costBasis, unrealizedPnl, costBasisSource, costBasisAsOf, createdAt)
SELECT lower(hex(randomblob(16))), s.holdingId, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), s.units, s.price, s.value, 'SGD',
       10372.930168 * 1.2671, s.value - (10372.930168 * 1.2671), 'manual', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM "Snapshot" s
WHERE s.holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com') AND h.ticker = 'SMH')
  AND s.date = (SELECT MAX(date) FROM "Snapshot" WHERE holdingId = s.holdingId)
  AND NOT EXISTS (SELECT 1 FROM "Snapshot" WHERE holdingId = s.holdingId AND date >= date('now'));

-- VFEA — US$14,914.924206 × 1.2671
UPDATE "Snapshot"
SET costBasis = 14914.924206 * 1.2671,
    unrealizedPnl = value - (14914.924206 * 1.2671),
    costBasisSource = 'manual',
    costBasisAsOf = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    date = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com') AND h.ticker = 'VFEA')
  AND date >= date('now');

INSERT INTO "Snapshot" (id, holdingId, date, units, price, value, currency, costBasis, unrealizedPnl, costBasisSource, costBasisAsOf, createdAt)
SELECT lower(hex(randomblob(16))), s.holdingId, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), s.units, s.price, s.value, 'SGD',
       14914.924206 * 1.2671, s.value - (14914.924206 * 1.2671), 'manual', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM "Snapshot" s
WHERE s.holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com') AND h.ticker = 'VFEA')
  AND s.date = (SELECT MAX(date) FROM "Snapshot" WHERE holdingId = s.holdingId)
  AND NOT EXISTS (SELECT 1 FROM "Snapshot" WHERE holdingId = s.holdingId AND date >= date('now'));

-- VWRA — US$79,552.715675 × 1.2671
UPDATE "Snapshot"
SET costBasis = 79552.715675 * 1.2671,
    unrealizedPnl = value - (79552.715675 * 1.2671),
    costBasisSource = 'manual',
    costBasisAsOf = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    date = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com') AND h.ticker = 'VWRA')
  AND date >= date('now');

INSERT INTO "Snapshot" (id, holdingId, date, units, price, value, currency, costBasis, unrealizedPnl, costBasisSource, costBasisAsOf, createdAt)
SELECT lower(hex(randomblob(16))), s.holdingId, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), s.units, s.price, s.value, 'SGD',
       79552.715675 * 1.2671, s.value - (79552.715675 * 1.2671), 'manual', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM "Snapshot" s
WHERE s.holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com') AND h.ticker = 'VWRA')
  AND s.date = (SELECT MAX(date) FROM "Snapshot" WHERE holdingId = s.holdingId)
  AND NOT EXISTS (SELECT 1 FROM "Snapshot" WHERE holdingId = s.holdingId AND date >= date('now'));

-- Log each backfill to the governance audit trail (append-only, matches
-- reconcileCostBasisManually's own convention).
INSERT INTO "GovernanceLog" (id, userId, date, event, details, createdAt)
SELECT lower(hex(randomblob(16))), (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'EXCEPTION_LOGGED',
       'Cost-basis backfill from IBKR''s official "Since Inception" report (Oct 29 2024 - Sep 11 2026, Open Position Summary): IBIT, MMLP, SMH, VFEA, VWRA cost basis set from the broker''s own dated figures (USD x 1.2671 FXRateToBase). Reconcile Cost Basis had never completed successfully against this account.',
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

-- ── 2. Cash deposits (Deposits And Withdrawals, DEPOSIT rows only) ──────────────────────────
-- ACAT "transfer-in" rows excluded — see the .ts sibling script's comment for why. Amounts are
-- already SGD (the report's own base currency), so no conversion is needed.
--
-- IbkrLedgerEntry has a real UNIQUE(userId, externalId) constraint, so "INSERT OR IGNORE"
-- alone makes each of these idempotent. ContributionRecord has no such constraint, so it's
-- additionally guarded by a NOT EXISTS check on the ledger row before either insert runs.

-- SQLite has no "VALUES (...) AS v(col1, col2)" derived-table column-aliasing (that's a
-- Postgres extension) — a UNION ALL of aliased SELECTs is the portable equivalent.
INSERT OR IGNORE INTO "IbkrLedgerEntry" (id, userId, externalId, category, symbol, amount, currency, amountBase, fxRate, date, description, rawType, createdAt)
SELECT lower(hex(randomblob(16))), (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com'), v.externalId, 'DEPOSIT', NULL, v.amount, 'SGD', v.amount, 1, v.date,
       'Cash Receipts / Electronic Fund Transfers (backfilled from IBKR Since Inception report)', 'csv-backfill', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (
  SELECT 'csv-backfill:deposit:2024-10-29:2000'  AS externalId, 2000  AS amount, '2024-10-29T00:00:00.000Z' AS date
  UNION ALL SELECT 'csv-backfill:deposit:2025-04-21:7000',  7000,  '2025-04-21T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2025-08-11:2000',  2000,  '2025-08-11T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2025-12-31:6000',  6000,  '2025-12-31T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-01-26:15000', 15000, '2026-01-26T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-03-26:7700',  7700,  '2026-03-26T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-04-01:3000',  3000,  '2026-04-01T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-04-02:1000',  1000,  '2026-04-02T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-04-27:10000', 10000, '2026-04-27T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-04-29:6000',  6000,  '2026-04-29T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-05-04:2500',  2500,  '2026-05-04T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-05-25:3000',  3000,  '2026-05-25T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-06-29:4000',  4000,  '2026-06-29T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-06-30:5500',  5500,  '2026-06-30T00:00:00.000Z'
) AS v;

INSERT INTO "ContributionRecord" (id, userId, amount, date, note, createdAt)
SELECT lower(hex(randomblob(16))), (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com'), v.amount, v.date,
       '[' || v.externalId || '] DEPOSIT Cash Receipts / Electronic Fund Transfers (backfilled from IBKR Since Inception report)',
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (
  SELECT 'csv-backfill:deposit:2024-10-29:2000'  AS externalId, 2000  AS amount, '2024-10-29T00:00:00.000Z' AS date
  UNION ALL SELECT 'csv-backfill:deposit:2025-04-21:7000',  7000,  '2025-04-21T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2025-08-11:2000',  2000,  '2025-08-11T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2025-12-31:6000',  6000,  '2025-12-31T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-01-26:15000', 15000, '2026-01-26T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-03-26:7700',  7700,  '2026-03-26T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-04-01:3000',  3000,  '2026-04-01T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-04-02:1000',  1000,  '2026-04-02T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-04-27:10000', 10000, '2026-04-27T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-04-29:6000',  6000,  '2026-04-29T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-05-04:2500',  2500,  '2026-05-04T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-05-25:3000',  3000,  '2026-05-25T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-06-29:4000',  4000,  '2026-06-29T00:00:00.000Z'
  UNION ALL SELECT 'csv-backfill:deposit:2026-06-30:5500',  5500,  '2026-06-30T00:00:00.000Z'
) AS v
WHERE NOT EXISTS (
  SELECT 1 FROM "IbkrLedgerEntry" le
  WHERE le.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com')
    AND le.amount = v.amount AND le.date = v.date AND le.externalId != v.externalId
)
AND NOT EXISTS (
  SELECT 1 FROM "ContributionRecord" cr
  WHERE cr.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com')
    AND cr.amount = v.amount AND cr.date = v.date
);

-- ── 3. Verify ────────────────────────────────────────────────────────────────────────────────
SELECT h.ticker, s.units, s.value AS market_value_sgd, s.costBasis AS cost_basis_sgd,
       s.unrealizedPnl AS unrealized_pnl_sgd, s.costBasisSource
FROM "Holding" h
JOIN "Snapshot" s ON s.id = (SELECT id FROM "Snapshot" WHERE holdingId = h.id ORDER BY date DESC LIMIT 1)
WHERE h.userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com')
  AND h.ticker IN ('IBIT', 'MMLP', 'SMH', 'VFEA', 'VWRA');

SELECT COUNT(*) AS deposits_backfilled, SUM(amount) AS total_sgd
FROM "IbkrLedgerEntry"
WHERE userId = (SELECT id FROM "User" WHERE email = 'davidhamiltonsg@gmail.com')
  AND externalId LIKE 'csv-backfill:deposit:%';
