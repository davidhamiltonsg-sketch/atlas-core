// ─────────────────────────────────────────────────────────────────────────────
// Atlas Core — Look-Through Concentration (§4)
//
// Computes EFFECTIVE exposure to individual companies and sectors after looking
// through every ETF to its underlying holdings, so the §4 caps are enforceable —
// not just documented. Caps here match the Governance Document (§4).
//
// Effective exposure for X = Σ over holdings of  (holding's % of NAV) × (ETF's % in X)
// ─────────────────────────────────────────────────────────────────────────────

// Fund-level company/sector/geo weights are the canonical single source shared
// with SBR (lib/sbr-look-through.ts) — see lib/fund-weights.ts. A ticker missing
// from these tables lands in unclassifiedPct with an explicit warning; that is the
// correct behaviour for non-governed strays, not a silent zero.
import { FUND_COMPANY_WEIGHTS as ETF_COMPANY_WEIGHTS, FUND_SECTOR_WEIGHTS as ETF_SECTOR_WEIGHTS, FUND_GEO_WEIGHTS as ETF_GEO_WEIGHTS, FUND_WEIGHTS_AS_OF } from "@/lib/fund-weights"
import { economicSleeveTicker } from "@/lib/instrument-identity"
import { sleeveMandateTicker } from "@/lib/atlas-sleeves"
export { ETF_COMPANY_WEIGHTS, ETF_SECTOR_WEIGHTS, ETF_GEO_WEIGHTS }

// As-of date for the shared fund weight tables. These are fact-sheet approximations
// that drift as funds rebalance; they feed the §4 look-through caps (the "highest
// law"), so a staleness signal matters. Update lib/fund-weights.ts's FUND_WEIGHTS_AS_OF
// whenever the weights are refreshed. Consumed by lookThroughWeightsAge() below.
export const ETF_WEIGHTS_AS_OF = FUND_WEIGHTS_AS_OF

/** Age (days) of the ETF weight tables relative to `now`, and whether they are stale
 *  (older than `staleAfterDays`, default one quarter). Lets the UI flag §4 exposure as
 *  "based on weights last refreshed N days ago" instead of implying live precision. */
export const LOOKTHROUGH_FRESH_DAYS = 35
export const LOOKTHROUGH_STALE_DAYS = 75
export function lookThroughWeightsAge(now: Date, staleAfterDays = LOOKTHROUGH_STALE_DAYS): { ageDays: number; stale: boolean } {
  const ageDays = Math.max(0, Math.floor((now.getTime() - new Date(ETF_WEIGHTS_AS_OF).getTime()) / 86400000))
  return { ageDays, stale: ageDays > staleAfterDays }
}

// Caps as written in the Governance Document (§4). Whole-number percent of NAV.
export const LOOKTHROUGH_COMPANY_CAPS: Record<string, { soft: number; hard: number }> = {
  Nvidia:{soft:7,hard:9},Microsoft:{soft:7,hard:9},Apple:{soft:7,hard:9},Amazon:{soft:7,hard:9},
  Meta:{soft:7,hard:9},Alphabet:{soft:7,hard:9},Broadcom:{soft:7,hard:9},TSMC:{soft:7,hard:9},
  // v11: Visa's entire 5% target counts directly toward single-company concentration — the
  // largest such contribution by construction, watched under the same 7/9 caps (Art. X.1).
  Visa:{soft:7,hard:9},
}

// Cross-portfolio look-through review/hard limits. These classify estimated exposure;
// they do not authorise an automatic sale (see hardSignalsActionable below).
// Exactly the four measures Article IV governs (company caps live above). The former
// "ai" row was retired with v11 — it had no constitutional basis and duplicated the
// technology thresholds; the underlying sector datum is still collected below.
export const LOOKTHROUGH_SECTOR_CAPS: Record<string, { label: string; soft: number; hard: number }> = {
  semiconductor: { label: "Semiconductor", soft: 25, hard: 30 },
  digital: { label: "Technology", soft: 45, hard: 50 },
  us: { label: "US Market", soft: 70, hard: 75 },
}

