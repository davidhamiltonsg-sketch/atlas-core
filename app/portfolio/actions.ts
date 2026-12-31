"use server"

import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { YF_TICKER_MAP, YF_REVERSE_MAP } from "@/lib/yahoo-symbols"
import { getSession } from "@/lib/session"
import { fetchFlexPositions, fetchFlexActivity } from "@/lib/ibkr-flex"
import { upsertSnapshotToday, ensureCoreHoldings, ensureSbrPresentation, importIbkrActivityForUser } from "@/lib/holdings-sync"
import { ibkrCredentialsFor } from "@/lib/ibkr-config"
import { activePortfolioContext } from "@/lib/active-portfolio"
import Anthropic from "@anthropic-ai/sdk"
import { SBR_SPEC, ATLAS_SPEC, reportingCurrencyForConstitution, sbrFund } from "@/lib/portfolio-spec"
import { assertCanMutateOwner } from "@/lib/mutation-auth"
import { economicSleeveTicker, instrumentIdentity, GOVERNED_LINE_ALIASES } from "@/lib/instrument-identity"
import { mandatedSleeveFor } from "@/lib/ratified/divergence"
import { GOVERNANCE_UNIVERSE } from "@/lib/approved-alternatives"
import { valueConsistentPrice } from "@/lib/unit-price"
import { findDuplicateGroups } from "@/lib/holding-duplicates"
import { getCachedUsdSgdRate, getCachedEurSgdRate, convertToSgd, isConvertibleToSgd } from "@/lib/fx-cache"
import { describeExtractionError } from "@/lib/extraction-error"
import { parseExtractedHoldings, uploadProblem, type UploadMimeType } from "@/lib/extraction-guards"
import { limitedFor, recordHit } from "@/lib/rate-limit"
import { foldDuplicateExtractedRows, resolveScreenshotCostBasis, isCostBasisPlausible, type ExtractedRowInput } from "@/lib/screenshot-import"
import { recordSyncAttempt } from "@/lib/sync-status"
import { canSyncWithIbkr, getTimeUntilNextIbkrSync, formatTimeRemaining, recordIbkrSync } from "@/lib/ibkr-rate-limiter"

// Yahoo Finance ticker overrides for non-US instruments held by SBR users.
// Tickers whose Yahoo Finance price is already in SGD (no USD→SGD conversion needed).
const YF_SGD_PRICED = new Set<string>()

const YF_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]

// Manual update: create new snapshots for one or more holdings.
// `currency` names the currency the typed "price" is actually in — the UI's own field label
// ("Price (fund currency)") already asks for a native-currency price, and the owner's currency
// selector confirms which one, so this is trusted the same way the screenshot import's
// AI-guessed currency now is: converted through convertToSgd, never assumed to already be SGD.
// Omitted currency (an older client) falls back to the book's own reporting currency —
// Atlas is USD-native, SBR is SGD-native — rather than unconditionally assuming USD, which
// silently double-converted any SGD-native entry (SBR's A35) and mis-converted any EUR one
// (SBR's DBMFE) before this fix.
export async function updateHoldingsManually(
  updates: Array<{ holdingId: string; units: number; price: number; currency?: string }>
) {
  const session = await getSession()
  if (!session) throw new Error("Unauthenticated")
  const active = await activePortfolioContext(session)
  assertCanMutateOwner(session, active.owner.id)

  const usdSgdRate = await getCachedUsdSgdRate()
  const eurSgdRate = await getCachedEurSgdRate()
  const reportingCurrency = reportingCurrencyForConstitution(active.constitutionId)

  for (const u of updates) {
    // Verify holding belongs to this user
    const holding = await db.holding.findFirst({
      where: { id: u.holdingId, userId: active.owner.id },
    })
    if (!holding) continue

    // The fund spec is the authority on a governed fund's price currency:
    // a typed price for DBMFE is EUR, whatever the UI's currency selector
    // defaults to. Trusting the selector (or the reporting currency) is what
    // stored DBMFE's €132.76 as S$132.76 on 16 Nov 2026. A caller-supplied
    // currency that contradicts the spec is overridden and logged.
    const specCurrency = sbrFund(holding.ticker)?.currency
    let currency = u.currency?.trim().toUpperCase() || reportingCurrency
    if (specCurrency && currency !== specCurrency) {
      console.warn(`[updateHoldingsManually] ${holding.ticker} priced in "${currency}" but the spec says ${specCurrency} — using ${specCurrency}`)
      currency = specCurrency
    }
    if (!isConvertibleToSgd(currency, eurSgdRate)) {
      console.warn(`[updateHoldingsManually] ${holding.ticker} priced in unhandled currency "${currency}" — value stored unconverted`)
    }
    // upsertSnapshotToday, not a raw create: this was the only writer in the app that used
    // db.snapshot.create directly, so two manual edits on the same day left two snapshots for
    // the same holding — breaking the one-row-per-holding-per-day invariant the value-history
    // chart and every "latest snapshot" read depend on.
    await upsertSnapshotToday(u.holdingId, {
      units: u.units,
      price: u.price,
      value: convertToSgd(u.units * u.price, currency, usdSgdRate, eurSgdRate),
    })
  }

  revalidatePath("/portfolio")
  revalidatePath("/")
  revalidatePath("/reports")
  revalidatePath("/forecast")
  revalidatePath("/risk")
  revalidatePath("/mission-control")
}

// Apply screenshot-extracted holdings: update existing tickers and create governed ones.
// GUARDED since the phantom-position incident: the importer used to silently create or
// overwrite ANY OCR-returned row, which let a misread screenshot mint fake positions
// (and even overwrite governed rows with absurd unit counts). Now:
//   — creating a ticker outside the governed universe / known transition set, or
//   — changing an existing holding's units by more than 5×, or
//   — moving the portfolio total by more than 3×
// returns those rows as `needsConfirmation` instead of writing. The owner re-applies
// them explicitly with confirmed: true. SBR keeps its hard whitelist (never bypassed).
const SBR_ALLOWED_TICKERS = new Set(SBR_SPEC.funds.map(f=>f.ticker))
// Genuinely outside the book. NOT the §5.6 stand-ins: VWO, SMH.US and GBTC used to be on this
// list, and under v1.2 they are divergent members of governed sleeves — held at original cost
// basis, counted in their sleeve's weight, and explicitly not migration items.
const ATLAS_KNOWN_LEGACY = ["VT", "QQQM"] as const
/** A held line is legacy only when §5.6 does not map it into a sleeve. */
const isAtlasLegacyTicker = (t: string) => mandatedSleeveFor(t) === null && !GOVERNED_LINE_ALIASES[t.trim().toUpperCase()]
const UNIT_DELTA_LIMIT = 5   // flag a >5× (or <1/5×) unit change on an existing holding
const TOTAL_DELTA_LIMIT = 3  // flag an import that moves the portfolio total >3× either way
// flag a single row whose own value disagrees with its own units × price by more than this —
// units and price can be OCR'd correctly from one table column while the value column (a
// different column, on the same row) is misread, and the portfolio-total guard alone only
// catches that when it's large enough to swing the WHOLE import >3×. A DBMFE/EQAC-sized
// position can misread its value by 100-2000× and still slip under that aggregate threshold
// if the rest of the book is large — this catches it at the row itself instead.
const VALUE_CONSISTENCY_LIMIT = 3

export interface NeedsConfirmationRow extends ExtractedRowInput {
  reason: string
  // Only set for rows held by the portfolio-total guard: the holding's current DB value,
  // so the UI can show "was S$X, now S$Y" per row instead of repeating one long sentence
  // on every row (that repetition read as a bug — see the totalMismatch banner below).
  currentValue?: number | null
  // True when the row has no usable units/value at all — re-sending it with confirmed:true
  // still writes nothing (there is no number to write), unlike every other flagged reason,
  // which confirmed:true DOES apply. The UI must not offer "Import anyway" for these rows,
  // or a resend result silently no-ops behind a "saved" message.
  unreadable?: boolean
}

