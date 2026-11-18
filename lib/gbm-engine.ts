import { RATIFIED_ATLAS } from "@/lib/ratified/atlas-v1-3"
// Shared GBM Monte Carlo engine for the Atlas Core and Silicon Brick Road probability
// engines. Previously this math (Cholesky decomposition, seeded RNG, correlated draws, the
// simulation loop, and the canvas fan-chart renderer) was duplicated near-verbatim across
// components/forecast/probability-engine.tsx and sbr-probability-engine.tsx — ~500 lines each,
// free to silently diverge the same way the SBR combined-tech-ceiling and "Bitcoin 7/8%"
// figures drifted earlier. This module is the single source for that math; each portfolio's
// component supplies only its own asset weights (sourced from portfolio-spec.ts) and UI.

export interface AssetConfig {
  ticker: string
  weight: number
  mu: [number, number, number] // [conservative, base, aggressive] expected annual return
}

export interface MCResult {
  fan: number[][]
  ddP: number[]
  ddThr: number[]
  msP: number[][]
  /** Distribution of each path's own realised CAGR ((finalValue/startValue)^(1/years) - 1),
   *  not a closed-form point estimate — see sharpeRatio/sortinoRatio below for why. */
  cagrStats: { mean: number; stdev: number; downsideStdev: number }
  /** 95th-percentile and expected-shortfall (mean of the worst 5%) max drawdown across all
   *  simulated paths — a continuous complement to ddP's fixed 20/30/40/50% thresholds. */
  drawdownRisk: { var95: number; cvar95: number }
}

export interface Milestone {
  value: number
  label: string
  color: string
}

// ── Market data: measured where it exists, assumed where it does not ─────────
//
// Volatility and pairwise correlation are external planning inputs, not constitution-governed
// thresholds (those live in lib/portfolio-spec.ts).
//
// The ATLAS rows are now MEASURED and RATIFIED. v1.2 §9 ships a 5x5 correlation matrix and
// annualised volatilities computed from IBKR real daily price history — 372 overlapping
// trading days ending 28 August 2026 — so the forecast reads them from the document instead
// of from the hand-tuned estimates that used to sit here. Those estimates were never wrong on
// purpose; they simply had no source anyone could check, and one of them (DBMF) was missing
// entirely, so it silently fell back to the 0.08 default and modelled a diversifier as almost
// uncorrelated with everything.
//
// The SBR rows remain hand-set planning assumptions, and are labelled as such. SBR's own
// constitution ships no measured matrix, and inventing one from Atlas's would import a
// different book's history into a different portfolio.
//
// Never mix LSE and NYSE closes when refreshing any of these — the asynchronous-close
// artifact suppresses every cross-exchange correlation toward zero.
const RATIFIED_VOL: Record<string, number> = Object.fromEntries(
  RATIFIED_ATLAS.correlation.assets.map((t, i) => [t, RATIFIED_ATLAS.correlation.annualisedVol[i]]),
)

export const ASSET_VOLATILITY: Record<string, number> = {
  // Measured (v1.2 §9).
  ...RATIFIED_VOL,
  // Planning assumptions — SBR's book, and the Atlas lines §5.6 currently holds as stand-ins.
  // A stand-in is modelled on the sleeve it stands in for: the exposure is what the forecast
  // is projecting, and using a different figure would model a book nobody holds.
  EQAC: 0.23, DBMFE: 0.135, A35: 0.08,
  // A single financial-sector stock — higher than a diversified equity fund, lower than crypto.
  IBKR: 0.35,
  SMH: RATIFIED_VOL.SMHLN, "SMH.US": RATIFIED_VOL.SMHLN, SMGB: RATIFIED_VOL.SMHLN,
  VWO: RATIFIED_VOL.VFEA, VFEM: RATIFIED_VOL.VFEA,
  BTC: RATIFIED_VOL.IBIT, GBTC: RATIFIED_VOL.IBIT,
  FWRA: RATIFIED_VOL.VWRA,
}

/** The ratified 5x5, expanded to the sleeve-name-and-stand-in keys the engine is handed. */
function ratifiedCorrelation(): Record<string, Record<string, number>> {
  const { assets, matrix } = RATIFIED_ATLAS.correlation
  // Every held or historical line that belongs to a mandated sleeve, so a stand-in
  // correlates exactly as its sleeve does rather than falling through to the 0.08 default.
  const alias: Record<string, string> = {
    SMH: "SMHLN", "SMH.US": "SMHLN", SMGB: "SMHLN",
    VWO: "VFEA", VFEM: "VFEA",
    BTC: "IBIT", GBTC: "IBIT",
    FWRA: "VWRA",
  }
  const keys = [...assets, ...Object.keys(alias)]
  const rowOf = (t: string) => assets.indexOf(alias[t] ?? t)
  const out: Record<string, Record<string, number>> = {}
  for (const a of keys) {
    out[a] = {}
    for (const b of keys) {
      // Two lines of the SAME sleeve are the same exposure, so they correlate at 1 — not at
      // whatever the sleeve's self-correlation row happens to say about a different asset.
      out[a][b] = (alias[a] ?? a) === (alias[b] ?? b) ? 1 : matrix[rowOf(a)][rowOf(b)]
    }
  }
  return out
}

