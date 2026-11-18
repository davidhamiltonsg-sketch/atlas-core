// ─────────────────────────────────────────────────────────────────────────────
// Look-through live refresh — fetches real fund compositions and upserts them
// into the EtfLookThrough table, which computeLookThrough / computeSbrLookThrough
// prefer over the static fact-sheet baselines in lib/look-through.ts.
//
// Called from app/api/cron/daily — automatic daily refresh, so §4 concentration
// estimates track the funds' real rebalances instead of hand-typed tables. There
// is no manual "refresh" trigger: the cron keeps every book's composition data
// current without any user action.
//
// Only GOVERNED funds are refreshed (Atlas v1.2: VWRA/SMH/VFEA/MMLP/IBIT, plus
// EQAC/DBMFE which SBR still governs; SBR adds
// A35). Retired tickers (IMID, IWQU, IB01…) are deliberately absent: their DB
// rows go stale and the freshness logic correctly ignores funds nobody holds.
//
// ── Why justETF is primary (Nov 2026) ────────────────────────────────────────
// The previous Yahoo-only refresh never wrote a single row: the daily cron ran
// and failed silently on every Yahoo ticker, so the Compliance page showed
// "never been refreshed" for VWRA, VFEA and SMH indefinitely. Measured from a
// server environment 18 Nov 2026:
//   - GET /v1/test/getcrumb with no cookie → 401 "Invalid Cookie"
//   - GET /v10/finance/quoteSummary/<ticker>?modules=topHoldings with no crumb
//     → 401 "Invalid Crumb" (both query1 and query2)
//   - finance.yahoo.com itself → connection reset / unreachable, so the
//     cookie dance in getYFCrumb cannot complete either.
// Yahoo quoteSummary now requires a valid crumb AND its cookie, and neither is
// obtainable from a datacentre IP. The Yahoo path is kept below as a fallback
// only (unchanged code) — if Yahoo ever answers again it still works, but
// nothing depends on it any more.
//
// Primary source is justETF's server-rendered ETF profile pages
// (https://www.justetf.com/en/etf-profile.html?isin=<ISIN>): a plain GET with a
// browser User-Agent, no auth, no cookies, no JS. Each page carries the top-10
// holdings with weights, the country split and the sector split, plus an
// "As of <date>" stamp — everything the Yahoo topHoldings module used to
// provide. Verified 18 Nov 2026 for all five ISINs below (HTTP 200, sections
// present). justETF data is monthly (as of the last month-end); that is fine
// here — the freshness clock runs on when WE refreshed (EtfLookThrough
// updatedAt), and monthly provider data beats the July 2026 fact-sheet
// baselines it replaces.
//
// ── Failure visibility ────────────────────────────────────────────────────────
// Every attempt — success or failure, per ticker — is recorded in
// LookThroughRefreshAttempt (see lib/db-schema-guard.ts for the Turso safety
// net). A failed attempt is therefore distinguishable from "never attempted":
// the Compliance banner says which, and the daily digest alerts on failures.
// A failure is also console.error'd so it shows up in Vercel logs; previously
// the only trace was the cron route's JSON response, which nobody reads.
// ─────────────────────────────────────────────────────────────────────────────
import { db } from "@/lib/db"

const YF_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]

// ── Yahoo Finance crumb auth ──────────────────────────────────────────────────
// v10/quoteSummary requires a crumb token. The cookie dance (load finance.yahoo.com
// then call /v1/test/getcrumb) is unreliable on Vercel Singapore because Yahoo
// redirects server-side requests to a GDPR consent page.
//
// Strategy (three-step fallback):
//  1. Try crumb endpoint directly — works on many server environments without cookies
//  2. Try cookie dance via finance.yahoo.com (may fail on consent-page redirect)
//  3. Proceed without crumb — Yahoo falls back gracefully for some queries

let _cachedCrumb  = ""
let _cachedCookie = ""
let _crumbCachedAt = 0
const CRUMB_TTL = 55 * 60 * 1000 // 55 minutes