export type CapStatus = "ok" | "watch" | "breach"

export interface ExposureLine {
  key: string
  label: string
  pct: number
  soft: number
  hard: number
  status: CapStatus
  contributors: Array<{
    ticker: string             // the ticker actually held — what the broker reports
    resolvesAs?: string        // set only for a §5.6 stand-in: the fund whose composition this row borrows
    portfolioWeightPct: number
    underlyingWeightPct: number
    contributionPct: number
  }>
}

export interface LookThroughResult {
  companies: ExposureLine[]
  sectors: ExposureLine[]
  geographies: ExposureLine[]
  assets: ExposureLine[]
  unclassifiedPct: number
  managedFuturesPct: number
  cryptoPct: number
  ageDays: number
  freshness: "fresh" | "review" | "stale"
  stale: boolean
  estimated: boolean
  hardSignalsActionable: boolean
  warnings: string[]
  /** Held, currently-required tickers with no freshness row in the DB at all — as opposed to
   *  one with an old but real date. Empty in the common case; when non-empty, `ageDays` was
   *  computed against the Unix epoch for these and should not be shown to a person as a
   *  literal day count (see the "never refreshed" UI branch instead). */
  neverRefreshedTickers: string[]
}

export interface FundLookThroughWeights {
  companyWeights?: Record<string, number>
  sectorWeights?: { semiconductor?: number; digital?: number; us?: number; ai?: number }
  geoWeights?: { us?: number; intlDev?: number; emerging?: number; crypto?: number }
}

function statusFor(pct: number, soft: number, hard: number): CapStatus {
  if (pct >= hard) return "breach"
  if (pct >= soft) return "watch"
  return "ok"
}

/** Compute effective company + sector exposure for the live portfolio. */
/**
 * The ticker whose composition describes a holding, for look-through only.
 *
 * The weight tables are keyed on MANDATED instruments, so a §5.6 stand-in — a different fund
 * held in place of the mandate — matched nothing and fell into unclassifiedPct. On the live
 * book that was VWO: 12.26% of NAV contributing nothing to the company and sector caps, so
 * TSMC read 1.68% when the emerging-markets sleeve alone carries it to 2.84%. The engine was
 * measuring seven-eighths of the portfolio and reporting it as the whole.
 *
 * Resolving through the sleeve is what §5.6 already says is true: a stand-in IS that sleeve's
 * exposure until the migration completes. It generalises the `SMH.L → SMH` special case this
 * replaces, and covers VWO → VFEA, SMH.US → SMHLN → SMH, and GBTC → IBIT at once.
 *
 * AN APPROXIMATION, AND DELIBERATELY SO. VWO (FTSE EM All Cap) and VFEA (FTSE EM) are similar
 * but not identical funds, so this substitutes the mandate's composition for the stand-in's.
 * That is far closer than counting a funded position as zero, and it fails in the safe
 * direction: the §4 caps see more exposure, never less. A ticker that resolves to nothing the
 * tables know still lands in unclassifiedPct with its warning, which is the right answer for a
 * genuine stray.
 */
export function lookThroughTicker(raw: string): string {
  const t = raw.trim().toUpperCase()
  if (t === "SMH.L") return "SMH"                       // an LSE quote suffix, not an instrument
  if (ETF_SECTOR_WEIGHTS[t]) return t                   // already a fund the tables describe
  const sleeve = economicSleeveTicker(t, "atlas-core")
  if (ETF_SECTOR_WEIGHTS[sleeve]) return sleeve         // e.g. VWO → VFEA
  const mandate = sleeveMandateTicker(sleeve)           // e.g. SMH.US → SMHLN → SMH
  return ETF_SECTOR_WEIGHTS[mandate] ? mandate : t
}