const SBR_CORRELATION: Record<string, Record<string, number>> = {
  EQAC:  { EQAC: 1.00, DBMFE: 0.00, A35: 0.15, IBKR: 0.55 },
  DBMFE: { EQAC: 0.00, DBMFE: 1.00, A35: 0.00, IBKR: 0.00 },
  A35:   { EQAC: 0.15, DBMFE: 0.00, A35: 1.00, IBKR: 0.05 },
  // A US brokerage stock: meaningful equity-market beta (hence the EQAC correlation above),
  // near-zero to managed futures and SGD government bonds.
  IBKR:  { EQAC: 0.55, DBMFE: 0.00, A35: 0.05, IBKR: 1.00 },
}

/** Cross-book pairs the ratified matrix does not cover, kept from the previous estimates. */
const CROSS_BOOK: Record<string, Record<string, number>> = {
  VWRA:  { EQAC: 0.88, DBMFE: 0.00, A35: 0.30, IBKR: 0.60 },
  SMHLN: { EQAC: 0.82, DBMFE: 0.00, A35: 0.10, IBKR: 0.45 },
  VFEA:  { EQAC: 0.65, DBMFE: 0.00, A35: 0.15, IBKR: 0.40 },
  MMLP:  { EQAC: 0.25, DBMFE: 0.00, A35: 0.05, IBKR: 0.20 },
  IBIT:  { EQAC: 0.35, DBMFE: 0.00, A35: 0.05, IBKR: 0.15 },
}

export const ASSET_CORRELATION: Record<string, Record<string, number>> = (() => {
  const ratified = ratifiedCorrelation()
  const out: Record<string, Record<string, number>> = {}
  for (const [a, row] of Object.entries(ratified)) out[a] = { ...row }
  for (const [a, row] of Object.entries(SBR_CORRELATION)) out[a] = { ...(out[a] ?? {}), ...row }
  // Symmetrise the cross-book estimates so the matrix stays valid for a Cholesky
  // decomposition — an asymmetric correlation matrix is not a correlation matrix.
  for (const [atlas, row] of Object.entries(CROSS_BOOK)) {
    for (const [sbr, v] of Object.entries(row)) {
      out[atlas] = { ...(out[atlas] ?? {}), [sbr]: v }
      out[sbr] = { ...(out[sbr] ?? {}), [atlas]: v }
      // And to every alias of that Atlas sleeve, or a stand-in would fall back to 0.08.
      for (const [alias, sleeve] of Object.entries({ SMH: "SMHLN", "SMH.US": "SMHLN", SMGB: "SMHLN", VWO: "VFEA", VFEM: "VFEA", BTC: "IBIT", GBTC: "IBIT", FWRA: "VWRA" })) {
        if (sleeve !== atlas) continue
        out[alias] = { ...(out[alias] ?? {}), [sbr]: v }
        out[sbr] = { ...(out[sbr] ?? {}), [alias]: v }
      }
    }
  }
  return out
})()

/**
 * Classic Jacobi eigenvalue algorithm for a small symmetric matrix (at most a dozen assets
 * here, so a handful of sweeps is more than enough to converge to machine precision).
 */
function jacobiEigen(A: number[][]): { values: number[]; vectors: number[][] } {
  const n = A.length
  const a = A.map(row => [...row])
  const v: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)))
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] ** 2
    if (off < 1e-14) break
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q])
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
        const c = 1 / Math.sqrt(t * t + 1), s = t * c
        const app = a[p][p], aqq = a[q][q], apq = a[p][q]
        a[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq
        a[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq
        a[p][q] = 0; a[q][p] = 0
        for (let i = 0; i < n; i++) {
          if (i !== p && i !== q) {
            const aip = a[i][p], aiq = a[i][q]
            a[i][p] = c * aip - s * aiq; a[p][i] = a[i][p]
            a[i][q] = s * aip + c * aiq; a[q][i] = a[i][q]
          }
        }
        for (let i = 0; i < n; i++) {
          const vip = v[i][p], viq = v[i][q]
          v[i][p] = c * vip - s * viq
          v[i][q] = s * vip + c * viq
        }
      }
    }
  }
  return { values: a.map((row, i) => row[i]), vectors: v }
}