function isValidCrumb(s: string): boolean {
  return Boolean(s) && s !== "null" && s.length > 2 && !s.startsWith("<") && !s.includes("<!DOCTYPE")
}

async function getYFCrumb(): Promise<{ crumb: string; cookie: string } | null> {
  if (_cachedCrumb && Date.now() - _crumbCachedAt < CRUMB_TTL) {
    return { crumb: _cachedCrumb, cookie: _cachedCookie }
  }

  const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"

  // ── Attempt 1: direct crumb fetch (no cookie) ──────────────────────────────
  for (const host of YF_HOSTS) {
    try {
      const res = await fetch(`https://${host}/v1/test/getcrumb`, {
        headers: { "User-Agent": UA, "Accept": "*/*" },
        cache: "no-store",
      })
      if (!res.ok) continue
      const crumb = (await res.text()).trim()
      if (isValidCrumb(crumb)) {
        _cachedCrumb  = crumb
        _cachedCookie = ""
        _crumbCachedAt = Date.now()
        return { crumb, cookie: "" }
      }
    } catch { continue }
  }

  // ── Attempt 2: cookie dance via finance.yahoo.com ─────────────────────────
  // Yahoo may redirect to consent page on server IPs — we follow redirects and
  // collect whatever cookies come back.
  try {
    const pageRes = await fetch("https://finance.yahoo.com/", {
      headers: {
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
      redirect: "follow",
      cache: "no-store",
    })

    // getSetCookie() available in Node 18+; fallback to raw header string
    const rawCookies: string[] =
      typeof (pageRes.headers as unknown as Record<string, unknown>).getSetCookie === "function"
        ? ((pageRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie())
        : (pageRes.headers.get("set-cookie") ?? "").split(/,(?=[^;]+=[^;]+)/)

    const cookieStr = rawCookies
      .filter(Boolean)
      .map(c => c.split(";")[0].trim())
      .filter(Boolean)
      .join("; ")

    if (cookieStr) {
      for (const host of YF_HOSTS) {
        try {
          const crumbRes = await fetch(`https://${host}/v1/test/getcrumb`, {
            headers: { "User-Agent": UA, "Accept": "*/*", "Cookie": cookieStr },
            cache: "no-store",
          })
          if (!crumbRes.ok) continue
          const crumb = (await crumbRes.text()).trim()
          if (isValidCrumb(crumb)) {
            _cachedCrumb  = crumb
            _cachedCookie = cookieStr
            _crumbCachedAt = Date.now()
            return { crumb, cookie: cookieStr }
          }
        } catch { continue }
      }
    }
  } catch {}

  console.warn("[yahoo-finance] Could not obtain crumb — proceeding without it")
  return null
}

// Map Yahoo Finance ticker symbols → our tracked company names
const SYMBOL_TO_COMPANY: Record<string, string> = {
  NVDA:     "Nvidia",
  MSFT:     "Microsoft",
  AAPL:     "Apple",
  AMZN:     "Amazon",
  META:     "Meta",
  GOOGL:    "Alphabet",
  GOOG:     "Alphabet",
  AVGO:     "Broadcom",
  TSM:      "TSMC",
  "2330.TW":"TSMC",   // Taiwan Stock Exchange listing
  V:        "Visa",
}

// GICS sector keys Yahoo Finance uses → maps to our "digital economy" bucket
const DIGITAL_GICS = new Set(["technology", "communication_services"])

// Countries we classify as Emerging Markets
const EMERGING_COUNTRIES = new Set([
  "china", "india", "brazil", "taiwan", "southkorea", "mexico",
  "indonesia", "thailand", "malaysia", "philippines", "vietnam",
  "saudiarabia", "southafrica", "turkey", "argentina", "colombia",
])

type CompanyWeights = Record<string, number>
type SectorWeights  = { semiconductor: number; digital: number; us: number; ai: number }
type GeoWeights     = { us: number; intlDev: number; emerging: number; crypto: number }

type EtfData = {
  companyWeights: CompanyWeights
  sectorWeights:  SectorWeights
  geoWeights:     GeoWeights
}

// ── Yahoo Finance fetch ──────────────────────────────────────────────────────

async function fetchYFHoldings(ticker: string): Promise<Record<string, unknown> | null> {
  const modules = "topHoldings"
  const auth = await getYFCrumb()

  for (const host of YF_HOSTS) {
    try {
      // Append crumb when available; Yahoo falls back gracefully without it but
      // a missing crumb is the primary cause of "Unauthorized" / empty responses.
      const qs = auth
        ? `modules=${modules}&crumb=${encodeURIComponent(auth.crumb)}`
        : `modules=${modules}`

      const headers: Record<string, string> = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "application/json",
      }
      if (auth?.cookie) headers["Cookie"] = auth.cookie

      const res = await fetch(
        `https://${host}/v10/finance/quoteSummary/${ticker}?${qs}`,
        { headers, cache: "no-store" }
      )
      if (!res.ok) continue
      const json = await res.json()
      const result = json?.quoteSummary?.result?.[0]
      if (result) return result as Record<string, unknown>
    } catch {
      continue
    }
  }
  return null
}

// ── Derivation logic ─────────────────────────────────────────────────────────

function deriveCompanyWeights(
  holdings: Array<{ symbol: string; holdingPercent: { raw: number } }>
): CompanyWeights {
  const weights: CompanyWeights = {
    Nvidia: 0, Microsoft: 0, Apple: 0, Amazon: 0,
    Meta: 0, Alphabet: 0, Broadcom: 0, TSMC: 0, Visa: 0,
  }
  const alphabetSymbolsSeen = new Set<string>()

  for (const h of holdings) {
    const company = SYMBOL_TO_COMPANY[h.symbol]
    if (!company) continue
    const pct = (h.holdingPercent?.raw ?? 0) * 100

    if (company === "Alphabet") {
      // GOOGL and GOOG may both appear — sum them once each
      if (!alphabetSymbolsSeen.has(h.symbol)) {
        alphabetSymbolsSeen.add(h.symbol)
        weights.Alphabet = +(weights.Alphabet + pct).toFixed(2)
      }
    } else {
      weights[company] = +pct.toFixed(2)
    }
  }
  return weights
}

function deriveSectorWeights(
  ticker: string,
  sectorWeightings: Array<Record<string, number>>,
  companyWeights: CompanyWeights
): SectorWeights {
  // Flatten Yahoo's GICS sector map
  const gics: Record<string, number> = {}
  for (const sw of sectorWeightings) {
    for (const [k, v] of Object.entries(sw)) {
      gics[k] = (gics[k] ?? 0) + v * 100
    }
  }

  // Digital Economy = technology + communication_services GICS sectors
  let digital = 0
  for (const key of DIGITAL_GICS) digital += gics[key] ?? 0

  // Semiconductor: SMH is a pure semi ETF so use its technology weight as proxy.
  // For others, derive from tracked company weights (Nvidia + Broadcom + TSMC)
  // and scale up since these 3 represent only ~35–45% of the semiconductor universe.
  let semiconductor: number
  if (ticker === "SMH") {
    semiconductor = Math.round(gics["technology"] ?? 90)
  } else {
    const semiCompanies = (companyWeights.Nvidia ?? 0) +
      (companyWeights.Broadcom ?? 0) +
      (companyWeights.TSMC ?? 0)
    // Scale factor ~2.5× covers AMD, ASML, QCOM, Applied Materials etc.
    semiconductor = Math.min(Math.round(semiCompanies * 2.5), Math.round(digital * 0.45))
  }

  // AI Infrastructure ≈ large fraction of semiconductor + AI-adjacent tech
  const ai = Math.min(Math.round(semiconductor * 0.75 + (gics["technology"] ?? 0) * 0.15), 35)

  return {
    semiconductor: Math.round(semiconductor),
    digital:       Math.round(digital),
    us:            0, // filled in from geo data below
    ai:            Math.round(ai),
  }
}

function deriveGeoWeights(
  ticker: string,
  countryWeightings: Array<Record<string, number>>,
  otherAsEmerging = false
): GeoWeights {
  // Pure-US ETFs have no country weightings in Yahoo's response — the 97/3 split
  // is the standing estimate, used only when no country data came back at all.
  // (justETF does publish a country split for EQAC, so this must not override
  // real data: the length check below is the whole point.)
  if (ticker === "EQAC" && countryWeightings.length === 0) return { us: 97, intlDev: 3, emerging: 0, crypto: 0 }

  let us = 0
  let emerging = 0

  for (const cw of countryWeightings) {
    for (const [country, weight] of Object.entries(cw)) {
      const pct = weight * 100
      const key = country.toLowerCase().replace(/[\s_-]/g, "")
      if (key === "unitedstates") us += pct
      else if (key === "other" && otherAsEmerging) emerging += pct
      else if (EMERGING_COUNTRIES.has(key)) emerging += pct
    }
  }

  // If no country data came back (common for pure-US ETFs), use known values
  if (countryWeightings.length === 0 && ticker === "SMH") {
    us = 65; emerging = 8
  }

  const intlDev = Math.max(0, 100 - us - emerging)
  return {
    us:       Math.round(us),
    intlDev:  Math.round(intlDev),
    emerging: Math.round(emerging),
    crypto:   0,
  }
}

// ── justETF fetch (primary source) ───────────────────────────────────────────
// Server-rendered profile pages: top-10 holdings, country split, sector split,
// "As of DD/MM/YYYY". Parsed by data-testid hooks (stable across the pages
// checked 18 Nov 2026); anything unparseable is a failure, never a silent
// partial read — the caller falls back to Yahoo, then records the failure.

const JUSTETF_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
const JUSTETF_FETCH_TIMEOUT_MS = 15000

export interface JustEtfParsed {
  holdings: Array<{ name: string; pct: number }>
  countries: Array<{ name: string; pct: number }>
  sectors: Array<{ name: string; pct: number }>
  /** Source data date, ISO "YYYY-MM-DD", or null when the page carries none. */
  asOf: string | null
}

function justEtfTable(html: string, tableTestId: string): string | null {
  const start = html.indexOf(`data-testid="${tableTestId}"`)
  if (start < 0) return null
  const end = html.indexOf("</table>", start)
  if (end < 0) return null
  return html.slice(start, end)
}

/** Parse a justETF ETF profile page. Returns null when any section is missing
 *  or too thin to trust — a partial parse must never masquerade as data. */
export function parseJustEtfPage(html: string): JustEtfParsed | null {
  const holdingsTable = justEtfTable(html, "etf-holdings_top-holdings_table")
  const countriesTable = justEtfTable(html, "etf-holdings_countries_table")
  const sectorsTable = justEtfTable(html, "etf-holdings_sectors_table")
  if (!holdingsTable || !countriesTable || !sectorsTable) return null

  const holdings: JustEtfParsed["holdings"] = []
  const holdingRe = /title="([^"]+)"[\s\S]{0,600}?tl_etf-holdings_top-holdings_value_percentage">([\d.,]+)%/g
  for (const m of holdingsTable.matchAll(holdingRe)) {
    const pct = parseFloat(m[2].replace(",", "."))
    if (m[1].trim() && Number.isFinite(pct) && pct >= 0 && pct <= 100) {
      holdings.push({ name: m[1].trim(), pct })
    }
  }

  const namePct = (table: string, nameTestId: string, pctTestId: string) => {
    const rows: Array<{ name: string; pct: number }> = []
    const re = new RegExp(
      `${nameTestId}">([^<]+)</td>[\\s\\S]{0,400}?${pctTestId}">([\\d.,]+)%`, "g"
    )
    for (const m of table.matchAll(re)) {
      const pct = parseFloat(m[2].replace(",", "."))
      if (m[1].trim() && Number.isFinite(pct) && pct >= 0 && pct <= 100) {
        rows.push({ name: m[1].trim(), pct })
      }
    }
    return rows
  }
  const countries = namePct(countriesTable, "tl_etf-holdings_countries_value_name", "tl_etf-holdings_countries_value_percentage")
  const sectors = namePct(sectorsTable, "tl_etf-holdings_sectors_value_name", "tl_etf-holdings_sectors_value_percentage")

  // Holdings "As of" stamp lives in the holdings section; the date the
  // weights describe (monthly, last month-end), kept for provenance.
  const holdingsSectionStart = html.indexOf("etf-holdings_top-holdings_container")
  const asOfMatch = html
    .slice(holdingsSectionStart < 0 ? 0 : holdingsSectionStart)
    .match(/As of (\d{2})\/(\d{2})\/(\d{4})/)
  const asOf = asOfMatch ? `${asOfMatch[3]}-${asOfMatch[2]}-${asOfMatch[1]}` : null

  // All five governed funds publish 10 holdings, ≥2 countries and ≥1 sector.
  // Anything thinner means the page shape changed — fail, don't guess.
  if (holdings.length < 3 || countries.length < 2 || sectors.length < 1) return null
  return { holdings, countries, sectors, asOf }
}