export async function applyExtractedHoldings(
  rows: ExtractedRowInput[],
  opts: { confirmed?: boolean } = {},
): Promise<{
  updated: number
  created: number
  needsConfirmation: NeedsConfirmationRow[]
  // Present only when the TOTAL_DELTA_LIMIT guard fired, so the UI can render ONE banner
  // instead of duplicating the same sentence across every flagged row.
  totalMismatch?: { currentTotal: number; proposedTotal: number }
}> {
  const session = await getSession()
  if (!session) throw new Error("Unauthenticated")
  const active = await activePortfolioContext(session)
  assertCanMutateOwner(session, active.owner.id)
  const constitutionId = active.constitutionId
  const ownerId = active.owner.id
  const isSbr = constitutionId === "silicon-brick-road"
  const confirmed = opts.confirmed === true

  const usdSgdRate = await getCachedUsdSgdRate()
  const eurSgdRate = await getCachedEurSgdRate()
  const existing = await db.holding.findMany({
    where: { userId: ownerId },
    include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
  })
  const byTicker = new Map(existing.map((h) => [h.ticker, h]))
  const atlasAllowedNew = new Set<string>([...GOVERNANCE_UNIVERSE, ...ATLAS_KNOWN_LEGACY])

  const needsConfirmation: NeedsConfirmationRow[] = []
  const candidates: Array<ExtractedRowInput & { sym: string; newValue: number }> = []

  // A vision extraction can return the same ticker twice in ONE batch — an overlapping or
  // re-scrolled screenshot region reading one real position as two rows. Each row used to be
  // processed independently: the 5x delta guard compared every row against the SAME pre-batch
  // snapshot (so two individually-plausible duplicates both passed), and the write loop called
  // upsertSnapshotToday once per row with no ticker-level dedup — its partial update meant the
  // second row silently overwrote the first with no warning and no trace (the September VFEA
  // incident: 166 -> 589 units, no confirmation prompt, no governance log entry). Folding
  // same-ticker rows into one BEFORE any guard runs means exactly one candidate reaches the
  // write path per ticker, and the guards see the batch's real combined change instead of a
  // stale per-row slice. Applied unconditionally (not just on the first, unconfirmed pass) since
  // a confirmed:true resend of flagged duplicate rows would otherwise hit the same bug.
  const foldedRows = foldDuplicateExtractedRows(rows)

  for (const r of foldedRows) {
    const sym = r.ticker?.trim().toUpperCase()
    if (!sym) continue // nothing to act on at all — not even a ticker was extracted
    // value is the authoritative field (see ExtractedRowInput) — a row with a real value but
    // no price is still a real position, not a misread row. A ticker WAS read here, so a bad
    // units/value reading must surface as needsConfirmation,
    // not vanish via a silent `continue` — that silent drop is exactly what made a real
    // holding (SMH, on a screenshot where its unit count misread as blank/zero) disappear
    // from a manual import with no error and no trace in the UI.
    if (!(r.units > 0)) {
      if (!confirmed) needsConfirmation.push({ ticker: sym, units: r.units, price: r.price, value: r.value, unreadable: true, reason: `${sym} was recognised but its unit count could not be read from the screenshot — enter it manually instead.` })
      continue
    }
    const extractedValue = typeof r.value === "number" && Number.isFinite(r.value) && r.value > 0 ? r.value : null
    if (extractedValue === null) {
      if (!confirmed) needsConfirmation.push({ ticker: sym, units: r.units, price: r.price, value: r.value, unreadable: true, reason: `${sym} was recognised but its value could not be read from the screenshot — enter it manually instead.` })
      continue
    }
    const held = byTicker.get(sym)
    // Convert the extracted value into SGD using ITS OWN currency — never assume the
    // screenshot's value column is already SGD. Missing `currency` (older payloads, or the
    // model genuinely found no label) falls back to the BOOK's own reporting currency
    // (reportingCurrencyForConstitution: Atlas is USD-native, SBR is SGD-native) rather than
    // hardcoding SGD — Atlas's IBKR positions are shown in USD far more often than not.
    const reportingCurrency = reportingCurrencyForConstitution(constitutionId)
    let currency = r.currency?.trim().toUpperCase() || reportingCurrency
    // Same spec override as manual entry: an AI-guessed "SGD" for DBMFE is
    // the same misread as a UI default — the spec says EUR, so EUR it is.
    const specCurrency = sbrFund(sym)?.currency
    if (specCurrency && currency !== specCurrency) {
      console.warn(`[applyScreenshotHoldings] ${sym} read in "${currency}" but the spec says ${specCurrency} — using ${specCurrency}`)
      currency = specCurrency
    }
    // Cross-check an explicit-but-unconfirmable "SGD" claim: IBKR's per-position columns are
    // typically shown in the position's OWN trading currency (same as `price`), not the
    // account's base currency — unlike the account-level summary total. A screenshot with no
    // visible currency symbol gives the vision model nothing real to read, and it can default
    // to "SGD" regardless. If the claimed "conversion" did nothing at all (value ≈ units ×
    // price — no FX factor was actually applied) and this book's real reporting currency
    // isn't SGD, the claim is almost certainly wrong: trust the book's own currency instead.
    // This is exactly the bug that showed Atlas's raw USD total as if it were already SGD.
    //
    // The reference price prefers the freshly extracted `price`, but falls back to the
    // holding's own LAST KNOWN price when the model omitted price entirely (it often does —
    // see ExtractedRowInput's own doc comment) — otherwise a screenshot with no visible price
    // column at all would skip this check completely and let a wrong "SGD" claim straight
    // through, exactly the gap that let this bug resurface after the first fix. A wider
    // tolerance (15% vs 5%) accounts for real price movement since that last snapshot, where
    // the live-price check can compare against the SAME extraction's own number exactly.
    const referencePrice = r.price && r.price > 0 ? r.price : held?.snapshots[0]?.price ?? 0
    const referenceTolerance = r.price && r.price > 0 ? 0.05 : 0.15
    if (currency === "SGD" && reportingCurrency !== "SGD" && referencePrice > 0) {
      const impliedNative = r.units * referencePrice
      if (impliedNative > 0 && Math.abs(extractedValue - impliedNative) / impliedNative < referenceTolerance) {
        currency = reportingCurrency
      }
    }
    if (!isConvertibleToSgd(currency, eurSgdRate)) {
      if (!confirmed) needsConfirmation.push({ ticker: sym, units: r.units, price: r.price, value: r.value, currency: r.currency, unreadable: true, reason: `${sym}'s value was read in ${currency}, a currency this app can't convert to SGD yet — enter it manually instead.` })
      continue
    }
    const newValue = convertToSgd(extractedValue, currency, usdSgdRate, eurSgdRate)

    // A row's own units × its own freshly-read price should roughly match its own freshly-read
    // value — all three came off the same table row. When they don't, one column was misread;
    // trust neither blindly and ask instead, rather than silently write the "value" figure (or
    // rely solely on the portfolio-total guard, which a single bad row can slip under — see
    // VALUE_CONSISTENCY_LIMIT above).
    if (!confirmed && r.price && r.price > 0) {
      const impliedValue = convertToSgd(r.units * r.price, currency, usdSgdRate, eurSgdRate)
      if (impliedValue > 0 && (newValue > impliedValue * VALUE_CONSISTENCY_LIMIT || newValue < impliedValue / VALUE_CONSISTENCY_LIMIT)) {
        needsConfirmation.push({
          ticker: sym, units: r.units, price: r.price, value: r.value, currency: r.currency, costBasis: r.costBasis,
          currentValue: held?.snapshots[0]?.value ?? null,
          reason: `${sym}'s value (S$${Math.round(newValue).toLocaleString("en-SG")}) doesn't match its own units × price (S$${Math.round(impliedValue).toLocaleString("en-SG")} implied) — one of the two was likely misread. Verify against your brokerage or enter manually.`,
        })
        continue
      }
    }

    // Cost-basis sanity, against the statement's own figures: the row's value is the
    // reference the extractor already proved it can read (it passed its own consistency
    // check above), so a cost basis wildly out of line with it is almost certainly a
    // misread column — P&L or daily change read in place of cost basis — or a digit
    // error, not a real position. Same rule as every other guard here: flag it for
    // confirmation, never silently write it and never silently drop it. A row with no
    // readable cost basis skips this entirely (the resolver returns null) and carries
    // any existing cost basis forward untouched.
    if (!confirmed) {
      const basisSgd = resolveScreenshotCostBasis(r.costBasis, currency, newValue, usdSgdRate, eurSgdRate)?.costBasis
      if (basisSgd != null && !isCostBasisPlausible(basisSgd, newValue)) {
        needsConfirmation.push({
          ticker: sym, units: r.units, price: r.price, value: r.value, currency: r.currency, costBasis: r.costBasis,
          currentValue: held?.snapshots[0]?.value ?? null,
          reason: `${sym}'s cost basis (S$${Math.round(basisSgd).toLocaleString("en-SG")}) doesn't line up with its own value (S$${Math.round(newValue).toLocaleString("en-SG")}) — the cost-basis column was likely misread, or another column read in its place. Verify against your brokerage before confirming.`,
        })
        continue
      }
    }

    if (!held) {
      // SBR whitelist is a hard boundary — never bypassed, even with confirmed: true.
      if (isSbr && !SBR_ALLOWED_TICKERS.has(sym)) continue
      if (!isSbr && !atlasAllowedNew.has(sym) && !confirmed) {
        needsConfirmation.push({ ...r, ticker: sym, reason: `${sym} is not in the plan or its known transition set — creating it needs your confirmation.` })
        continue
      }
    } else if (!confirmed) {
      const oldUnits = held.snapshots[0]?.units ?? 0
      if (oldUnits > 0) {
        const ratio = r.units / oldUnits
        if (ratio > UNIT_DELTA_LIMIT || ratio < 1 / UNIT_DELTA_LIMIT) {
          needsConfirmation.push({ ...r, ticker: sym, reason: `${sym} would change from ${oldUnits.toLocaleString("en-SG")} to ${r.units.toLocaleString("en-SG")} units (×${ratio.toFixed(1)}) — confirm this is really what you hold.` })
          continue
        }
      }
    }
    candidates.push({ ...r, sym, newValue, currency })
  }

  // Portfolio-total guard: an import that swings NAV by >3× either way is almost
  // certainly a misread screenshot — hold everything for confirmation.
  let totalMismatch: { currentTotal: number; proposedTotal: number } | undefined
  if (!confirmed && candidates.length > 0) {
    const currentTotal = existing.reduce((s, h) => s + (h.snapshots[0]?.value ?? 0), 0)
    const candidateTickers = new Set(candidates.map((c) => c.sym))
    const proposedTotal = candidates.reduce((s, c) => s + c.newValue, 0)
      + existing.filter((h) => !candidateTickers.has(h.ticker)).reduce((s, h) => s + (h.snapshots[0]?.value ?? 0), 0)
    if (currentTotal > 0 && (proposedTotal > currentTotal * TOTAL_DELTA_LIMIT || proposedTotal < currentTotal / TOTAL_DELTA_LIMIT)) {
      totalMismatch = { currentTotal: Math.round(currentTotal), proposedTotal: Math.round(proposedTotal) }
      // Per-row reason stays short and row-specific (was/now) — the shared explanation lives
      // once in totalMismatch, not repeated verbatim on every row (see update-portfolio-modal.tsx).
      for (const c of candidates) {
        const oldValue = byTicker.get(c.sym)?.snapshots[0]?.value ?? null
        needsConfirmation.push({
          ticker: c.sym, units: c.units, price: c.price, value: c.value, currency: c.currency, costBasis: c.costBasis,
          currentValue: oldValue,
          reason: oldValue !== null
            ? `Was S$${Math.round(oldValue).toLocaleString("en-SG")}, now S$${Math.round(c.newValue).toLocaleString("en-SG")}.`
            : `New position at S$${Math.round(c.newValue).toLocaleString("en-SG")}.`,
        })
      }
      candidates.length = 0
    }
  }

  let updated = 0
  let created = 0
  for (const c of candidates) {
    let holding = byTicker.get(c.sym)
    if (!holding) {
      // No DB unique constraint exists on (userId, ticker) — re-check immediately before
      // create so a concurrent import/sync can't mint a duplicate Holding row.
      const fresh = await db.holding.findFirst({
        where: { userId: ownerId, ticker: c.sym },
        include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
      })
      if (fresh) { holding = fresh; byTicker.set(c.sym, fresh) }
    }
    if (!holding) {
      const createdRow = await db.holding.create({
        data: { userId: ownerId, ticker: c.sym, name: c.sym, targetPct: 0, hardCapPct: null, toleranceBand: 2.5, color: "#64748b" },
      })
      holding = { ...createdRow, snapshots: [] }
      byTicker.set(c.sym, holding) // a duplicate ticker later in the batch must not create twice
      created++
    }
    // units × price × USDSGD is only correct for USD-quoted lines — DBMFE is EUR-quoted and
    // LSE lines can print in GBp. The vision extractor reads the account-base (SGD) value
    // column directly; prefer it when present and sane (already folded into newValue).
    // Value is authoritative SGD; a misread OCR price (e.g. an SGD-converted column)
    // must not be stored as-is next to it — see lib/unit-price.ts.
    // Cost basis rides on the same resolved currency as value (c.currency is the
    // post-override, post-cross-check currency — the spec override and SGD cross-check
    // above already applied before the candidate was pushed). When the row carried no
    // readable cost basis the resolver returns null and the spread adds NO cost-basis
    // keys at all — upsertSnapshotToday then carries any existing cost basis forward
    // instead of nulling it. Never pass an explicit null here: "costBasis" in data
    // would defeat that rule.
    await upsertSnapshotToday(holding.id, {
      units: c.units, price: valueConsistentPrice(c.units, c.price ?? 0, c.newValue, usdSgdRate, { currency: c.currency, eurSgdRate }), value: c.newValue,
      ...(resolveScreenshotCostBasis(c.costBasis, c.currency, c.newValue, usdSgdRate, eurSgdRate) ?? {}),
    })
    updated++
  }

  if (updated > 0 || created > 0) {
    for (const p of ["/portfolio", "/", "/reports", "/forecast", "/compliance", "/risk", "/mission-control", "/next"]) revalidatePath(p)
  }
  return { updated, created, needsConfirmation, totalMismatch }
}