/**
 * Repairs a hand-assembled correlation matrix that may not be positive semi-definite into
 * the nearest one that is, so a single inconsistent pairwise estimate can never blow up the
 * Cholesky decomposition (see chol()) into astronomical values that overflow to NaN a few
 * steps later in runMC.
 *
 * This is a real, not theoretical, risk: ASSET_CORRELATION is assembled from independently
 * hand-set pairwise assumptions (its own comment calls them "planning assumptions, not
 * measured data"), and nothing enforced that VWRA-EQAC, VWRA-SMH and EQAC-SMH could not
 * imply a self-contradictory joint structure — which they did, for exactly the asset mix
 * every default SBR portfolio holds (VWRA/EQAC/SMH/BTC/DBMFE/A35/IBKR), silently NaN-ing the
 * entire SBR probability engine (fan chart, drawdown table, milestone table) regardless of
 * whether the simulation used target or actual current weights.
 *
 * Standard technique (a simplified Higham nearest-correlation-matrix step): eigendecompose,
 * clip any negative or near-zero eigenvalue to a small positive floor, reconstruct, then
 * rescale back to a unit diagonal — a correlation matrix's diagonal is always exactly 1, and
 * the eigenvalue clip alone does not preserve that. On an already-valid matrix this is a
 * no-op to machine precision; it only intervenes on the inconsistent case.
 */
function nearestValidCorrelation(C: number[][]): number[][] {
  const n = C.length
  const { values, vectors } = jacobiEigen(C)
  const floor = 1e-6
  const clipped = values.map(v => Math.max(v, floor))
  const out = Array.from({ length: n }, () => new Array(n).fill(0))
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0
      for (let k = 0; k < n; k++) s += vectors[i][k] * clipped[k] * vectors[j][k]
      out[i][j] = s
    }
  }
  const d = out.map((row, i) => Math.sqrt(Math.max(row[i], 1e-12)))
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out[i][j] /= d[i] * d[j]
  return out
}

function buildCorrelationMatrix(tickers: string[]): number[][] {
  const raw = tickers.map(a =>
    tickers.map(b => (a === b ? 1 : ASSET_CORRELATION[a]?.[b] ?? 0.08))
  )
  return nearestValidCorrelation(raw)
}

export interface RiskContribution {
  ticker: string
  weight: number
  /** This holding's share of total PORTFOLIO VARIANCE, in percent — not its weight. A small,
   *  volatile, equity-correlated position can contribute far more risk than its weight alone
   *  suggests (see the file-level comment on computeRiskBreakdown). Sums to ~100 across all
   *  holdings; a genuine hedge (negative covariance with the rest of the book) can be negative. */
  pctOfVariance: number
}

export interface RiskBreakdown {
  /** sqrt(wᵀ Σ w) — the portfolio's actual annualised volatility once correlation is priced in. */
  portfolioVol: number
  /** Σ wᵢσᵢ — what volatility would be if every holding moved independently (correlation 0
   *  wouldn't cancel out, correlation 1 would just add). Always ≥ portfolioVol. */
  naiveVol: number
  /** naiveVol / portfolioVol. 1.0 = no diversification benefit (everything perfectly
   *  correlated); higher is better. */
  diversificationRatio: number
  /** 1 / HHI of the risk-contribution shares — "how many genuinely independent bets is this
   *  book" rather than "how many holdings". A 7-fund portfolio that's really one leveraged bet
   *  on global equities reads close to 1, not 7. */
  effectiveBets: number
  contributions: RiskContribution[]
}

/**
 * Analytic (non-simulated) risk decomposition from the SAME covariance inputs runMC's GBM
 * paths use (ASSET_VOLATILITY + the repaired correlation matrix) — cheap enough to compute on
 * every render since it's pure linear algebra, no Monte Carlo required.
 *
 * The headline number ("weight") answers "how much of the book is this fund"; this answers
 * "how much of the RISK is this fund" — the two routinely disagree. A volatile, equity-
 * correlated sleeve (semiconductors, bitcoin) can carry 2-3x its own weight in variance
 * contribution, while a genuine diversifier (managed futures, short bonds) can carry a small
 * fraction of its weight — exactly the asymmetry a plain allocation pie chart hides.
 */