// justETF holding names → the Yahoo symbols deriveCompanyWeights already maps.
// Normalised the same way on both sides: lowercase, single spaces, no trailing
// full stops. "Alphabet, Inc. A" and "Alphabet, Inc. C" are separate classes
// of the same company and sum, exactly as GOOGL + GOOG do on the Yahoo path.
const HOLDING_NAME_TO_SYMBOL: Record<string, string> = {
  "nvidia corp": "NVDA",
  "apple": "AAPL",
  "microsoft corp": "MSFT",
  "amazon.com, inc": "AMZN",
  "alphabet, inc. a": "GOOGL",
  "alphabet, inc. c": "GOOG",
  "taiwan semiconductor manufacturing co., ltd": "TSM",
  "broadcom inc": "AVGO",
  "meta platforms": "META",
  "visa inc": "V",
}

function normalizeHoldingName(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim().replace(/\.+$/, "")
}

// justETF sector names → the GICS keys deriveSectorWeights reads. Only the two
// "digital economy" sectors matter downstream; the rest are ignored there.
const JUSTETF_SECTOR_TO_GICS: Record<string, string> = {
  "technology": "technology",
  "telecommunication": "communication_services",
}

async function fetchJustEtfData(
  isin: string,
  ticker: string,
  otherAsEmerging: boolean
): Promise<{ data: EtfData; asOf: string | null; source: string }> {
  const url = `https://www.justetf.com/en/etf-profile.html?isin=${isin}`
  let html: string
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": JUSTETF_UA,
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(JUSTETF_FETCH_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`justETF HTTP ${res.status} for ${isin}`)
    html = await res.text()
  } catch (e) {
    throw new Error(`justETF fetch failed for ${isin}: ${e instanceof Error ? e.message : String(e)}`)
  }

  const parsed = parseJustEtfPage(html)
  if (!parsed) throw new Error(`justETF: could not parse holdings page for ${isin}`)

  // Shape justETF's tables into the Yahoo-shaped inputs the derivation
  // functions already consume, so the maths is identical on both paths.
  const yahooHoldings = parsed.holdings
    .map(h => ({ symbol: HOLDING_NAME_TO_SYMBOL[normalizeHoldingName(h.name)] ?? "", holdingPercent: { raw: h.pct / 100 } }))
    .filter(h => h.symbol !== "")
  const companyWeights = deriveCompanyWeights(yahooHoldings)

  const gicsRecord: Record<string, number> = {}
  for (const s of parsed.sectors) {
    const key = JUSTETF_SECTOR_TO_GICS[s.name.toLowerCase().trim()]
    if (key) gicsRecord[key] = (gicsRecord[key] ?? 0) + s.pct / 100
  }
  const sectorWeights = deriveSectorWeights(ticker, [gicsRecord], companyWeights)

  const countryRecord: Record<string, number> = {}
  for (const c of parsed.countries) {
    countryRecord[c.name] = (countryRecord[c.name] ?? 0) + c.pct / 100
  }
  const geoWeights = deriveGeoWeights(ticker, [countryRecord], otherAsEmerging)
  sectorWeights.us = geoWeights.us

  return {
    data: { companyWeights, sectorWeights, geoWeights },
    asOf: parsed.asOf,
    source: `justetf|${url}${parsed.asOf ? `|asof:${parsed.asOf}` : ""}`,
  }
}

