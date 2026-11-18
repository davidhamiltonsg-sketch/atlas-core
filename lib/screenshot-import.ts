// Screenshot-import row handling — the pure half of app/portfolio/actions.ts.
//
// This lives in lib, not in the "use server" actions file, because Next only allows
// async-function exports from a "use server" module: the fold and the cost-basis
// resolver are synchronous pure functions, and exporting them from actions.ts breaks
// the production build. The server actions import them from here; tests import them
// directly.
import { convertToSgd, sgdRateFor } from "@/lib/fx-cache"

// price is OPTIONAL, value is not: the vision extractor's own prompt calls value "the
// authoritative field" (an OCR-read account-value column, in the account's OWN base
// currency) and price a secondary, derivable figure — a model that omits price for a row
// should not lose the row.
// currency is OPTIONAL too, but only for backward compatibility with older extraction
// payloads — the current prompt always asks for it. When absent, value is assumed to
// already be SGD (the pre-existing behavior, correct for an SGD-base account like SBR's).
// It must NOT be assumed for every account: an account whose IBKR base currency is USD
// (Atlas's, typically) shows a USD total in that same "value" column, and treating it as
// SGD without conversion is exactly the bug this field exists to prevent — the app was
// storing (and displaying) the raw USD figure as if it were SGD.
export interface ExtractedRowInput { ticker: string; units: number; price?: number; value: number; currency?: string
  // Total cost basis as shown in the statement's cost-basis column, in the SAME currency
  // as "value" (a positions table shows both in the position's own trading currency).
  // OPTIONAL: omitted when the column isn't visible or fully legible — never guessed, and
  // never another column (unrealised P&L, daily change) substituted for it. Absent means
  // "unknown", not zero: applyExtractedHoldings leaves any existing cost basis untouched
  // (carried forward by upsertSnapshotToday) instead of nulling it.
  costBasis?: number }

/** Cost-basis fields a screenshot import writes onto a snapshot, resolved from one
 * extracted row. */
export interface ScreenshotCostBasisFields {
  costBasis: number
  unrealizedPnl: number
  costBasisSource: "manual"
  costBasisAsOf: Date
  costBasisFxRate: number | null
}

/**
 * Resolve the snapshot cost-basis fields for one extracted row, or null when the row
 * carried no readable cost basis.
 *
 * Conversion mirrors `value` exactly: the row's resolved currency (after the fund-spec
 * override and the SGD cross-check in applyExtractedHoldings), the same live rates.
 * Source is "manual" — the figure comes from the owner's own broker statement, the same
 * convention reconcileCostBasisManually uses — so it is never mistaken for a
 * broker-confirmed (Flex) figure, and the next successful IBKR sync still overwrites
 * it with the authoritative one.
 *
 * Absent, unreadable or non-positive means "unknown", never zero: null lets the caller
 * omit the fields entirely, so upsertSnapshotToday carries any existing cost basis
 * forward instead of nulling it (a zero/negative cost basis is not a real figure, and
 * openPositionValuation treats costBasis <= 0 as "no basis" anyway).
 */
export function resolveScreenshotCostBasis(
  costBasis: number | undefined,
  currency: string | null | undefined,
  valueSgd: number,
  usdSgdRate: number,
  eurSgdRate?: number,
  asOf: Date = new Date(),
): ScreenshotCostBasisFields | null {
  if (typeof costBasis !== "number" || !Number.isFinite(costBasis) || costBasis <= 0) return null
  const costBasisSgd = convertToSgd(costBasis, currency, usdSgdRate, eurSgdRate)
  return {
    costBasis: costBasisSgd,
    unrealizedPnl: valueSgd - costBasisSgd,
    costBasisSource: "manual",
    costBasisAsOf: asOf,
    costBasisFxRate: sgdRateFor(currency, usdSgdRate, eurSgdRate),
  }
}

/**
 * A cost basis more than this many times its own row's value — or less than 1/this of
 * it — is almost certainly a misread column or a digit error, not a real position.
 * A genuine deep loser can legitimately sit several times above its current value (a
 * position bought near a peak and now down 80% is ~5×), and a genuine multi-bagger
 * below it, so the bound is deliberately wide: only beyond 10× either way does the
 * figure ask for a human look. Flagging never rejects the row — it goes to
 * needsConfirmation, and the owner confirms it once — which is the whole point: this
 * upload path has already proved it can carry a wrong figure for months (stored
 * prices far below the instrument's own 52-week low), so a new column read from the
 * same statement gets checked against the statement's own figures, not trusted blind.
 */
export const COST_BASIS_CONSISTENCY_LIMIT = 10

/**
 * Plausibility of one row's cost basis against that same row's value (both SGD).
 * Non-positive inputs are never plausible — a zero/negative cost basis is not a real
 * figure, and a zero value means the row itself failed validation upstream.
 */
export function isCostBasisPlausible(costBasisSgd: number, valueSgd: number, limit: number = COST_BASIS_CONSISTENCY_LIMIT): boolean {
  if (!(costBasisSgd > 0) || !(valueSgd > 0)) return false
  return costBasisSgd <= valueSgd * limit && costBasisSgd >= valueSgd / limit
}

/** Combine same-ticker rows from one extraction batch into one, summing units/value so a
 * duplicate read never silently overwrites the position it duplicated (see the call site's
 * comment for why this exists). Rows in different currencies can't be summed without an FX
 * conversion this helper has no rate for, so it keeps the larger-value row instead of guessing. */
export function foldDuplicateExtractedRows(rows: ExtractedRowInput[]): ExtractedRowInput[] {
  const byTicker = new Map<string, ExtractedRowInput>()
  for (const r of rows) {
    const sym = r.ticker?.trim().toUpperCase()
    if (!sym) continue
    const prior = byTicker.get(sym)
    if (!prior) { byTicker.set(sym, { ...r, ticker: sym }); continue }
    const priorCurrency = prior.currency?.trim().toUpperCase()
    const thisCurrency = r.currency?.trim().toUpperCase()
    if (priorCurrency && thisCurrency && priorCurrency !== thisCurrency) {
      if (r.value > prior.value) byTicker.set(sym, { ...r, ticker: sym })
      continue
    }
    const units = prior.units + r.units
    const value = prior.value + r.value
    // Cost basis folds exactly like value: duplicate reads of one position split its cost
    // basis across rows the same way they split its value. A row with no readable cost
    // basis contributes nothing — the known figure survives, it is never zeroed by the
    // missing one — and two rows with no cost basis at all stay absent (undefined), not 0.
    const costBasis = prior.costBasis != null || r.costBasis != null
      ? (prior.costBasis ?? 0) + (r.costBasis ?? 0)
      : undefined
    byTicker.set(sym, { ticker: sym, units, value, price: units > 0 ? value / units : undefined, currency: prior.currency ?? r.currency, costBasis })
  }
  return [...byTicker.values()]
}