export function computeRiskBreakdown(assets: AssetConfig[]): RiskBreakdown {
  const tickers = assets.map(a => a.ticker)
  const w = assets.map(a => a.weight)
  const sigma = tickers.map(t => ASSET_VOLATILITY[t] ?? 0.20)
  const C = buildCorrelationMatrix(tickers)
  const n = tickers.length

  // Portfolio variance = wᵀ Σ w where Σ_ij = C_ij·σ_i·σ_j; marginal[i] = (Σ w)_i so that
  // w_i · marginal[i] is asset i's own contribution to that variance (Euler's theorem for a
  // quadratic form — contributions sum EXACTLY to the total, not just approximately).
  let variance = 0
  const marginal = new Array(n).fill(0)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const cov = C[i][j] * sigma[i] * sigma[j]
      variance += w[i] * w[j] * cov
      marginal[i] += w[j] * cov
    }
  }
  const portfolioVol = Math.sqrt(Math.max(variance, 0))
  const naiveVol = tickers.reduce((s, t, i) => s + w[i] * sigma[i], 0)
  const diversificationRatio = portfolioVol > 0 ? naiveVol / portfolioVol : 1

  const contributions: RiskContribution[] = tickers.map((t, i) => ({
    ticker: t,
    weight: w[i] * 100,
    pctOfVariance: variance > 0 ? (w[i] * marginal[i] / variance) * 100 : 0,
  }))
  // HHI of the (non-negative) contribution shares — a hedge's negative share would otherwise
  // inflate "independent bets" past the asset count without representing a real extra bet.
  const hhi = contributions.reduce((s, c) => s + Math.max(c.pctOfVariance, 0) ** 2, 0) / 10_000
  const effectiveBets = hhi > 0 ? 1 / hhi : tickers.length

  return { portfolioVol, naiveVol, diversificationRatio, effectiveBets, contributions }
}

/**
 * Per-asset weights for the Monte Carlo simulation, blended from the portfolio's ACTUAL
 * current holdings rather than the constitution's target weights — the same principle
 * `blendedGrowthRates`/`sbrBlendedGrowthRate` already apply to the deterministic projection
 * (lib/forecast.ts, lib/sbr-forecast.ts). Before this, the fan chart quietly assumed the
 * portfolio was always sitting exactly on target while the page's own headline numbers said
 * "blended from your actual current holdings" a few pixels above it — two different bases for
 * the same forecast, with no way for a reader to know they disagreed.
 *
 * `resolveTicker` folds an alternate-line or divergent holding onto its governed sleeve (the
 * same `economicSleeveTicker` resolution the scalar blend uses), so e.g. GBTC counts toward
 * IBIT's weight instead of vanishing as "unclassified." Weight is normalised over the matched
 * (resolvable) portion of `allocPct` only — an unrecognised ticker is excluded from both the
 * numerator and the denominator, exactly like `blendedGrowthRates`' own weight accumulator —
 * so the returned weights still sum to 1 and `runMC`'s `wi * startValue` seeding is never
 * quietly short of the real starting capital. Falls back to target weights when nothing in
 * `allocPct` resolves (an empty account, or every holding unclassified).
 */
export function assetConfigFromAllocation<F extends { ticker: string; target: number; expectedReturn?: { conservative: number; base: number; aggressive: number } }>(
  funds: F[],
  allocPct: Record<string, number>,
  resolveTicker: (ticker: string) => string,
): AssetConfig[] {
  const bySleeve = new Map<string, number>()
  let matchedWeight = 0
  const known = new Set(funds.map(f => f.ticker))
  for (const [ticker, pct] of Object.entries(allocPct)) {
    if (!(pct > 0)) continue
    const sleeve = resolveTicker(ticker)
    if (!known.has(sleeve)) continue
    bySleeve.set(sleeve, (bySleeve.get(sleeve) ?? 0) + pct)
    matchedWeight += pct
  }
  const priced = funds.filter((f): f is F & { expectedReturn: NonNullable<F["expectedReturn"]> } => f.expectedReturn !== undefined)
  const mu = (f: F & { expectedReturn: NonNullable<F["expectedReturn"]> }): [number, number, number] =>
    [f.expectedReturn.conservative, f.expectedReturn.base, f.expectedReturn.aggressive]
  if (matchedWeight <= 0) {
    return priced.map(f => ({ ticker: f.ticker, weight: f.target / 100, mu: mu(f) }))
  }
  return priced.map(f => ({ ticker: f.ticker, weight: (bySleeve.get(f.ticker) ?? 0) / matchedWeight, mu: mu(f) }))
}

// ── GBM math ──────────────────────────────────────────────────────────────────
function chol(C: number[][]): number[][] {
  const n = C.length
  const L: number[][] = Array.from({ length: n }, () => new Array(n).fill(0))
  for (let j = 0; j < n; j++) {
    let s = C[j][j]
    for (let k = 0; k < j; k++) s -= L[j][k] ** 2
    L[j][j] = Math.sqrt(Math.max(s, 1e-14))
    for (let i = j + 1; i < n; i++) {
      let t = C[i][j]
      for (let k = 0; k < j; k++) t -= L[i][k] * L[j][k]
      L[i][j] = t / L[j][j]
    }
  }
  return L
}