// ── Yahoo fallback (unchanged logic, wrapped) ────────────────────────────────

async function fetchYahooData(
  yahooTicker: string,
  ticker: string,
  otherAsEmerging: boolean
): Promise<{ data: EtfData; source: string }> {
  const result = await fetchYFHoldings(yahooTicker)
  if (!result) throw new Error(`${ticker}: no data returned from Yahoo Finance`)

  const topHoldings = result.topHoldings as Record<string, unknown> | undefined
  if (!topHoldings) throw new Error(`${ticker}: topHoldings module missing`)

  type HoldingRow = { symbol: string; holdingPercent: { raw: number } }
  const holdings = (topHoldings.holdings as HoldingRow[]) ?? []
  const sectorWeightings = (topHoldings.sectorWeightings as Array<Record<string, number>>) ?? []
  const countryWeightings = (topHoldings.countryWeightings as Array<Record<string, number>>) ?? []

  const companyWeights = deriveCompanyWeights(holdings)
  const sectorWeights  = deriveSectorWeights(ticker, sectorWeightings, companyWeights)
  const geoWeights     = deriveGeoWeights(ticker, countryWeightings, otherAsEmerging)

  // Sync us% into sectorWeights.us (same value)
  sectorWeights.us = geoWeights.us

  return { data: { companyWeights, sectorWeights, geoWeights }, source: "" }
}

