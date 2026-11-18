/**
 * look-through-refresh — justETF primary source + attempt recording.
 *
 * Regression tests for the November 2026 incident: the daily cron ran the
 * Yahoo-only refresh every day and failed silently on every ticker, so the
 * Compliance page showed "never been refreshed" for VWRA, VFEA and SMH
 * indefinitely. The fix makes justETF the primary source (plain GET, no
 * auth), keeps Yahoo as a fallback, and records every attempt so a failure
 * is distinguishable from "never attempted".
 *
 * Fixtures use the real values from the justETF profile pages as fetched
 * 18 Nov 2026 (VWRA as of 30/09/2026, EQAC as of 28/09/2026, VFEA as of
 * 30/09/2026). The parser itself was additionally validated against the
 * live pages for all five governed ISINs before this test was written.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const { mockFindUnique, mockEtfCreate, mockEtfUpdate, mockAttemptUpsert } = vi.hoisted(() => ({
  mockFindUnique: vi.fn(async () => null),
  mockEtfCreate: vi.fn(),
  mockEtfUpdate: vi.fn(),
  mockAttemptUpsert: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    // The refresh reads before writing (findUnique → update | create).
    etfLookThrough: { findUnique: mockFindUnique, create: mockEtfCreate, update: mockEtfUpdate },
    lookThroughRefreshAttempt: { upsert: mockAttemptUpsert },
  },
}))

import { parseJustEtfPage, refreshEtfLookThrough } from "@/lib/look-through-refresh"

function holdingsRows(rows: Array<[string, number]>): string {
  return rows
    .map(
      ([name, pct]) =>
        `<tr><td><a title="${name}">${name}</a></td><td data-testid="tl_etf-holdings_top-holdings_value_percentage">${pct}%</td></tr>`
    )
    .join("")
}

function namePctRows(testid: string, rows: Array<[string, number]>): string {
  const [nameId, pctId] = testid === "countries"
    ? ["tl_etf-holdings_countries_value_name", "tl_etf-holdings_countries_value_percentage"]
    : ["tl_etf-holdings_sectors_value_name", "tl_etf-holdings_sectors_value_percentage"]
  return rows
    .map(
      ([name, pct]) =>
        `<tr><td data-testid="${nameId}">${name}</td><td data-testid="${pctId}">${pct}%</td></tr>`
    )
    .join("")
}

function justEtfFixture(opts: {
  asOf: string
  holdings: Array<[string, number]>
  countries: Array<[string, number]>
  sectors: Array<[string, number]>
}): string {
  return `<div data-testid="etf-holdings_top-holdings_container">As of ${opts.asOf}` +
    `<table data-testid="etf-holdings_top-holdings_table">${holdingsRows(opts.holdings)}</table>` +
    `<table data-testid="etf-holdings_countries_table">${namePctRows("countries", opts.countries)}</table>` +
    `<table data-testid="etf-holdings_sectors_table">${namePctRows("sectors", opts.sectors)}</table></div>`
}

const VWRA_FIXTURE = justEtfFixture({
  asOf: "30/09/2026",
  holdings: [
    ["NVIDIA Corp.", 5.01],
    ["Apple", 4.52],
    ["Microsoft Corp", 3.58],
    ["Amazon.com, Inc.", 2.27],
    ["Alphabet, Inc. A", 1.91],
    ["Taiwan Semiconductor Manufacturing Co., Ltd.", 1.78],
    ["Broadcom Inc.", 1.54],
    ["Meta Platforms", 1.5],
    ["Alphabet, Inc. C", 1.49],
    ["Micron Technology", 1.13],
  ],
  countries: [
    ["United States", 60.33],
    ["Japan", 6.04],
    ["Taiwan", 3.53],
    ["United Kingdom", 3.16],
    ["Other", 26.94],
  ],
  sectors: [
    ["Technology", 38.27],
    ["Finance", 17.87],
    ["Industrials", 8.98],
    ["Healthcare", 8.04],
    ["Other", 26.84],
  ],
})

const EQAC_FIXTURE = justEtfFixture({
  asOf: "28/09/2026",
  holdings: [
    ["NVIDIA Corp.", 8.18],
    ["Apple", 7.51],
    ["Microsoft Corp", 5.78],
    ["Micron Technology", 5.12],
    ["AMD", 4.3],
    ["Amazon.com, Inc.", 4.06],
    ["Meta Platforms", 3.39],
    ["Alphabet, Inc. A", 3.05],
    ["Tesla", 2.95],
    ["Alphabet, Inc. C", 2.84],
  ],
  countries: [
    ["United States", 94.73],
    ["United Kingdom", 1.65],
    ["Netherlands", 1.36],
    ["Other", 2.26],
  ],
  sectors: [
    ["Technology", 68.28],
    ["Consumer Non-Cyclicals", 10.63],
    ["Healthcare", 3.74],
    ["Telecommunication", 3.72],
    ["Other", 13.63],
  ],
})

const VFEA_FIXTURE = justEtfFixture({
  asOf: "30/09/2026",
  holdings: [
    ["Taiwan Semiconductor Manufacturing Co., Ltd.", 17.65],
    ["Tencent Holdings Ltd.", 3.2],
    ["Alibaba Group Holding Ltd.", 2.4],
    ["MediaTek, Inc.", 2.12],
    ["Delta Electronics, Inc.", 1.07],
    ["China Construction Bank Corp.", 1.03],
    ["Hon Hai Precision Industry Co., Ltd.", 0.9],
    ["HDFC Bank Ltd.", 0.79],
    ["Reliance Industries Ltd.", 0.78],
    ["Industrial & Commercial Bank of China Ltd.", 0.73],
  ],
  countries: [
    ["Taiwan", 34.97],
    ["China", 24.09],
    ["India", 14.9],
    ["Brazil", 4.42],
    ["Other", 21.62],
  ],
  sectors: [
    ["Technology", 37.42],
    ["Finance", 22.27],
    ["Non-Energy Materials", 8.34],
    ["Consumer Non-Cyclicals", 6.99],
    ["Other", 24.98],
  ],
})

const YAHOO_VWRA_JSON = {
  quoteSummary: {
    result: [
      {
        topHoldings: {
          holdings: [
            { symbol: "NVDA", holdingPercent: { raw: 0.05 } },
            { symbol: "AAPL", holdingPercent: { raw: 0.045 } },
            { symbol: "GOOGL", holdingPercent: { raw: 0.019 } },
            { symbol: "GOOG", holdingPercent: { raw: 0.015 } },
          ],
          sectorWeightings: [{ technology: 0.38, communication_services: 0.02 }],
          countryWeightings: [{ UnitedStates: 0.6, Japan: 0.06, Taiwan: 0.04 }],
        },
      },
    ],
  },
}

function etfUpsertFor(ticker: string) {
  // findUnique returns null in these tests, so the refresh takes the create
  // path; the update path is checked the same way if that ever changes.
  const created = mockEtfCreate.mock.calls.find((c) => c[0]?.data?.ticker === ticker)
  if (created) return created[0]
  const updated = mockEtfUpdate.mock.calls.find((c) => c[0]?.where?.ticker === ticker)
  return updated?.[0]
}

function attemptUpsertFor(ticker: string) {
  const call = mockAttemptUpsert.mock.calls.find((c) => c[0]?.where?.ticker === ticker)
  return call?.[0]
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("parseJustEtfPage", () => {
  it("parses the VWRA profile: holdings, countries, sectors and as-of date", () => {
    const parsed = parseJustEtfPage(VWRA_FIXTURE)
    expect(parsed).not.toBeNull()
    expect(parsed!.asOf).toBe("2026-09-30")
    expect(parsed!.holdings).toHaveLength(10)
    expect(parsed!.holdings[0]).toEqual({ name: "NVIDIA Corp.", pct: 5.01 })
    expect(parsed!.holdings[4]).toEqual({ name: "Alphabet, Inc. A", pct: 1.91 })
    expect(parsed!.countries[0]).toEqual({ name: "United States", pct: 60.33 })
    expect(parsed!.countries).toHaveLength(5)
    expect(parsed!.sectors[0]).toEqual({ name: "Technology", pct: 38.27 })
  })

  it("returns null when a section is missing — a partial parse never masquerades as data", () => {
    const noSectors = VWRA_FIXTURE.replace(
      /<table data-testid="etf-holdings_sectors_table">[\s\S]*?<\/table>/,
      ""
    )
    expect(parseJustEtfPage(noSectors)).toBeNull()
    expect(parseJustEtfPage("")).toBeNull()
    expect(parseJustEtfPage("<html><body>consent wall</body></html>")).toBeNull()
  })
})

describe("refreshEtfLookThrough (justETF primary)", () => {
  it("writes VWRA from justETF with the same derivation maths as the Yahoo path", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("justetf.com")) {
          const isin = new URL(url).searchParams.get("isin")
          const html =
            isin === "IE00BFZXGZ54" ? EQAC_FIXTURE : isin === "IE00BK5BR733" ? VFEA_FIXTURE : VWRA_FIXTURE
          return { ok: true, status: 200, text: async () => html }
        }
        return { ok: false, status: 404, text: async () => "" }
      })
    )

    const { updated, errors } = await refreshEtfLookThrough()
    expect(errors).toEqual([])
    expect(updated).toContain("VWRA")

    const vwra = etfUpsertFor("VWRA")
    expect(vwra).toBeDefined()
    const company = JSON.parse(vwra.data.companyWeights)
    expect(company.Nvidia).toBe(5.01)
    expect(company.Apple).toBe(4.52)
    // Alphabet A + C sum, exactly as GOOGL + GOOG do on the Yahoo path.
    expect(company.Alphabet).toBe(3.4)
    expect(company.TSMC).toBe(1.78)
    expect(company.Visa).toBe(0)
    const geo = JSON.parse(vwra.data.geoWeights)
    expect(geo).toEqual({ us: 60, intlDev: 36, emerging: 4, crypto: 0 })
    const sector = JSON.parse(vwra.data.sectorWeights)
    expect(sector).toEqual({ semiconductor: 17, digital: 38, us: 60, ai: 18 })
    expect(vwra.data.source).toBe(
      "justetf|https://www.justetf.com/en/etf-profile.html?isin=IE00B3RBWM25|asof:2026-09-30"
    )

    const attempt = attemptUpsertFor("VWRA")
    expect(attempt).toBeDefined()
    expect(attempt.update.lastOutcome).toBe("success")
    expect(attempt.update.source).toBe("justetf")
    expect(attempt.update.dataAsOf).toBe("2026-09-30")
    expect(attempt.update.lastSuccessAt).not.toBeNull()
  })

  it("uses justETF's real country split for EQAC, not the 97/3 standing estimate", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("justetf.com")) {
          const isin = new URL(url).searchParams.get("isin")
          return {
            ok: true,
            status: 200,
            text: async () => (isin === "IE00BFZXGZ54" ? EQAC_FIXTURE : VWRA_FIXTURE),
          }
        }
        return { ok: false, status: 404, text: async () => "" }
      })
    )

    const { errors } = await refreshEtfLookThrough()
    expect(errors).toEqual([])
    const eqac = etfUpsertFor("EQAC")
    const geo = JSON.parse(eqac.data.geoWeights)
    // US 94.73, not the 97/3 estimate the Yahoo path fell back to.
    expect(geo).toEqual({ us: 95, intlDev: 5, emerging: 0, crypto: 0 })
  })

  it("counts VFEA's Other remainder as emerging — every FTSE Emerging constituent is emerging", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("justetf.com")) {
          const isin = new URL(url).searchParams.get("isin")
          return {
            ok: true,
            status: 200,
            text: async () => (isin === "IE00BK5BR733" ? VFEA_FIXTURE : VWRA_FIXTURE),
          }
        }
        return { ok: false, status: 404, text: async () => "" }
      })
    )

    const { errors } = await refreshEtfLookThrough()
    expect(errors).toEqual([])
    const vfea = etfUpsertFor("VFEA")
    expect(JSON.parse(vfea.data.companyWeights).TSMC).toBe(17.65)
    expect(JSON.parse(vfea.data.geoWeights)).toEqual({ us: 0, intlDev: 0, emerging: 100, crypto: 0 })
  })

  it("falls back to Yahoo when justETF fails, and records the Yahoo source", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("justetf.com")) {
          return { ok: false, status: 404, text: async () => "not found" }
        }
        if (url.includes("quoteSummary")) {
          return { ok: true, status: 200, json: async () => YAHOO_VWRA_JSON }
        }
        // Crumb dance: no cookies, no crumb — Yahoo proceeds without auth.
        return { ok: true, status: 200, headers: { get: () => null }, text: async () => "" }
      })
    )

    const { updated, errors } = await refreshEtfLookThrough()
    expect(errors).toEqual([])
    expect(updated).toContain("VWRA")

    const vwra = etfUpsertFor("VWRA")
    expect(vwra.data.source.startsWith("yahoo_finance|")).toBe(true)
    expect(JSON.parse(vwra.data.companyWeights).Nvidia).toBe(5)
    expect(JSON.parse(vwra.data.companyWeights).Alphabet).toBe(3.4)

    const attempt = attemptUpsertFor("VWRA")
    expect(attempt.update.lastOutcome).toBe("success")
    expect(attempt.update.source).toBe("yahoo_finance")
  })

  it("records a failure distinctly from never-attempted when both sources fail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("justetf.com")) {
          return { ok: false, status: 404, text: async () => "not found" }
        }
        if (url.includes("quoteSummary")) {
          return { ok: false, status: 401, json: async () => ({}) }
        }
        return { ok: true, status: 200, headers: { get: () => null }, text: async () => "" }
      })
    )

    const { updated, errors } = await refreshEtfLookThrough()
    expect(updated).not.toContain("VWRA")
    expect(errors.join(" ")).toContain("VWRA")

    // No EtfLookThrough row was written for the failed ticker …
    expect(etfUpsertFor("VWRA")).toBeUndefined()
    // … but the attempt WAS recorded, as a failure, with the cause.
    const attempt = attemptUpsertFor("VWRA")
    expect(attempt).toBeDefined()
    expect(attempt.update.lastOutcome).toBe("failure")
    expect(attempt.update.lastError).toContain("justETF")
    expect(attempt.update.lastSuccessAt).toBeUndefined()
  })
})