// Deterministic seeded RNG so the same inputs reproduce the same fan chart between renders
// (no flicker as the user drags a slider) — reset at the start of every runMC call.
let _sp = 0, _hs = false, _seed = 0x5a17c9e3
function random() { _seed = (_seed * 1664525 + 1013904223) >>> 0; return _seed / 4294967296 }
function rn(): number {
  if (_hs) { _hs = false; return _sp }
  let u = 0, v = 0, s = 0
  do { u = random() * 2 - 1; v = random() * 2 - 1; s = u * u + v * v } while (s >= 1 || s === 0)
  const m = Math.sqrt(-2 * Math.log(s) / s); _sp = v * m; _hs = true; return u * m
}
function corrZ(L: number[][], n: number): number[] {
  const u = Array.from({ length: n }, rn)
  return Array.from({ length: n }, (_, r) => L[r].slice(0, r + 1).reduce((s, v, c) => s + v * u[c], 0))
}

const DD_THRESHOLDS = [0.20, 0.30, 0.40, 0.50]

/**
 * Monte Carlo (GBM) projection.
 *
 * Currency: SGD throughout, same contract as projectPortfolio (lib/forecast.ts) —
 * startValue is the SGD reporting NAV and monthlyDca / annualBonus are SGD amounts.
 * The owner's plan settings are USD, so call sites convert them with planFlowsToSgd
 * before they reach this function; the in-page sliders are labelled SGD for the
 * same reason. Passing the raw USD plan understates every future contribution by
 * the USD/SGD rate.
 */