// ─── Owner data correction (phantom-position recovery) ──────────────────────
// Snapshots carry NO provenance marker, and the one-row-per-day upsert lets a later
// import overwrite an IBKR-sourced row in place — so "reverse everything that didn't
// come from IBKR" cannot be done safely from history. The corrective path is instead
// owner-entered truth: for each holding the owner states the REAL units (and optionally
// the REAL SGD value, e.g. from the TWS screen); a corrective snapshot is written and
// every change is recorded in the governance log. Append-only — nothing is deleted.
export interface PositionCorrection {
  holdingId: string
  units: number          // true units held (0 = position does not exist)
  valueSgd?: number | null // true SGD market value; omitted → units × latest SGD price per unit
}

export async function correctPositions(
  corrections: PositionCorrection[],
): Promise<{ success?: true; applied?: number; error?: string }> {
  const session = await getSession()
  if (!session) return { error: "Unauthenticated." }
  const active = await activePortfolioContext(session)
  try { assertCanMutateOwner(session, active.owner.id) } catch (error) {
    return { error: error instanceof Error ? error.message : "Read-only access." }
  }
  if (!Array.isArray(corrections) || corrections.length === 0) return { error: "Nothing to correct." }
  if (corrections.length > 100) return { error: "Too many corrections in one batch." }

  const governedSet = new Set(
    (active.constitutionId === "silicon-brick-road" ? SBR_SPEC : ATLAS_SPEC).funds.map((f) => f.ticker),
  )

  let applied = 0
  for (const c of corrections) {
    if (!Number.isFinite(c.units) || c.units < 0) continue
    const holding = await db.holding.findFirst({
      where: { id: c.holdingId, userId: active.owner.id },
      include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
    })
    if (!holding) continue
    const latest = holding.snapshots[0]
    const oldUnits = latest?.units ?? 0
    const oldValue = latest?.value ?? 0
    // SGD per unit from the latest snapshot (value/units — robust across quote currencies).
    const perUnitSgd = latest && latest.units > 0 && latest.value > 0 ? latest.value / latest.units : 0
    const value = typeof c.valueSgd === "number" && Number.isFinite(c.valueSgd) && c.valueSgd >= 0
      ? c.valueSgd
      : c.units * perUnitSgd
    if (Math.abs(c.units - oldUnits) < 1e-9 && Math.abs(value - oldValue) < 0.005) continue

    // Corrective snapshot: stale cost basis / P&L from the erroneous data is cleared —
    // the next IBKR sync restores the authoritative basis.
    await upsertSnapshotToday(holding.id, {
      units: c.units,
      price: c.units > 0 ? (latest?.price ?? 0) : 0,
      value: c.units > 0 ? value : 0,
      costBasis: null,
      unrealizedPnl: null,
      costBasisFxRate: null,
    })
    // A zeroed row outside the governed universe closes (drops out of display); governed
    // rows stay ACTIVE as the target architecture even at zero.
    if (c.units === 0 && !governedSet.has(economicSleeveTicker(holding.ticker, "atlas-core"))) {
      await db.holding.update({ where: { id: holding.id }, data: { instrumentStatus: "CLOSED" } })
    }
    await db.governanceLog.create({
      data: {
        userId: active.owner.id,
        event: "EXCEPTION_LOGGED",
        details: `Data correction: ${holding.ticker} ${oldUnits.toLocaleString("en-SG")} units (S$${Math.round(oldValue).toLocaleString("en-SG")}) → ${c.units.toLocaleString("en-SG")} units (S$${Math.round(c.units > 0 ? value : 0).toLocaleString("en-SG")}). Owner-entered true position; prior data judged erroneous (import provenance is not recorded). History retained.`,
      },
    })
    applied++
  }

  for (const p of ["/portfolio", "/", "/reports", "/forecast", "/compliance", "/risk", "/mission-control", "/next", "/contributions"]) revalidatePath(p)
  return { success: true, applied }
}