export function computeLookThrough(
  positions: Array<{ ticker: string; actualPct: number }>,
  now = new Date(),
  sourceUpdatedAt?: Record<string, Date | string | null | undefined>,
  refreshedWeights?: Record<string, FundLookThroughWeights>,
): LookThroughResult {
  const companyTotals: Record<string, number> = {}
  const sectorTotals: Record<string, number> = { semiconductor: 0, digital: 0, us: 0, ai: 0 }
  const companyContributors:Record<string,ExposureLine["contributors"]>={},sectorContributors:Record<string,ExposureLine["contributors"]>={}
  const geoTotals:Record<string,number>={us:0,intlDev:0,emerging:0,crypto:0},geoContributors:Record<string,ExposureLine["contributors"]>={}

  let unclassifiedPct = 0, managedFuturesPct = 0, cryptoPct = 0
  const requiredDates: Date[] = []
  // Tickers that fell into the new Date(0) branch below — held, requiring a freshness date,
  // but absent from the DB freshness map entirely (never reconciled by the Look-Through
  // Engine, e.g. right after a §5.6 vehicle migration onto an instrument the engine has no
  // row for yet). Surfaced separately from ageDays so the UI can say "never refreshed for
  // SMH" instead of a nonsense multi-thousand-day count computed against the Unix epoch.
  const neverRefreshedTickers: string[] = []
  for (const p of positions) {
    const heldTicker = p.ticker.trim().toUpperCase()
    const ticker = lookThroughTicker(p.ticker)
    // Only set when a §5.6 stand-in's composition is borrowed from a different fund — a plain
    // instrument row (the common case) is held and reported as itself, and stays undefined.
    const resolvesAs = heldTicker !== ticker ? ticker : undefined
    const w = p.actualPct / 100
    if (ticker === "DBMFE") managedFuturesPct += p.actualPct
    else if (ticker === "BTC" || ticker === "IBIT") cryptoPct += p.actualPct
    else if (!ETF_SECTOR_WEIGHTS[ticker]) unclassifiedPct += p.actualPct
    const supplied = sourceUpdatedAt?.[ticker]
    // V (single stock) is exempt from source-freshness like BTC/DBMFE: its classification
    // is itself, permanently — there is no fund composition to go stale (v11 Art. X.1).
    if (p.actualPct > 0 && ticker !== "BTC" && ticker !== "IBIT" && ticker !== "DBMFE" && ticker !== "V") {
      // When a DB freshness map is supplied, a missing required fund is not silently
      // replaced with today's/static estimate: it makes the set stale until refreshed.
      if (!supplied && sourceUpdatedAt) neverRefreshedTickers.push(ticker)
      const d = supplied ? new Date(supplied) : sourceUpdatedAt ? new Date(0) : new Date(ETF_WEIGHTS_AS_OF)
      if (Number.isFinite(d.getTime())) requiredDates.push(d)
    }
    const cw = refreshedWeights?.[ticker]?.companyWeights ?? ETF_COMPANY_WEIGHTS[ticker] ?? {}
    for (const [co, pct] of Object.entries(cw)) {
      companyTotals[co] = (companyTotals[co] ?? 0) + w * pct
      // w>0 as well as pct>0: a fund currently held at zero (a governed placeholder mandate,
      // or a row a prior sync has since closed) contributes nothing to the total, so listing
      // it as a "contributor" is noise in a table whose only job is letting a reader verify a
      // sum by eye — and it was worse than noise for a stand-in, since heldTicker==ticker for
      // these zero rows, so a real stand-in's row (below) rendered as an apparent duplicate.
      if(pct>0&&w>0)(companyContributors[co]??=[]).push({ticker:heldTicker,resolvesAs,portfolioWeightPct:p.actualPct,underlyingWeightPct:pct,contributionPct:w*pct})
    }
    const sw = refreshedWeights?.[ticker]?.sectorWeights ?? ETF_SECTOR_WEIGHTS[ticker]
    if (sw) {
      sectorTotals.semiconductor += w * (sw.semiconductor ?? 0)
      sectorTotals.digital       += w * (sw.digital ?? 0)
      sectorTotals.us            += w * (sw.us ?? 0)
      sectorTotals.ai            += w * (sw.ai ?? 0)
      for(const key of ["semiconductor","digital","us","ai"] as const){const inside=sw[key]??0;if(inside>0&&w>0)(sectorContributors[key]??=[]).push({ticker:heldTicker,resolvesAs,portfolioWeightPct:p.actualPct,underlyingWeightPct:inside,contributionPct:w*inside})}
    }
    const gw=refreshedWeights?.[ticker]?.geoWeights??ETF_GEO_WEIGHTS[ticker]
    if(gw)for(const key of ["us","intlDev","emerging","crypto"] as const){const inside=gw[key]??0;geoTotals[key]+=w*inside;if(inside>0&&w>0)(geoContributors[key]??=[]).push({ticker:heldTicker,resolvesAs,portfolioWeightPct:p.actualPct,underlyingWeightPct:inside,contributionPct:w*inside})}
  }

  const companies: ExposureLine[] = Object.keys(LOOKTHROUGH_COMPANY_CAPS).map((co) => {
    const cap = LOOKTHROUGH_COMPANY_CAPS[co]
    const pct = companyTotals[co] ?? 0
    return { key: co, label: co, pct, soft: cap.soft, hard: cap.hard, status: statusFor(pct, cap.soft, cap.hard), contributors:companyContributors[co]??[] }
  }).sort((a, b) => b.pct - a.pct)

  const sectors: ExposureLine[] = Object.keys(LOOKTHROUGH_SECTOR_CAPS).map((k) => {
    const cap = LOOKTHROUGH_SECTOR_CAPS[k]
    const pct = sectorTotals[k] ?? 0
    return { key: k, label: cap.label, pct, soft: cap.soft, hard: cap.hard, status: statusFor(pct, cap.soft, cap.hard), contributors:sectorContributors[k]??[] }
  }).sort((a, b) => b.pct - a.pct)
  const geoLabels:Record<string,string>={us:"United States",intlDev:"International developed",emerging:"Emerging markets",crypto:"Global / Bitcoin"}
  const geographies=Object.keys(geoLabels).map(key=>({key,label:geoLabels[key],pct:geoTotals[key]??0,soft:key==="us"?70:100,hard:key==="us"?75:100,status:statusFor(geoTotals[key]??0,key==="us"?70:100,key==="us"?75:100),contributors:geoContributors[key]??[]})).sort((a,b)=>b.pct-a.pct)
  const assetDefs=[{key:"equity",label:"Equity",tickers:new Set(["VWRA","FWRA","EQAC","EQQQ","SMH","SMHLN","SMGB","SMH.US","VFEA","VFEM","VWO","MMLP"])},{key:"managed",label:"Managed futures",tickers:new Set(["DBMFE","DBMF","DBMG"])},{key:"crypto",label:"Bitcoin",tickers:new Set(["BTC","IBIT","GBTC"])},{key:"unclassified",label:"Unclassified",tickers:new Set<string>()}]
  // p.actualPct>0 excludes a fund held at zero from the contributor list — the SAME zero-weight
  // noise as the sector/company/geo tables above, in a code path those fixes didn't reach
  // because this classification never resolves through lookThroughTicker (it keys on the raw
  // ticker directly, so it needs no stand-in relabelling — only the same zero-row filter).
  // Confirmed live: closing SMH.US (its units zeroed once the §5.6 migration completed) left
  // it sitting in this table forever at "0.00%" until this filter was added.
  const assets=assetDefs.map(def=>{const rows=positions.filter(p=>p.actualPct>0&&(def.key==="unclassified"?!assetDefs.slice(0,3).some(x=>x.tickers.has(p.ticker.toUpperCase())):def.tickers.has(p.ticker.toUpperCase()))).map(p=>({ticker:p.ticker.toUpperCase(),portfolioWeightPct:p.actualPct,underlyingWeightPct:100,contributionPct:p.actualPct}));const pct=rows.reduce((s,r)=>s+r.contributionPct,0);return {key:def.key,label:def.label,pct,soft:100,hard:100,status:"ok" as CapStatus,contributors:rows}})

  const oldest = requiredDates.length ? new Date(Math.min(...requiredDates.map(d => d.getTime()))) : now
  const ageDays = Math.max(0, Math.floor((now.getTime() - oldest.getTime()) / 86_400_000))
  const freshness = ageDays > LOOKTHROUGH_STALE_DAYS ? "stale" : ageDays > LOOKTHROUGH_FRESH_DAYS ? "review" : "fresh"
  const warnings: string[] = []
  if (unclassifiedPct > 0) warnings.push(`${unclassifiedPct.toFixed(1)}% of NAV is unclassified; concentration totals are incomplete.`)
  if (managedFuturesPct > 0) warnings.push(`${managedFuturesPct.toFixed(1)}% is managed futures and is reported separately from equity sectors.`)
  if (neverRefreshedTickers.length > 0) warnings.push(`No fund-composition source on file yet for ${neverRefreshedTickers.join(", ")}; refresh the Look-Through Engine before a concentration-led allocation change.`)
  else if (freshness !== "fresh") warnings.push(`Oldest required source is ${ageDays} days old; refresh before a concentration-led allocation change.`)
  warnings.push("Look-through values are estimates. They may pause or redirect contributions, but never create an automatic sell signal.")
  // Actionability itself is always true here — the callers (worstLookThroughBreach,
  // worstLookThroughApproach) separately gate on `stale` and `unclassifiedPct > 0` before
  // treating a breach as real, so a hard cap on fresh, fully-classified data must be able to
  // reach the pause/redirect path this function's own warning text promises below.
  return { companies, sectors, geographies, assets, unclassifiedPct, managedFuturesPct, cryptoPct, ageDays, freshness, stale: freshness === "stale", estimated: true, hardSignalsActionable: true, warnings, neverRefreshedTickers: [...new Set(neverRefreshedTickers)] }
}