export function runMC(
  assets: AssetConfig[], nPaths: number, scenarioIdx: number, startValue: number,
  years: number, monthlyDca: number, annualBonus: number, contributionGrowth: number,
  milestoneValues: number[], milestoneYears: number[],
  // Minimum acceptable return for the downside-deviation half of cagrStats — defaults to 0%
  // (capital preservation) but callers should pass the Settings risk-free rate instead (the
  // textbook Sortino convention, and the same hurdle Sharpe already measures excess return
  // against). Matters more than it looks: over a 10-15yr DCA horizon at base/aggressive
  // growth assumptions, it is common for LITERALLY ZERO simulated paths to end with a
  // negative annualised CAGR, which makes a 0%-MAR downside deviation exactly zero and
  // Sortino silently undefined for the very scenarios people look at most. Anchoring to the
  // risk-free rate instead gives every path a real hurdle to underperform.
  minAcceptableReturn = 0,
): MCResult {
  _seed = 0x5a17c9e3; _hs = false
  const tickers = assets.map(a => a.ticker)
  const L = chol(buildCorrelationMatrix(tickers))
  const nA = assets.length
  const dt = 1 / 12, sdt = Math.sqrt(dt)
  const sigma = assets.map(a => ASSET_VOLATILITY[a.ticker] ?? 0.20)
  const dr = assets.map((a, i) => (a.mu[scenarioIdx] - 0.5 * sigma[i] * sigma[i]) * dt)
  const dif = sigma.map(s => s * sdt)
  const w = assets.map(a => a.weight)
  const PCTS = [5, 10, 25, 50, 75, 90]

  const yearVals: Float64Array[] = Array.from({ length: years + 1 }, () => new Float64Array(nPaths))
  const maxDD = new Float64Array(nPaths)
  const cagr = new Float64Array(nPaths)
  const hy = new Uint16Array(nPaths * milestoneValues.length).fill(999)

  for (let p = 0; p < nPaths; p++) {
    const pos = w.map(wi => wi * startValue)
    let pval = startValue, peak = startValue, mdd = 0
    yearVals[0][p] = startValue
    // Time-weighted return index — tracks pure investment performance, blind to monthly DCA
    // and the annual bonus. (finalValue/startValue)^(1/years)-1 would NOT do this: over a
    // 10-15yr horizon, ~$1,000/mo can add far more to the ending balance than a starting sum
    // of a similar order does through growth alone, so that ratio is dominated by the SAVINGS
    // rate, not investment performance — every path ends up looking almost uniformly
    // "high-return" regardless of how the underlying assets actually did, collapsing downside
    // deviation to ~0 and making Sortino meaningless. TWR compounds each month's
    // weight-blended price-return factor alone (contributions land in `pos` for the real
    // simulation, but never enter this index), the same isolation app/risk/page.tsx's
    // real-history return calc already applies for the same reason.
    let twr = 1

    for (let yr = 0; yr < years; yr++) {
      const annualDca = monthlyDca * Math.pow(1 + contributionGrowth, yr)
      // The annual lump is a FLAT January boost — constitution §III / ATLAS_SPEC
      // ("USD 20,000 January lump") and David's rulings of 17 Nov 2026: it lands at
      // the START of the year, before that year's monthly compounding, so it earns a
      // full year of growth, exactly like projectPortfolio's January lump. It is NOT
      // grown by contributionGrowth — only the monthly DCA grows 5%/yr ("20k each year
      // lump sum then 5% each year increase in DCA"). Growing it, as runMC previously
      // did, overstated the 2045 figure by ~$386k; landing it at year-end instead
      // understated it by ~$91k on the grown stream.
      const bonus = annualBonus
      if (bonus !== 0) {
        for (let i = 0; i < nA; i++) pos[i] += w[i] * bonus
        pval = pos.reduce((s, v) => s + v, 0)
        // A contribution can only lift the peak, never deepen a drawdown.
        if (pval > peak) peak = pval
      }
      for (let mo = 0; mo < 12; mo++) {
        const z = corrZ(L, nA)
        // Blend this month's per-asset return factors by each asset's CURRENT (pre-
        // contribution) share of the book — the portfolio-level analogue of a single price
        // return, computed before `pos`/`pval` below advance to next month.
        let monthlyFactor = 1
        if (pval > 0) {
          monthlyFactor = 0
          for (let i = 0; i < nA; i++) monthlyFactor += (pos[i] / pval) * Math.exp(dr[i] + dif[i] * z[i])
        }
        twr *= monthlyFactor
        for (let i = 0; i < nA; i++) {
          pos[i] = pos[i] * Math.exp(dr[i] + dif[i] * z[i]) + w[i] * annualDca
        }
        pval = pos.reduce((s, v) => s + v, 0)
        if (pval > peak) peak = pval
        const dd = (peak - pval) / peak; if (dd > mdd) mdd = dd
      }
      yearVals[yr + 1][p] = pval
      for (let mi = 0; mi < milestoneValues.length; mi++) {
        if (hy[p * milestoneValues.length + mi] === 999 && pval >= milestoneValues[mi]) hy[p * milestoneValues.length + mi] = yr + 1
      }
    }
    maxDD[p] = mdd
    // Per-path realised (time-weighted) CAGR — feeds sharpeRatio/sortinoRatio below.
    cagr[p] = years > 0 ? Math.pow(Math.max(twr, 0), 1 / years) - 1 : 0
  }

  const fan = Array.from({ length: years + 1 }, (_, yr) => {
    const v = Array.from(yearVals[yr]).sort((a, b) => a - b)
    return PCTS.map(pct => v[Math.min(nPaths - 1, Math.floor(pct / 100 * nPaths))])
  })

  const ddP = DD_THRESHOLDS.map(t => Array.from(maxDD).filter(d => d > t).length / nPaths)
  const msP = milestoneValues.map((_, mi) => milestoneYears.map(ty => {
    let c = 0; for (let p = 0; p < nPaths; p++) if (hy[p * milestoneValues.length + mi] <= ty) c++; return c / nPaths
  }))

  // Sharpe/Sortino inputs, straight off this simulation's own CAGR distribution rather than a
  // closed-form point estimate — see sharpeRatio/sortinoRatio for why that matters for a
  // correlated, DCA-fed multi-asset book. Downside deviation is measured against
  // minAcceptableReturn and — per Sortino's own definition — divides by the FULL path count,
  // not just the count of paths that missed it, so a mostly-winning distribution with one fat
  // loss tail isn't treated as low-risk just because underperformance is rare.
  const cagrMean = cagr.reduce((s, v) => s + v, 0) / nPaths
  const cagrVariance = Array.from(cagr).reduce((s, v) => s + (v - cagrMean) ** 2, 0) / nPaths
  const cagrStdev = Math.sqrt(cagrVariance)
  const downsideVariance = Array.from(cagr).reduce((s, v) => s + Math.min(v - minAcceptableReturn, 0) ** 2, 0) / nPaths
  const downsideStdev = Math.sqrt(downsideVariance)

  // VaR/CVaR of max drawdown — a continuous complement to ddP's fixed thresholds: "in the
  // worst 5% of paths, drawdown reaches at least X% (VaR), averaging Y% (CVaR/expected
  // shortfall) among those worst paths."
  const sortedDD = Array.from(maxDD).sort((a, b) => a - b)
  const p95Idx = Math.min(nPaths - 1, Math.floor(0.95 * nPaths))
  const ddVar95 = sortedDD[p95Idx]
  const ddTail = sortedDD.slice(p95Idx)
  const ddCvar95 = ddTail.length > 0 ? ddTail.reduce((s, v) => s + v, 0) / ddTail.length : ddVar95

  return {
    fan, ddP, ddThr: DD_THRESHOLDS, msP,
    cagrStats: { mean: cagrMean, stdev: cagrStdev, downsideStdev },
    drawdownRisk: { var95: ddVar95, cvar95: ddCvar95 },
  }
}