// ─── Duplicate-holding merge (owner/admin) ───────────────────────────────────
// The DB has no unique constraint on (userId, ticker), and an earlier importer bug
// could create the same ticker twice in one batch. This merges each literal
// same-ticker group: the canonical row (cost basis > freshest snapshot > oldest)
// keeps the group's SUMMED units/value via a corrective snapshot, every other row
// is zeroed and CLOSED (same semantics as removeErroneousPosition), and each group
// gets a governance-log entry. Append-only — no rows or history are deleted.
export async function mergeDuplicateHoldings(): Promise<{ success?: true; merged?: number; closed?: number; error?: string }> {
  const session = await getSession()
  if (!session) return { error: "Unauthenticated." }
  const active = await activePortfolioContext(session)
  try { assertCanMutateOwner(session, active.owner.id) } catch (error) {
    return { error: error instanceof Error ? error.message : "Read-only access." }
  }

  const holdings = await db.holding.findMany({
    where: { userId: active.owner.id },
    include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
  })
  const groups = findDuplicateGroups(holdings)
  if (groups.length === 0) return { success: true, merged: 0, closed: 0 }

  const usdSgdRate = await getCachedUsdSgdRate()
  let merged = 0
  let closed = 0
  for (const g of groups) {
    const contributingClosed = g.close.filter((r) => (r.snapshots[0]?.units ?? 0) > 0 || (r.snapshots[0]?.value ?? 0) > 0)
    if (contributingClosed.length > 0) {
      // Fold the duplicates' real position into the kept row so no value is lost.
      // Cost basis is summed only when EVERY contributing row carries one; otherwise it
      // is cleared and the next IBKR sync restores the authoritative figure.
      const contributing = [g.keep, ...contributingClosed]
        .map((r) => r.snapshots[0])
        .filter((snap): snap is NonNullable<typeof snap> => !!snap && (snap.units > 0 || snap.value > 0))
      const costBasis = contributing.length > 0 && contributing.every((snap) => snap.costBasis != null)
        ? contributing.reduce((sum, snap) => sum + (snap.costBasis ?? 0), 0)
        : null
      // A single rate can't honestly represent a sum of cost bases each possibly captured at
      // a different one — even when every contributing row happens to share the same rate,
      // this stays null rather than assuming that (see lib/valuation.ts's fxEffectSgd).
      await upsertSnapshotToday(g.keep.id, {
        units: g.totalUnits,
        price: valueConsistentPrice(g.totalUnits, g.keep.snapshots[0]?.price ?? 0, g.totalValueSgd, usdSgdRate),
        value: g.totalValueSgd,
        costBasis,
        unrealizedPnl: null,
        costBasisFxRate: null,
      })
    }
    for (const r of g.close) {
      await upsertSnapshotToday(r.id, { units: 0, price: 0, value: 0, costBasis: 0, unrealizedPnl: 0, costBasisFxRate: null })
      await db.holding.update({ where: { id: r.id }, data: { instrumentStatus: "CLOSED" } })
      closed++
    }
    await db.governanceLog.create({
      data: {
        userId: active.owner.id,
        event: "EXCEPTION_LOGGED",
        details: contributingClosed.length > 0
          ? `Duplicate holdings merged: kept ${g.ticker} row …${g.keep.id.slice(-6)} with the group's combined ${g.totalUnits.toLocaleString("en-SG")} units (S$${Math.round(g.totalValueSgd).toLocaleString("en-SG")}); zeroed and closed ${g.close.length} duplicate row(s) [${g.close.map((r) => `…${r.id.slice(-6)}`).join(", ")}]. Append-only; history retained.`
          : `Duplicate holdings merged: kept ${g.ticker} row …${g.keep.id.slice(-6)}; closed ${g.close.length} empty duplicate row(s) [${g.close.map((r) => `…${r.id.slice(-6)}`).join(", ")}] without changing the kept position. Append-only; history retained.`,
      },
    })
    merged++
  }

  for (const p of ["/portfolio", "/", "/reports", "/forecast", "/compliance", "/risk", "/mission-control", "/next", "/contributions"]) revalidatePath(p)
  return { success: true, merged, closed }
}

// Owner-only correction for an erroneous NON-GOVERNED row (e.g. a phantom position created
// by a misread screenshot import). Append-only: the holding row and its history stay in the
// DB — a zero snapshot is written (same close semantics as the IBKR sync), the row is marked
// CLOSED, and the correction is recorded in the governance log. Governed sleeve positions
// can never be zeroed from the UI.
export async function removeErroneousPosition(holdingId: string): Promise<{ success?: true; error?: string }> {
  const session = await getSession()
  if (!session) return { error: "Unauthenticated." }
  const active = await activePortfolioContext(session)
  try { assertCanMutateOwner(session, active.owner.id) } catch (error) {
    return { error: error instanceof Error ? error.message : "Read-only access." }
  }

  const holding = await db.holding.findFirst({ where: { id: holdingId, userId: active.owner.id } })
  if (!holding) return { error: "Holding not found." }
  const governedTickers = active.constitutionId === "silicon-brick-road" ? SBR_SPEC.funds.map((f) => f.ticker) : ATLAS_SPEC.funds.map((f) => f.ticker)
  const governedSet = new Set<string>(governedTickers)
  if (holding.targetPct > 0 || governedSet.has(economicSleeveTicker(holding.ticker, "atlas-core"))) {
    return { error: "Only non-governed rows can be corrected. Governed positions change through contributions and documented trades." }
  }

  await upsertSnapshotToday(holding.id, { units: 0, price: 0, value: 0, costBasis: 0, unrealizedPnl: 0, costBasisFxRate: null })
  await db.holding.update({ where: { id: holding.id }, data: { instrumentStatus: "CLOSED" } })
  await db.governanceLog.create({
    data: {
      userId: active.owner.id,
      event: "EXCEPTION_LOGGED",
      details: `Erroneous ${holding.ticker} position zeroed by owner from the Position Ledger (data correction — row and history retained for audit).`,
    },
  })

  for (const p of ["/portfolio", "/", "/reports", "/forecast", "/compliance", "/risk", "/mission-control", "/next"]) revalidatePath(p)
  return { success: true }
}

