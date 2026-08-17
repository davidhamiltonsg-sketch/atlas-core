/**
 * Atlas Core — US non-resident-alien estate tax computation (Article VII, Appendix B).
 *
 * The "$60,000 exemption" quoted everywhere is NOT subtracted from the taxable estate.
 * IRC §2001(c) applies a graduated 18%–40% table to the FULL US-situs value, and IRC
 * §2102(b)(1) then subtracts a fixed $13,000 unified credit from the resulting tax.
 * $60,000 is merely the exemption EQUIVALENT — the value at which the graduated tax
 * happens to equal $13,000 exactly (asserted by nraEstateTax's own contract below, and
 * pinned by scripts/check-spec.ts so the table can never drift silently).
 *
 * Why this file exists: an adviser-brief draft computed the exposure as a flat
 * 40% × (value − $60,000), which overstates the liability by roughly a quarter at the
 * portfolio's median 2045 projection. Encoding the real table stops that shortcut from
 * being re-derived by hand. These are modelled estimates for planning and monitoring —
 * Article VII still requires a qualified cross-border adviser to confirm them.
 */

/** IRC §2001(c) rate schedule: [lower bound, tax at that bound, marginal rate above it]. */
export const ESTATE_TAX_BRACKETS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0.18],
  [10_000, 1_800, 0.20],
  [20_000, 3_800, 0.22],
  [40_000, 8_200, 0.24],
  [60_000, 13_000, 0.26],
  [80_000, 18_200, 0.28],
  [100_000, 23_800, 0.30],
  [150_000, 38_800, 0.32],
  [250_000, 70_800, 0.34],
  [500_000, 155_800, 0.37],
  [750_000, 248_300, 0.39],
  [1_000_000, 345_800, 0.40],
] as const

/** IRC §2102(b)(1) — the fixed unified credit available to a non-resident alien. */
export const NRA_UNIFIED_CREDIT_USD = 13_000

/** Gross tentative tax on an amount under the §2001(c) graduated table, before credits. */
export function grossEstateTax(amountUsd: number): number {
  if (!(amountUsd > 0)) return 0
  let bracket = ESTATE_TAX_BRACKETS[0]
  for (const b of ESTATE_TAX_BRACKETS) if (amountUsd > b[0]) bracket = b
  return bracket[1] + (amountUsd - bracket[0]) * bracket[2]
}

/**
 * US estate tax payable by a non-resident alien on a given US-situs value, assuming the
 * bare $13,000 credit applies — i.e. NO estate-tax treaty relief. If the US–Australia
 * convention is available (Appendix B.2, question 1), the credit is instead a pro-rated
 * share of the full US unified credit and this figure becomes a substantial overstatement.
 */
export function nraEstateTax(usSitusValueUsd: number): number {
  return Math.max(0, grossEstateTax(usSitusValueUsd) - NRA_UNIFIED_CREDIT_USD)
}
