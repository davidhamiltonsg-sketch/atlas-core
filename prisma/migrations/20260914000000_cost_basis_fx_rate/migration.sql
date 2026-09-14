-- costBasis is fixed in the position's native currency but stored converted to SGD at write
-- time. Without recording which rate did that conversion, a later FX move between then and now
-- reads as investment gain/loss it isn't (see lib/valuation.ts's fxEffectSgd/priceReturnSgd,
-- which need this column to split the two apart). Null for existing rows and wherever a single
-- rate can't honestly represent the figure.
ALTER TABLE "Snapshot" ADD COLUMN "costBasisFxRate" REAL;