// Live refresh: update prices AND share counts.
// Share counts (units) can only come from the brokerage, so when IBKR Flex is configured
// we pull live positions (units + mark price + value) — the source of truth. Holdings IBKR
// doesn't report, and the case where IBKR is unconfigured/unavailable, fall back to Yahoo
// Finance price-only with units carried forward.
type RefreshLivePricesResult = {
  success: boolean; updated?: number; unitsUpdated?: number; added?: number; removed?: number; source?: "ibkr" | "yahoo"; note?: string; error?: string
}

// Thin wrapper so every call — success or failure — lands in SyncStatus (lib/sync-status.ts),
// without threading recording calls through refreshLivePricesImpl's several early-return
// paths below.
export async function refreshLivePrices(opts: { withIbkr?: boolean; reconcile?: boolean } = {}): Promise<RefreshLivePricesResult> {
  const session = await getSession()
  if (!session) throw new Error("Unauthenticated")
  const active = await activePortfolioContext(session)

  // This is the heaviest IBKR path in the app and it was the only one with no server-side
  // gate at all: components/auto-refresh.tsx fires it from a useEffect on every mount of
  // /portfolio, guarded solely by a localStorage timestamp — exactly the bypassable client
  // check lib/ibkr-rate-limiter.ts was written to replace. Every hard reload, every private
  // window, every second device spent another Flex report against the same token.
  //
  // When the window is closed we DOWNGRADE rather than fail: the refresh proceeds on Yahoo
  // quotes, which is precisely what the manual "Refresh prices" button already does (it
  // passes no withIbkr at all). So the page still updates; it just stops re-billing IBKR.
  let effective = opts
  let gated = false
  if (opts.withIbkr && !(await canSyncWithIbkr(active.owner.id))) {
    gated = true
    effective = { ...opts, withIbkr: false, reconcile: false }
  }

  const result = await refreshLivePricesImpl(effective)

  // Advance the window only on a refresh that actually reached IBKR and succeeded. Recording
  // a failed or downgraded run would lock the owner out for six hours over an IBKR outage.
  if (opts.withIbkr && !gated && result.success) await recordIbkrSync(active.owner.id)

  await recordSyncAttempt(active.owner.id, "positions", result.success ? "success" : "failure", result.error)

  // A rate-limit gate downgrades to Yahoo (above), which now succeeds for SBR too — this
  // only fires on top of an actual failure (e.g. Yahoo itself unreachable), to say why IBKR
  // wasn't retried instead of leaving whatever generic error Yahoo failed with.
  if (gated && !result.success) {
    const remaining = formatTimeRemaining(await getTimeUntilNextIbkrSync(active.owner.id))
    return { ...result, error: `IBKR sync is rate limited for another ${remaining}. ${result.error ?? ""}`.trim() }
  }
  return result
}