// ── Attempt recording ────────────────────────────────────────────────────────
// One row per ticker in LookThroughRefreshAttempt, upserted on EVERY attempt
// (success or failure). This is what makes "the refresh failed yesterday"
// distinguishable from "it never ran": a missing row means never attempted,
// a row with lastOutcome "failure" means it ran and failed, with the error
// and the time. Never throws — bookkeeping must not break the refresh itself,
// and a missing table (migration not yet applied by hand) degrades to
// "unrecorded", never to a failed cron.
async function recordAttempt(
  ticker: string,
  source: string,
  outcome: "success" | "failure",
  error: string | null,
  dataAsOf: string | null
): Promise<void> {
  try {
    const now = new Date()
    await db.lookThroughRefreshAttempt.upsert({
      where: { ticker },
      update: {
        source,
        lastAttemptAt: now,
        lastOutcome: outcome,
        lastError: error,
        ...(outcome === "success" ? { lastSuccessAt: now } : {}),
        ...(dataAsOf ? { dataAsOf } : {}),
      },
      create: {
        id: crypto.randomUUID(),
        ticker,
        source,
        lastAttemptAt: now,
        lastOutcome: outcome,
        lastError: error,
        lastSuccessAt: outcome === "success" ? now : null,
        dataAsOf,
      },
    })
  } catch {
    // Deliberate swallow: see header comment.
  }
}