/** The single worst look-through breach (hard cap exceeded), if any — for the engine. */
export function worstLookThroughBreach(lt: LookThroughResult): ExposureLine | null {
  if (!lt.hardSignalsActionable || lt.stale || lt.unclassifiedPct > 0) return null
  const breaches = [...lt.companies, ...lt.sectors]
    .filter((l) => l.status === "breach")
    .sort((a, b) => (b.pct - b.hard) - (a.pct - a.hard))
  return breaches[0] ?? null
}

/** The single worst look-through APPROACH (over soft, under hard) — for the ladder's Step-4
 *  "review, don't sell" warning. Returns null when something is already in hard breach (that
 *  is a higher-priority Step-1 trim, not a soft warning). */
export function worstLookThroughApproach(lt: LookThroughResult): ExposureLine | null {
  const all = [...lt.companies, ...lt.sectors]
  if (all.some((l) => l.status === "breach") && lt.hardSignalsActionable) return null
  const watching = all
    .filter((l) => l.status === "watch" || l.status === "breach")
    .sort((a, b) => (b.pct - b.soft) - (a.pct - a.soft))
  return watching[0] ?? null
}

/** Which holding contributes most to a given company/sector — the one to trim. */
export function largestContributor(
  exposureKey: string,
  kind: "company" | "sector",
  positions: Array<{ ticker: string; actualPct: number }>
): string | null {
  let best: { ticker: string; contrib: number } | null = null
  for (const p of positions) {
    // Resolve through the same stand-in mapping the exposure totals themselves use. This used
    // to look up the raw held ticker directly, so a §5.6 stand-in's contribution was invisible
    // here even though computeLookThrough counts it in full — a hard breach whose largest
    // contributor was VWO (standing in for VFEA) could recommend trimming the wrong instrument,
    // or name none at all, at the exact moment an Article IV instruction has to be right.
    const t = lookThroughTicker(p.ticker)
    const contrib = kind === "company"
      ? (ETF_COMPANY_WEIGHTS[t]?.[exposureKey] ?? 0) * (p.actualPct / 100)
      : ((ETF_SECTOR_WEIGHTS[t] as Record<string, number> | undefined)?.[exposureKey] ?? 0) * (p.actualPct / 100)
    // The RAW held ticker is still what gets returned — you can't sell VFEA if what you hold
    // is VWO; the resolution above is for finding the largest contributor, not for naming it.
    if (contrib > 0 && (!best || contrib > best.contrib)) best = { ticker: p.ticker, contrib }
  }
  return best?.ticker ?? null
}