async function refreshLivePricesImpl(opts: { withIbkr?: boolean; reconcile?: boolean } = {}): Promise<RefreshLivePricesResult> {
  const withIbkr = opts.withIbkr !== false        // default: use IBKR when configured
  const reconcile = opts.reconcile ?? withIbkr     // add/remove holdings only when we have brokerage truth
  const session = await getSession()
  if (!session) throw new Error("Unauthenticated")
  const active = await activePortfolioContext(session)
  assertCanMutateOwner(session, active.owner.id)
  const constitutionId = active.constitutionId
  const ownerId = active.owner.id
  if (constitutionId === "atlas-core") {
    await ensureCoreHoldings(ownerId)
  } else {
    await ensureSbrPresentation(ownerId)
  }

  const holdings = await db.holding.findMany({
    where: { userId: ownerId },
    include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
  })

  if (holdings.length === 0) return { success: false, error: "No holdings found" }

  // Yahoo Finance API — map governed tickers to their exchange-qualified symbols.
  const yfSymbols = holdings.map(h => YF_TICKER_MAP[h.ticker] ?? h.ticker)
  // Tickers are user input: encode each so it cannot add query parameters or path segments.
  const symbols = yfSymbols.map(encodeURIComponent).join(",")

  const priceMap: Record<string, number> = {}
  // Populated only by the per-ticker v8/finance/chart fallback below, whose response carries
  // an authoritative meta.currency per symbol — the batch v7/finance/quote endpoint's fields
  // don't request one, so a batch-sourced price stays under the old isSgdPriced-or-USD
  // assumption (unchanged behavior) rather than being guessed here.
  const currencyMap: Record<string, string> = {}
  let batchSuccess = false

  for (const host of YF_HOSTS) {
    try {
      const res = await fetch(
        `https://${host}/v7/finance/quote?symbols=${symbols}&fields=regularMarketPrice,shortName`,
        { headers: { "User-Agent": "Mozilla/5.0 (compatible; AtlasPortfolio/1.0)" }, cache: "no-store" }
      )
      if (res.ok) {
        const data = await res.json()
        const quotes: Array<{ symbol: string; regularMarketPrice: number }> = data?.quoteResponse?.result ?? []
        for (const q of quotes) {
          // Reverse-map exchange-qualified symbols back to governed database keys.
          const dbTicker = YF_REVERSE_MAP[q.symbol] ?? q.symbol
          if (q.regularMarketPrice) priceMap[dbTicker] = q.regularMarketPrice
        }
        if (Object.keys(priceMap).length > 0) { batchSuccess = true; break }
      }
    } catch {}
  }

  // Per-ticker fallback: try v8/chart on query1 then query2 for any missing tickers
  if (!batchSuccess || Object.keys(priceMap).length < holdings.length) {
    const missing = holdings.filter(h => !priceMap[h.ticker])
    for (const h of missing) {
      const yfTicker = YF_TICKER_MAP[h.ticker] ?? h.ticker
      for (const host of YF_HOSTS) {
        try {
          const r = await fetch(
            `https://${host}/v8/finance/chart/${encodeURIComponent(yfTicker)}?interval=1d&range=1d`,
            { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store" }
          )
          if (r.ok) {
            const d = await r.json()
            const meta = d?.chart?.result?.[0]?.meta
            const price = meta?.regularMarketPrice
            if (price) {
              priceMap[h.ticker] = price
              if (meta?.currency) currencyMap[h.ticker] = meta.currency
              break
            }
          }
        } catch {}
      }
    }
  }

  // ── IBKR positions — brokerage truth for SHARE COUNTS (units + mark price + value) ──
  // SBR users get their own Flex tokens (IBKR_SBR_*), falling back to the main tokens
  // if the SBR account isn't wired up yet. Shared with the modal + cron sync paths.
  const { token: ibkrToken, positionsQuery: ibkrQuery } = ibkrCredentialsFor(constitutionId)
  // Canonical position map — ONE entry per real position, keyed by the identity-resolved
  // ticker (venue-ambiguous symbols like SMH US vs SMH UCITS only resolve correctly via
  // ISIN/CUSIP/exchange; see instrument-identity.ts). Used for creating not-yet-tracked
  // holdings below, where a second alias key would mint a duplicate row.
  const posMap: Record<string, { units: number; markPrice: number; positionValue: number; currency: string }> = {}
  const posIdentityMap: Record<string, ReturnType<typeof instrumentIdentity>> = {}
  // Alias map for MATCHING existing holdings only — also keyed by the raw display ticker,
  // so a row still stored under the old ambiguous symbol (not yet self-healed) finds its
  // position too.
  const posAliasMap: Record<string, { units: number; markPrice: number; positionValue: number; currency: string }> = {}
  const posIdentityAliasMap: Record<string, ReturnType<typeof instrumentIdentity>> = {}
  let ibkrError: string | null = null
  if (withIbkr && ibkrToken && ibkrQuery) {
    const r = await fetchFlexPositions(ibkrToken, ibkrQuery)
    if (r.success) {
      for (const p of r.positions) {
        const identity = instrumentIdentity({ symbol: p.symbol, isin: p.isin, cusip: p.cusip, exchange: p.exchange, conid: p.conid })
        const entry = { units: p.units, markPrice: p.markPrice, positionValue: p.positionValue, currency: p.currency }
        posMap[identity.ticker] = entry
        posIdentityMap[identity.ticker] = identity
        posAliasMap[identity.ticker] = entry
        posAliasMap[identity.displayTicker] = entry
        posIdentityAliasMap[identity.ticker] = identity
        posIdentityAliasMap[identity.displayTicker] = identity
      }
    } else {
      ibkrError = r.error
    }
  }
  const haveIbkr = Object.keys(posMap).length > 0

  // SBR previously refused to price itself from Yahoo at all — London-listed UCITS lines
  // can in principle be quoted in USD, GBP or GBp, and inferring SGD value from an
  // unlabelled Yahoo number risked a currency mixup (e.g. reading GBp as GBP is a 100x
  // error). The per-ticker v8/finance/chart fallback above now captures each quote's own
  // meta.currency, so that risk is resolved per holding rather than blocked wholesale: the
  // value-computation loop below only trusts a Yahoo price when its currency is both known
  // and convertible (isConvertibleToSgd), and otherwise leaves that one holding's price
  // untouched — same fail-safe shape as an unhandled IBKR position currency, just scoped to
  // the single holding instead of the whole refresh. IBKR Flex, when it succeeds, remains
  // authoritative for both units and cost basis regardless.

  if (Object.keys(priceMap).length === 0 && !haveIbkr) {
    return {
      success: false,
      error: ibkrError
        ? `Price API unavailable and IBKR sync failed: ${ibkrError}`
        : "Price API unavailable — both Yahoo Finance endpoints failed",
    }
  }

  const usdSgdRate = await getCachedUsdSgdRate()
  // DBMFE (SBR's managed-futures sleeve) is IBKR's "R EUR" share class — the one governed
  // fund actually reported in EUR by the brokerage. See convertToSgd's doc comment.
  const eurSgdRate = await getCachedEurSgdRate()

  let updated = 0
  let unitsUpdated = 0
  for (const holding of holdings) {
    const latest = holding.snapshots[0]
    const pos = posAliasMap[holding.ticker.toUpperCase()]
    const yh = priceMap[holding.ticker]

    let units: number
    let price: number
    let value: number

    if (pos) {
      // Brokerage truth confirms this row's real identity (ISIN/CUSIP/exchange) — self-heal
      // a ticker seeded before the venue was known (e.g. legacy US SMH stored as bare "SMH")
      // so governance scope, sleeve bucketing and price lookup all key off the right value.
      const identity = posIdentityAliasMap[holding.ticker.toUpperCase()]
      if (identity && identity.ticker !== holding.ticker) {
        await db.holding.update({ where: { id: holding.id }, data: {
          ticker: identity.ticker, displayTicker: identity.displayTicker, instrumentKey: identity.instrumentKey,
          isin: identity.isin, cusip: identity.cusip, exchange: identity.exchange, ibkrConid: identity.ibkrConid,
          instrumentStatus: isAtlasLegacyTicker(identity.ticker) ? "LEGACY" : "ACTIVE",
        } })
        // Keep the in-memory row consistent with the write above — the reconcile block
        // below re-derives dbTickers/posMap lookups from this same `holdings` array, and
        // must see the corrected ticker rather than re-deriving the stale one.
        holding.ticker = identity.ticker
      }
      // Brokerage truth — update units AND price together.
      units = pos.units
      // positionValue is in the position's OWN trading currency, not pre-converted to SGD
      // despite the field name — see convertToSgd's doc comment for how this was confirmed.
      if (!isConvertibleToSgd(pos.currency, eurSgdRate)) {
        console.warn(`[refreshLivePrices] ${holding.ticker} reported in unhandled currency "${pos.currency}" — value stored unconverted`)
      }
      const rawValue = pos.positionValue > 0 ? pos.positionValue : pos.units * pos.markPrice
      value = convertToSgd(rawValue, pos.currency, usdSgdRate, eurSgdRate)
      // IBKR's positionValue is now converted to SGD above; keep the stored price consistent
      // with it (a stray mark in the wrong currency would otherwise contradict the value).
      // Pass the position's own currency: a EUR mark must be judged against the EUR
      // rate, not the USD rate it happens to sit within 20% of.
      price = valueConsistentPrice(units, pos.markPrice, value, usdSgdRate, { currency: pos.currency, eurSgdRate })
      if (!latest || Math.abs((latest.units ?? 0) - units) > 1e-6) unitsUpdated++
    } else if (yh && latest) {
      // Yahoo price-only — carry units forward (no brokerage data for this holding).
      const currency = currencyMap[holding.ticker]
      if (currency) {
        // Currency confirmed by the per-ticker chart fallback's own meta.currency — convert
        // properly instead of guessing. An unconvertible currency (unhandled by
        // convertToSgd) leaves this one holding's price untouched rather than risk a mixup.
        if (!isConvertibleToSgd(currency, eurSgdRate)) {
          console.warn(`[refreshLivePrices] ${holding.ticker} quoted by Yahoo in unhandled currency "${currency}" — price left unchanged`)
          continue
        }
        units = latest.units
        price = yh
        value = convertToSgd(latest.units * yh, currency, usdSgdRate, eurSgdRate)
      } else {
        // Currency not confirmed (batch-quote path, whose fields don't request one).
        // SGD-priced allowlist tickers keep the old behaviour. A governed fund
        // whose currency the spec knows (DBMFE → EUR) converts at that rate.
        // Anything else is left untouched: multiplying an unlabelled quote by
        // the USD rate was the 16 Nov misread (a EUR quote × USD rate), and
        // guessing is worse than a stale price.
        const yfSym = YF_TICKER_MAP[holding.ticker]
        const isSgdPriced = yfSym ? YF_SGD_PRICED.has(yfSym) : false
        const specCurrency = sbrFund(holding.ticker)?.currency
        units = latest.units
        price = yh
        if (isSgdPriced) {
          value = latest.units * yh
        } else if (specCurrency && isConvertibleToSgd(specCurrency, eurSgdRate)) {
          value = convertToSgd(latest.units * yh, specCurrency, usdSgdRate, eurSgdRate)
        } else {
          console.warn(`[refreshLivePrices] ${holding.ticker} quoted by Yahoo with no confirmed currency — price left unchanged`)
          continue
        }
      }
    } else {
      continue
    }

    await upsertSnapshotToday(holding.id, { units, price, value })
    updated++
  }

  // ── Reconcile holdings against the brokerage (only with a valid IBKR positions list) ──
  // fetchFlexPositions only succeeds with a non-empty list, so this never wipes everything
  // on a failed/empty report. Removal is SOFT (a 0-unit snapshot) — reversible, and it
  // preserves value history; the holding drops out of allocations.
  let added = 0
  let removed = 0
  if (reconcile && haveIbkr) {
    const dbTickers = new Set(holdings.map(h => h.ticker.toUpperCase()))

    // Add: positions IBKR reports that we don't track yet (created untracked, target 0%).
    for (const [sym, p] of Object.entries(posMap)) {
      if (dbTickers.has(sym)) continue
      // No unique constraint on (userId, ticker) — find-first immediately before create
      // so a concurrent sync/import can't mint a duplicate Holding row.
      const preexisting = await db.holding.findFirst({ where: { userId: ownerId, ticker: sym } })
      const created = preexisting ?? await db.holding.create({
        data: {
          userId: ownerId, ticker: sym, name: sym,
          targetPct: 0, hardCapPct: null, toleranceBand: 2.5, color: "#64748b",
        },
      })
      if (!isConvertibleToSgd(p.currency, eurSgdRate)) {
        console.warn(`[refreshLivePrices] new position ${sym} reported in unhandled currency "${p.currency}" — value stored unconverted`)
      }
      await upsertSnapshotToday(created.id, {
        units: p.units, price: p.markPrice,
        value: convertToSgd(p.positionValue > 0 ? p.positionValue : p.units * p.markPrice, p.currency, usdSgdRate, eurSgdRate),
      })
      added++
    }

    // Remove (soft): tracked holdings the brokerage no longer reports → zero them out.
    for (const holding of holdings) {
      if (posMap[holding.ticker.toUpperCase()]) continue
      const latest = holding.snapshots[0]
      if (!latest || latest.units === 0) continue // already closed / placeholder (e.g. SGOV, IBIT)
      await upsertSnapshotToday(holding.id, { units: 0, price: latest.price, value: 0 })
      removed++
    }
  }

  revalidatePath("/portfolio")
  revalidatePath("/")
  revalidatePath("/reports")
  revalidatePath("/forecast")
  revalidatePath("/compliance")
  revalidatePath("/risk")
  revalidatePath("/mission-control")

  const note = ibkrToken && ibkrQuery && !haveIbkr
    ? `IBKR sync unavailable (${ibkrError ?? "no positions returned"}) — prices updated from Yahoo; share counts unchanged.`
    : (!ibkrToken || !ibkrQuery)
    ? "Prices updated from Yahoo. Connect IBKR (IBKR_FLEX_TOKEN/QUERY_ID) to also sync share counts."
    : undefined

  return { success: true, updated, unitsUpdated, added, removed, source: haveIbkr ? "ibkr" : "yahoo", note }
}

// One-click cost-basis reconciliation. "Needs reconciliation" appears when a holding's
// cost basis can't be derived — IBKR's Flex positions report doesn't always carry it, and
// the fallback reconstructs it from imported Trade rows. Historically fixing that required
// walking the multi-step "Closing Refresh" modal (fetch → hand-select every execution/
// dividend/ledger row → confirm). This re-fetches the same Flex activity report and imports
// everything in one pass — importIbkrActivityForUser already dedupes by IBKR trade/
// transaction ID (and by natural key), so re-submitting already-imported rows is a no-op.
type ReconcileCostBasisResult = {
  success: boolean; tradesImported?: number; dividendsImported?: number; ledgerImported?: number; contributionsImported?: number; error?: string; note?: string
}

export async function reconcileCostBasis(): Promise<ReconcileCostBasisResult> {
  const session = await getSession()
  if (!session) throw new Error("Unauthenticated")
  const active = await activePortfolioContext(session)
  assertCanMutateOwner(session, active.owner.id)
  const result = await reconcileCostBasisImpl(active.owner.id, active.constitutionId)
  await recordSyncAttempt(active.owner.id, "reconcile", result.success ? "success" : "failure", result.error)
  return result
}

async function reconcileCostBasisImpl(ownerId: string, constitutionId: Parameters<typeof ibkrCredentialsFor>[0]): Promise<ReconcileCostBasisResult> {
  const { token, activityQuery } = ibkrCredentialsFor(constitutionId)
  if (!token || !activityQuery) {
    return { success: false, error: "The IBKR activity feed is not configured for this portfolio. Set the Flex token and a dedicated Activity Flex query (Trades + Cash Transactions + Dividends), then retry." }
  }

  // Reconcile shares the same per-book IBKR token/quota as every other Flex path (Closing
  // Refresh, auto-refresh) — see lib/ibkr-rate-limiter.ts. This was the one Flex path PR #80's
  // "seven code paths reach the Flex API, only one was gated" fix missed: left ungated,
  // repeated Reconcile clicks can exhaust the token before Closing Refresh gets a turn at all,
  // and the resulting IBKR-side lockout (error 1018) has no way to explain itself to the owner.
  const canSync = await canSyncWithIbkr(ownerId)
  if (!canSync) {
    const remaining = formatTimeRemaining(await getTimeUntilNextIbkrSync(ownerId))
    return { success: false, error: `IBKR sync rate limited: Please wait ${remaining} before syncing again` }
  }

  const result = await fetchFlexActivity(token, activityQuery)
  if (!result.success) return { success: false, error: result.error }

  const { trades: tradesImported, dividends: dividendsImported, ledger: ledgerImported, contributions: contributionsImported } =
    await importIbkrActivityForUser(ownerId, result.executions, result.dividends, result.ledger)

  // Reconciliation only ever RESOLVES a holding's "needs reconciliation" state by reconstructing
  // its cost basis from imported BUY trades (see openPositionValuation's reconstructedCostBasis,
  // sourced from the Trade table) — never from dividends or cash-ledger rows alone. Revalidate
  // on ANY successful import, not just when a trade landed: gating this behind `tickers.length`
  // left dividend/cash-only runs never refreshing the page they just changed data for.
  if (tradesImported > 0 || dividendsImported > 0 || ledgerImported > 0) {
    for (const p of ["/", "/contributions", "/next", "/portfolio", "/compliance", "/reports", "/forecast", "/risk", "/mission-control"]) {
      revalidatePath(p)
    }
  }

  // Nothing at all came back from the Activity feed. If a holding still shows "Reconcile now"
  // afterward, this is almost always why: IBKR's Activity Flex Query only reports activity
  // inside whatever date range it's configured with on IBKR's own Report Management page — a
  // holding bought before that range started will never produce a BUY trade this import can
  // find, no matter how many times it's re-run. Say so plainly rather than leaving a silent
  // "0 trades" the owner has to interpret themselves.
  const note = tradesImported === 0 && dividendsImported === 0 && ledgerImported === 0
    ? "No activity found in IBKR's Activity Flex report for this period. If a holding still shows \"Reconcile now\", its purchase likely predates the Activity Flex Query's configured date range — widen that range in IBKR's Report Management, or use \"Enter cost basis manually\" below instead."
    : undefined

  return { success: true, tradesImported, dividendsImported, ledgerImported, contributionsImported, note }
}

// Manual cost-basis reconciliation — the fallback when reconcileCostBasis (above) can't reach
// IBKR's Activity Flex feed at all (broker-side outage, misconfigured query, etc.). The owner
// reads the total cost basis for a holding directly off their own broker statement and enters
// it here. Recorded as costBasisSource "manual" (not "ibkr") so it's never mistaken for a
// broker-confirmed figure; the next successful reconcileCostBasis/IBKR sync still overwrites
// it with the authoritative one, same as upsertSnapshotToday's existing carry-forward rule.
type ManualCostBasisEntry = { holdingId: string; costBasisSgd: number }
type ManualReconcileResult = { success?: true; applied?: number; error?: string }

export async function reconcileCostBasisManually(entries: ManualCostBasisEntry[]): Promise<ManualReconcileResult> {
  const session = await getSession()
  if (!session) return { error: "Unauthenticated." }
  const active = await activePortfolioContext(session)
  try { assertCanMutateOwner(session, active.owner.id) } catch (error) {
    return { error: error instanceof Error ? error.message : "Read-only access." }
  }
  if (!Array.isArray(entries) || entries.length === 0) return { error: "Nothing to reconcile." }
  if (entries.length > 100) return { error: "Too many entries in one batch." }

  let applied = 0
  for (const e of entries) {
    if (!Number.isFinite(e.costBasisSgd) || e.costBasisSgd < 0) continue
    const holding = await db.holding.findFirst({
      where: { id: e.holdingId, userId: active.owner.id },
      include: { snapshots: { orderBy: { date: "desc" }, take: 1 } },
    })
    if (!holding) continue
    const latest = holding.snapshots[0]
    if (!latest || latest.units <= 0) continue // nothing open to attach a cost basis to

    const unrealizedPnl = latest.value - e.costBasisSgd
    // The owner types this straight off their own broker statement in SGD — there's no
    // known conversion rate behind the figure to record (they may have read it off the
    // statement's base-currency line, or converted it themselves at a rate we don't see).
    // Explicit null, not an omission: an omission here would carry forward whatever rate
    // happened to attach to the PRIOR cost basis and silently pair it with this new,
    // unrelated figure — worse than admitting the rate is unknown.
    await upsertSnapshotToday(holding.id, {
      units: latest.units,
      price: latest.price,
      value: latest.value,
      costBasis: e.costBasisSgd,
      unrealizedPnl,
      costBasisSource: "manual",
      costBasisAsOf: new Date(),
      costBasisFxRate: null,
    })
    await db.governanceLog.create({
      data: {
        userId: active.owner.id,
        event: "EXCEPTION_LOGGED",
        details: `Manual cost-basis reconciliation: ${holding.ticker} cost basis set to S$${Math.round(e.costBasisSgd).toLocaleString("en-SG")} from the owner's own broker statement (IBKR activity feed unreachable). Unrealised P&L now S$${Math.round(unrealizedPnl).toLocaleString("en-SG")}.`,
      },
    })
    applied++
  }

  if (applied > 0) {
    for (const p of ["/portfolio", "/", "/reports", "/forecast", "/compliance", "/risk", "/mission-control"]) revalidatePath(p)
  }
  return { success: true, applied }
}

type ExtractResult =
  | { success: true; data: ExtractedRowInput[] }
  | { success: false; error: string }

// Each upload is a paid API call. The counter is per server instance (lib/rate-limit.ts), so
// this slows a runaway account; the hard cap is the spend limit in the Claude Console.
const MAX_EXTRACTIONS = 20
const EXTRACTION_WINDOW_MS = 60 * 60 * 1000

// Holdings import: extract holdings data from an IBKR screenshot (Claude vision) or a
// PDF statement (Claude document reading) — same prompt, same downstream guards.
// The payload must be a single object, not positional string args: React's server-action
// decoder budgets string length against a 1M-slot array limit when strings sit directly in
// the (multi-element) argument array, so a base64 PDF as a bare argument throws
// "Maximum array nesting exceeded". Object properties are exempt from that counter.
export async function extractFromScreenshot(payload: {
  imageBase64: string
  mimeType: string
}): Promise<ExtractResult> {
  try {
    const session = await getSession()
    if (!session) return { success: false, error: "Not authenticated" }
    const active = await activePortfolioContext(session)
    try { assertCanMutateOwner(session, active.owner.id) } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : "Read-only access." }
    }

    const problem = uploadProblem(payload)
    if (problem) return { success: false, error: problem }
    const { imageBase64 } = payload
    const mimeType = payload.mimeType as UploadMimeType

    const apiKey = process.env.ANTHROPIC_API_KEY
    if (!apiKey) return { success: false, error: "ANTHROPIC_API_KEY is not configured on this server" }

    const limitKey = `extract:${session.userId}`
    const wait = limitedFor(limitKey, MAX_EXTRACTIONS)
    if (wait > 0) return { success: false, error: `Too many uploads. Try again in ${wait} minute${wait === 1 ? "" : "s"}, or use Manual entry.` }
    recordHit(limitKey, EXTRACTION_WINDOW_MS)

    const client = new Anthropic({ apiKey })

    const mediaBlock =
      mimeType === "application/pdf"
        ? ({ type: "document", source: { type: "base64", media_type: "application/pdf", data: imageBase64 } } as const)
        : ({
            type: "image",
            source: {
              type: "base64",
              media_type: mimeType,
              data: imageBase64,
            },
          } as const)

    const message = await client.messages.create({
      model: "claude-opus-4-8",
      max_tokens: 3000,
      messages: [
        {
          role: "user",
          content: [
            mediaBlock,
            {
              type: "text",
              text: `This is a brokerage (IBKR) portfolio screenshot or account-statement PDF. Extract the holdings data (for a PDF, use the open/current positions section — ignore trade history and closed positions).

For each holding visible, return a JSON array with objects containing:
- ticker: the stock/ETF ticker symbol (string)
- units: number of shares/units held (number)
- price: current price per unit in the fund's own TRADING currency (USD/EUR/GBp), never a converted figure (number)
- value: the position's total value AS SHOWN in the screenshot, when there genuinely IS a distinct market-value column and you can read every digit of it clearly and confidently — read it directly, do not compute it in that case. IMPORTANT: a brokerage app's positions TABLE usually shows every column (market value, cost basis, P&L) in the position's own TRADING currency, the SAME currency as "price" — it does NOT auto-convert to the account's base currency there, even though the account SUMMARY screen elsewhere does. Only treat "value" as base-currency-converted if you can see actual evidence of that on THIS screenshot (a currency column/header/toggle showing a different currency than price's, or per-unit figures that don't match "price" at all).
  - If there is NO separate value/market-value column visible at all (some views show only units and a live/last price, e.g. "Position" and "Last Price" columns with no "Value" column), or the value figure for THIS SPECIFIC row is cut off, overlapping another element, obscured by a highlight/badge, or otherwise not fully legible — even though nearby rows' value columns ARE legible — do not guess a number for it. In that situation only, compute value as units × price (same trading currency as price, so currency below still matches price's currency) rather than inventing or estimating a figure from an unclear or missing column. Getting one row's value wildly wrong is worse than consistently deriving it from the two numbers you can actually read clearly.
  - Never silently substitute a different visible number (a daily change, a percentage, cost basis, P&L) for value just because the true value column is unclear — either read it directly (fully legible) or compute units × price, nothing else. (number)
- costBasis: the position's total cost basis AS SHOWN in the statement's cost-basis column, in the SAME currency as "value" (a positions table shows both in the position's own trading currency). Read it only when the column is genuinely visible and every digit is fully legible — the same legibility rule as "value": if the column is missing, cut off, overlapping another element, obscured, or otherwise not fully legible for THIS row, omit the field entirely rather than guessing. Never substitute another visible number (unrealised P&L, daily change, market value) for cost basis. If the cost-basis column is visibly in a different currency than the value column, omit the field rather than report a figure whose currency you cannot express. (number, optional)
- currency: the 3-letter code of the currency "value" is actually denominated in (string). Base this on what you can SEE, not on an assumption:
  - If "value" is just units × price in the same currency as "price" (the ordinary case for a positions table with no visible conversion), set currency to THAT trading currency (e.g. "USD"), never "SGD" by default.
  - Only set currency to something other than price's trading currency when the screenshot shows explicit evidence of conversion (a labeled base-currency column, a currency toggle, or an account-summary total in a different, labeled currency).
  - If you truly cannot tell, say so by matching currency to price's trading currency rather than guessing "SGD" — guessing SGD when the true currency is something else silently corrupts every downstream number, not just this one.

Only include ETF/stock holdings, not cash. Return ONLY a valid JSON array, no explanation.
Example (a USD-denominated position, value not converted to any base currency): [{"ticker":"VWRA","units":428,"price":142.52,"value":61038.56,"currency":"USD","costBasis":58400.00}]`,
            },
          ],
        },
      ],
    })

    const text = message.content.map((block) => (block.type === "text" ? block.text : "")).join("")
    return { success: true, data: parseExtractedHoldings(text, { truncated: message.stop_reason === "max_tokens" }) }
  } catch (err) {
    // The dialog gets a plain sentence; the full API error (status, request id) goes to the
    // runtime log — it was previously returned to the client only, so failures left no trace.
    console.error("[extractFromScreenshot] extraction failed", err)
    return { success: false, error: describeExtractionError(err) }
  }
}