// ── Risk-adjusted ratios ──────────────────────────────────────────────────────
//
// Both take the Monte Carlo's own per-path CAGR distribution (MCResult.cagrStats) rather than
// computing a closed-form Sharpe/Sortino off the target weights' point-estimate μ/σ. That
// closed-form shortcut is exactly right for a single lump sum with no further cashflows, but
// this book takes monthly DCA into a CORRELATED multi-asset mix — the realised spread of
// outcomes already reflects that compounding structure, so reading it straight off the
// simulation is more correct than re-deriving an approximation of the same thing.
export function sharpeRatio(cagrStats: { mean: number; stdev: number }, riskFreeRate: number): number | null {
  return cagrStats.stdev > 0 ? (cagrStats.mean - riskFreeRate) / cagrStats.stdev : null
}

/** Like sharpeRatio, but only penalises downside deviation (below runMC's own
 *  minAcceptableReturn, typically the risk-free rate) — a portfolio with large but one-sided
 *  upside swings (a bitcoin-heavy book, say) reads better here than on Sharpe alone, which
 *  penalises upside and downside volatility identically. */
export function sortinoRatio(cagrStats: { mean: number; downsideStdev: number }, riskFreeRate: number): number | null {
  return cagrStats.downsideStdev > 0 ? (cagrStats.mean - riskFreeRate) / cagrStats.downsideStdev : null
}

// ── Formatting ──────────────────────────────────────────────────────────────────
export function formatFanValue(v: number, currencySymbol = '$'): string {
  if (v >= 1e6) return currencySymbol + (v / 1e6).toFixed(2) + 'M'
  if (v >= 1e3) return currencySymbol + (v / 1e3).toFixed(0) + 'K'
  return currencySymbol + v.toFixed(0)
}

function niceMax(v: number): number {
  const e = Math.pow(10, Math.floor(Math.log10(v || 1)))
  return Math.ceil((v || 1) / e) * e
}

export function heatCell(p: number, positiveRgb: string): { bg: string; cl: string } {
  // Opacity is normalised WITHIN each tier's own probability range (not off the raw p),
  // so e.g. a 15% cell and a 39% cell -- both "amber" -- land at opposite ends of the
  // same visible gradient instead of two barely-distinguishable shades of murky brown.
  if (p < 0.01) return { bg: 'transparent', cl: 'text-muted-foreground' }
  if (p < 0.15) {
    const t = (p - 0.01) / (0.15 - 0.01)
    return { bg: `rgba(248,113,113,${(0.15 + t * 0.45).toFixed(2)})`, cl: 'text-foreground' }
  }
  if (p < 0.45) {
    const t = (p - 0.15) / (0.45 - 0.15)
    return { bg: `rgba(245,158,11,${(0.15 + t * 0.45).toFixed(2)})`, cl: 'text-foreground' }
  }
  const t = Math.min(1, (p - 0.45) / (1 - 0.45))
  return { bg: `rgba(${positiveRgb},${(0.2 + t * 0.55).toFixed(2)})`, cl: 'text-foreground font-bold' }
}

// ── Canvas fan chart ──────────────────────────────────────────────────────────
export interface FanChartOptions {
  accentColor: string
  currencySymbol: string
  milestones: Milestone[]
  xGridStepYears: number
  markerYears: number[]
  markerLabels?: Record<number, string>
  startYear?: number
}

