-- Schema change for prisma/migrations/20260914000000_cost_basis_fx_rate — this app's
-- production Turso database isn't wired to `prisma migrate deploy`, so schema changes are
-- applied by hand via the Turso console/CLI, same as every other one-off script this session.
--
-- Adds Snapshot.costBasisFxRate: the SGD rate in effect when costBasis was captured. Without
-- it, a later FX move between then and now reads as investment gain/loss it isn't — see
-- lib/valuation.ts's fxEffectSgd/priceReturnSgd, which need this column to tell the two apart.
-- Nullable and additive: existing rows get NULL (meaning "rate unknown, can't decompose"), no
-- existing data or behavior changes until a row is written or re-synced going forward.
--
-- Safe to re-run: SQLite errors on a duplicate column add rather than silently duplicating it,
-- so running this twice just fails loudly on the second run with nothing changed — it does
-- not need its own guard.

ALTER TABLE "Snapshot" ADD COLUMN "costBasisFxRate" REAL;