// ── Sources: governed funds only ─────────────────────────────────────────────
// Presets carry funds whose mandate is fixed (Bitcoin, managed futures, the SGD
// bond anchor) — a live holdings feed adds nothing but a failure mode there.
const SOURCES = [
  { ticker: "VWRA", yahoo: "VWRA.L", isin: "IE00B3RBWM25", source: "https://www.vanguard.co.uk/professional/product/etf/equity/9679/ftse-all-world-ucits-etf-usd-accumulating", preset: null, emergingOnly: false },
  { ticker: "EQAC", yahoo: "EQAC.L", isin: "IE00BFZXGZ54", source: "https://www.invesco.com/uk/en/financial-products/etfs/invesco-eqqq-nasdaq-100-ucits-etf-acc.html", preset: null, emergingOnly: false },
  // SMH.L is the VanEck Semiconductor UCITS ETF (IE00BMC38736, MarketVector US
  // Listed Semiconductor 10% Capped Screened Index) — the 10%-capped UCITS
  // weights, NOT the US-listed SMH's (NVDA ~10% here, ~19% there). VanEck's own
  // pages are behind a cookie check no server fetch passes, so justETF is the
  // source of record for this row; the VanEck URL below stays as provenance.
  { ticker: "SMH", yahoo: "SMH.L", isin: "IE00BMC38736", source: "https://www.vaneck.com/uk/en/semiconductor-etf", preset: null, emergingOnly: false },
  // VFEA/MMLP refresh from their LSE Yahoo lines like the other UCITS funds.
  //
  // VFEA, not VFEM: v1.2 §5.1 mandates IE00BK5BR733, a DIFFERENT Vanguard emerging-markets
  // fund from v11's IE00B3VVMM84. Refreshing VFEM fetched composition for a fund the book no
  // longer names — and, because the held line is the §5.6 stand-in VWO, one nobody holds
  // either. VWO reaches these coefficients through lookThroughTicker's sleeve resolution.
  // ISIN IE00BK5BR733. Vanguard product id 9678 (VWRA is 9679) — the product page below
  // is verified, replacing the generic listing URL that 404s. justETF lists only
  // the top countries, so VFEA's "Other" remainder is emerging by construction:
  // every FTSE Emerging Index constituent is an emerging market.
  { ticker: "VFEA", yahoo: "VFEA.L", isin: "IE00BK5BR733", source: "https://www.vanguard.co.uk/professional/product/etf/equity/9678/ftse-emerging-markets-ucits-etf-usd-accumulating", preset: null, emergingOnly: true },
  { ticker: "MMLP", yahoo: "MMLP.L", isin: "IE00BKPTXQ89", source: "https://hanetf.com/fund/mmlp-midstream-energy-etf/", preset: null, emergingOnly: false },
  // Visa is gone: v1.2 removed it from the target set and the account holds none. A source row
  // for an instrument no book governs is quota spent on data nothing reads.
  { ticker: "BTC", yahoo: null, isin: null, source: "https://bitcoin.org/bitcoin.pdf", preset: "crypto", emergingOnly: false },
  { ticker: "DBMFE", yahoo: null, isin: null, source: "https://imgp.com/product/imgp-dbi-managed-futures-fund-r-eur-hedged/", preset: "managed_futures", emergingOnly: false },
  // SBR-only SGD bond anchor, held but closed to new contributions (see SBR_SPEC). iBoxx
  // ABF Singapore Bond Index: SGD government and quasi-government bonds — Singapore is a
  // developed market, so intlDev 100.
  { ticker: "A35", yahoo: null, isin: null, source: "https://www.nikkoam.com.sg/etf/abf-singapore-bond", preset: "sgd_bonds", emergingOnly: false },
] as const