export function drawFanCanvas(canvas: HTMLCanvasElement, fan: number[][], years: number, opts: FanChartOptions) {
  const { accentColor, currencySymbol, milestones, xGridStepYears, markerYears, markerLabels, startYear = 2026 } = opts
  const dpr = window.devicePixelRatio || 1
  const W = canvas.offsetWidth || 680
  const H = canvas.offsetHeight || 280
  canvas.width = W * dpr; canvas.height = H * dpr
  const ctx = canvas.getContext('2d')!
  ctx.scale(dpr, dpr)

  const isDark = document.documentElement.dataset.theme === 'dark' ||
    (document.documentElement.dataset.theme !== 'light' && window.matchMedia('(prefers-color-scheme:dark)').matches)

  const gridClr = isDark ? '#1e2d40' : '#e2e8f0'
  const textClr = isDark ? '#64748b' : '#94a3b8'

  const P = { t: 14, r: 58, b: 38, l: 76 }
  const pw = W - P.l - P.r, ph = H - P.t - P.b
  const yMax = niceMax(fan[years][5])
  const x = (yr: number) => P.l + (yr / years) * pw
  const y = (v: number) => H - P.b - (v / yMax) * ph

  ctx.clearRect(0, 0, W, H)

  // y-grid
  const step = niceMax(yMax / 6)
  for (let v = step; v <= yMax * 1.001; v += step) {
    const yv = y(v)
    ctx.strokeStyle = gridClr; ctx.lineWidth = 1; ctx.setLineDash([])
    ctx.beginPath(); ctx.moveTo(P.l, yv); ctx.lineTo(W - P.r, yv); ctx.stroke()
    ctx.fillStyle = textClr; ctx.font = '10px monospace'; ctx.textAlign = 'right'
    ctx.fillText(formatFanValue(v, currencySymbol), P.l - 5, yv + 4)
  }

  // x-grid, every xGridStepYears
  for (let yr = 0; yr <= years; yr += xGridStepYears) {
    const xv = x(yr)
    ctx.strokeStyle = gridClr; ctx.lineWidth = 1; ctx.setLineDash([])
    ctx.beginPath(); ctx.moveTo(xv, P.t); ctx.lineTo(xv, H - P.b); ctx.stroke()
    ctx.fillStyle = textClr; ctx.font = '10px monospace'; ctx.textAlign = 'center'
    ctx.fillText(String(startYear + yr), xv, H - P.b + 14)
  }

  // Milestone dashes
  milestones.forEach(m => {
    if (m.value > yMax * 1.02) return
    const yv = y(m.value)
    ctx.strokeStyle = m.color; ctx.lineWidth = 1; ctx.setLineDash([5, 4])
    ctx.globalAlpha = 0.55
    ctx.beginPath(); ctx.moveTo(P.l, yv); ctx.lineTo(W - P.r, yv); ctx.stroke()
    ctx.globalAlpha = 1; ctx.setLineDash([])
    ctx.fillStyle = m.color; ctx.font = '9px monospace'; ctx.textAlign = 'left'
    ctx.fillText(m.label, W - P.r + 3, yv + 4)
  })

  // Fill bands (P10-P90, P25-P75)
  const fillBand = (iL: number, iH: number, alpha: number) => {
    ctx.beginPath()
    ctx.moveTo(x(0), y(fan[0][iH]))
    for (let yr = 1; yr <= years; yr++) ctx.lineTo(x(yr), y(fan[yr][iH]))
    for (let yr = years; yr >= 0; yr--) ctx.lineTo(x(yr), y(fan[yr][iL]))
    ctx.closePath()
    ctx.fillStyle = accentColor; ctx.globalAlpha = alpha; ctx.fill(); ctx.globalAlpha = 1
  }
  fillBand(1, 4, 0.10)
  fillBand(2, 3, 0.22)

  // Lines (P10, P25, P75, P90, P50)
  const drawLine = (idx: number, alpha: number, width: number, dash: number[] = []) => {
    ctx.beginPath(); ctx.moveTo(x(0), y(fan[0][idx]))
    for (let yr = 1; yr <= years; yr++) ctx.lineTo(x(yr), y(fan[yr][idx]))
    ctx.strokeStyle = accentColor; ctx.lineWidth = width; ctx.globalAlpha = alpha
    ctx.setLineDash(dash); ctx.stroke(); ctx.globalAlpha = 1; ctx.setLineDash([])
  }
  drawLine(0, 0.18, 1, [3, 4])
  drawLine(5, 0.18, 1, [3, 4])
  drawLine(1, 0.45, 1)
  drawLine(4, 0.45, 1)
  drawLine(3, 1.0, 2.5)

  // Percentile markers at the given years (e.g. a single terminal-year marker for Atlas,
  // several waypoint markers for SBR's flexible horizon)
  markerYears.forEach(yr => {
    const xv = x(yr)
    const y50 = y(fan[yr][3]), y10 = y(fan[yr][1]), y90 = y(fan[yr][5])
    ctx.strokeStyle = accentColor; ctx.lineWidth = 1; ctx.setLineDash([2, 3]); ctx.globalAlpha = 0.28
    ctx.beginPath(); ctx.moveTo(xv, y10); ctx.lineTo(xv, y90); ctx.stroke()
    ctx.setLineDash([]); ctx.globalAlpha = 1
    ctx.beginPath(); ctx.arc(xv, y50, 4, 0, Math.PI * 2)
    ctx.fillStyle = accentColor; ctx.fill()
    const label = markerLabels?.[yr]
    if (label) {
      ctx.font = '9px monospace'; ctx.textAlign = 'center'; ctx.fillStyle = accentColor
      ctx.fillText(label, xv, y50 - 9)
    }
  })
}
