-- ONE-OFF correction: 2026-09-09 IBKR sync recorded ~3x the real unit count for VWRA and VFEA
-- (1277 instead of 421, 556 instead of 166) while every other ticker that day, and every other
-- day for these two tickers (09-08, 09-10 through 09-13), is consistent. No Trade record exists
-- for any such buy/sell, and the units fully revert the very next sync — this is a one-off sync
-- glitch, not real activity. It made the Cockpit "Portfolio value history" chart's first point
-- (09-09 is the earliest date where all 5 current holdings have data) show S$421K instead of the
-- real ~S$150K.
--
-- Corrected units match every neighboring day. Value is recomputed as units * price * fxRate,
-- using 09-09's own FX rate (1.2647), derived exactly from that day's clean IBIT/MMLP rows
-- (14259.568382 / (254 * 44.39) = 6363.148345 / (235 * 21.41) = 1.2647). Price is untouched
-- since it was already correct that day.
--
-- Guarded on the current (wrong) units value, so re-running this after it's already applied
-- is a no-op rather than a double-correction.

UPDATE "Snapshot"
SET units = 421,
    value = 421 * 194.9 * 1.2647
WHERE holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'admin@atlas.local') AND h.ticker = 'VWRA')
  AND date LIKE '2026-09-09%'
  AND units = 1277;

UPDATE "Snapshot"
SET units = 166,
    value = 166 * 90.32 * 1.2647
WHERE holdingId = (SELECT h.id FROM "Holding" h WHERE h.userId = (SELECT id FROM "User" WHERE email = 'admin@atlas.local') AND h.ticker = 'VFEA')
  AND date LIKE '2026-09-09%'
  AND units = 556;

INSERT INTO "GovernanceLog" (id, userId, date, event, details, createdAt)
SELECT lower(hex(randomblob(16))), (SELECT id FROM "User" WHERE email = 'admin@atlas.local'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'EXCEPTION_LOGGED',
       'Corrected a one-off IBKR sync glitch on 2026-09-09: VWRA units were recorded as 1277 (should be 421) and VFEA as 556 (should be 166), inflating that day''s snapshot value to roughly 3x the real figure and distorting the Cockpit portfolio-value-history chart''s starting point. Units restored to match every neighbouring day; values recomputed using that day''s own FX rate (1.2647). No corresponding Trade record ever existed for the apparent swing, confirming this was a sync artifact, not real activity.',
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

-- ── Verify ───────────────────────────────────────────────────────────────────────────────────
SELECT h.ticker, s.date, s.units, s.price, s.value
FROM "Snapshot" s
JOIN "Holding" h ON h.id = s.holdingId
WHERE h.userId = (SELECT id FROM "User" WHERE email = 'admin@atlas.local')
  AND h.ticker IN ('VWRA', 'VFEA')
  AND s.date LIKE '2026-09-09%';