/** Tickers whose composition comes from a live feed (justETF primary, Yahoo
 *  fallback) — the rows the freshness banner and digest alert watch. */
export const GOVERNED_REFRESH_TICKERS: string[] = SOURCES.filter(r => r.preset === null).map(r => r.ticker)

export interface LookThroughRefreshResult {
  updated: string[]
  errors: string[]
}

/** Fetch live compositions for every governed fund and upsert EtfLookThrough rows.
 *  No auth here — callers gate access (server action checks the session; the cron
 *  route checks CRON_SECRET). */
export async function refreshEtfLookThrough(): Promise<LookThroughRefreshResult> {
  const updated: string[] = []
  const errors:  string[] = []

  for (const row of SOURCES) {
    const { ticker, yahoo, isin, source, preset } = row
    try {
      let data: EtfData
      let storedSource: string
      let dataAsOf: string | null = null
      // Best-effort label for the attempt row if the upsert below throws.
      let attemptSource: string = preset ? "preset" : "justetf"

      if (preset === "crypto") {
        data = {
          companyWeights: {},
          sectorWeights: { semiconductor: 0, digital: 0, us: 0, ai: 0 },
          geoWeights: { us: 0, intlDev: 0, emerging: 0, crypto: 100 },
        }
        storedSource = `preset|${source}`
      } else if (preset === "managed_futures") {
        // Managed futures are deliberately kept outside equity company/sector buckets.
        // The source record proves freshness; the look-through engine exposes the sleeve
        // explicitly rather than pretending its dynamic futures book is an equity country.
        data = {
          companyWeights: {},
          sectorWeights: { semiconductor: 0, digital: 0, us: 0, ai: 0 },
          geoWeights: { us: 0, intlDev: 0, emerging: 0, crypto: 0 },
        }
        storedSource = `preset|${source}`
      } else if (preset === "sgd_bonds") {
        data = {
          companyWeights: {},
          sectorWeights: { semiconductor: 0, digital: 0, us: 0, ai: 0 },
          geoWeights: { us: 0, intlDev: 100, emerging: 0, crypto: 0 },
        }
        storedSource = `preset|${source}`
      // The "single_stock_financials" preset is gone with Visa's row above: v1.2 removed it
      // from the target set and neither book holds it. TypeScript flagged the branch as
      // unreachable the moment the source row went — the preset union is inferred from
      // SOURCES itself, so a dead classifier cannot outlive the instrument it classified.
      } else {
        // Live feed: justETF first, Yahoo fallback. Both failing is an error,
        // recorded distinctly from "never attempted" (see recordAttempt).
        const stepErrors: string[] = []
        let fetched: { data: EtfData; source: string; asOf?: string | null } | null = null
        if (isin) {
          try {
            const je = await fetchJustEtfData(isin, ticker, row.emergingOnly)
            fetched = { data: je.data, source: je.source, asOf: je.asOf }
          } catch (e) {
            stepErrors.push(e instanceof Error ? e.message : String(e))
          }
        }
        if (!fetched) {
          try {
            const yf = await fetchYahooData(yahoo!, ticker, row.emergingOnly)
            fetched = { data: yf.data, source: `yahoo_finance|${source}` }
          } catch (e) {
            stepErrors.push(e instanceof Error ? e.message : String(e))
          }
        }
        if (!fetched) {
          const detail = stepErrors.join("; ") || "no data returned"
          errors.push(`${ticker}: ${detail}`)
          console.error(`[look-through-refresh] ${ticker}: refresh failed — ${detail}`)
          await recordAttempt(ticker, "justetf", "failure", detail, null)
          continue
        }
        data = fetched.data
        storedSource = fetched.source
        dataAsOf = fetched.asOf ?? null
        attemptSource = fetched.source.startsWith("justetf") ? "justetf" : "yahoo_finance"
      }

      // Upsert into DB
      const existing = await db.etfLookThrough.findUnique({ where: { ticker } })
      if (existing) {
        await db.etfLookThrough.update({
          where: { ticker },
          data: {
            companyWeights: JSON.stringify(data.companyWeights),
            sectorWeights:  JSON.stringify(data.sectorWeights),
            geoWeights:     JSON.stringify(data.geoWeights),
            source:         storedSource,
          },
        })
      } else {
        await db.etfLookThrough.create({
          data: {
            id:             crypto.randomUUID(),
            ticker,
            companyWeights: JSON.stringify(data.companyWeights),
            sectorWeights:  JSON.stringify(data.sectorWeights),
            geoWeights:     JSON.stringify(data.geoWeights),
            source:         storedSource,
          },
        })
      }

      await recordAttempt(ticker, attemptSource, "success", null, dataAsOf)
      updated.push(ticker)
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      errors.push(`${ticker}: ${detail}`)
      console.error(`[look-through-refresh] ${ticker}: refresh failed — ${detail}`)
      await recordAttempt(ticker, "justetf", "failure", detail, null)
    }
  }

  return { updated, errors }
}
