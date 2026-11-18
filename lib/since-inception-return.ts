/**
 * Since-inception, cash-flow-adjusted return (XIRR / money-weighted rate of return).
 *
 * lib/governance-rules.ts already states the rule this implements: "Separate cash flows from
 * investment return … use cash-flow-adjusted return where available." No return metric existed
 * anywhere in the app before this — every "growth" figure was a forward-looking assumption
 * (lib/forecast.ts), never a measurement of what actually happened.
 *
 * The cash-flow series is ContributionRecord: the app's own single contribution ledger,
 * already SGD-denominated and already point-in-time FX-converted when the authoritative IBKR
 * cash report is available (see lib/holdings-sync.ts's ledger-import path, which uses IBKR's
 * OWN reported fxRate per transaction — not today's rate applied retroactively). Positive
 * amounts are deposits (BUY-side / cash in), negative are withdrawals (SELL-side / cash out).
 *
 * XIRR sign convention is the INVESTOR's perspective, which is the OPPOSITE of
 * ContributionRecord's: money the investor puts in is an outflow (negative) from their own
 * pocket, and the current portfolio value — what they would receive if they liquidated today —
 * is the final inflow (positive). computeSinceInceptionReturn does that sign flip; callers
 * should never flip it themselves.
 */

export interface ContributionCashFlow {
  date: Date
  /** ContributionRecord's own sign: positive = deposit (BUY-side), negative = withdrawal. */
  amount: number
}

export interface SinceInceptionOptions {
  /**
   * True when the flow series is known to omit external inflows — e.g. the
   * trade log shows sales of units that were never bought (see
   * lib/contribution-ledger.ts's hasTransferInSales). An XIRR from an
   * incomplete series is not a return, it is a measurement of the missing
   * data: for Atlas, the cash deposits alone give +123.9%/yr only because
   * ~S$49,559 of ACAT transfer-ins are invisible as inflows. Withheld
   * (null) rather than shown wrong.
   */
  incompleteFlows?: boolean
}

/**
 * A per-year rate is only a measurement once the flows span at least a year.
 * Annualising a shorter window extrapolates it — the live Atlas tile read
 * −86.5%/yr because the (inflated) flow series annualised a −75.1% total
 * over a ~0.69-year money-weighted window. Below this span the annualised
 * rate is withheld and callers should show the total return instead.
 */
export const MIN_ANNUALISATION_SPAN_DAYS = 365

/** One flow in XIRR's OWN sign convention (investor's pocket): negative = paid in, positive = received. */
interface XirrFlow {
  date: Date
  amount: number
}

const DAY_MS = 86_400_000
const YEAR_DAYS = 365.25

function npv(flows: XirrFlow[], t0: number, rate: number): number {
  return flows.reduce((sum, f) => {
    const years = (f.date.getTime() - t0) / (DAY_MS * YEAR_DAYS)
    return sum + f.amount / Math.pow(1 + rate, years)
  }, 0)
}

function dNpv(flows: XirrFlow[], t0: number, rate: number): number {
  return flows.reduce((sum, f) => {
    const years = (f.date.getTime() - t0) / (DAY_MS * YEAR_DAYS)
    if (years === 0) return sum
    return sum - years * f.amount / Math.pow(1 + rate, years + 1)
  }, 0)
}

/**
 * Solve for the annualised rate that zeroes the NPV of a signed, dated cash-flow series
 * (XIRR's own sign convention — see ContributionCashFlow's doc comment for the flip).
 *
 * Newton-Raphson first (fast, and exact for the common well-behaved case), falling back to
 * bisection over a wide bracket [-99.99%, +1000%] when Newton fails to converge or diverges —
 * real contribution histories can have irregular enough spacing/sign patterns that Newton
 * alone isn't reliable. Returns null when no rate in that bracket zeroes the NPV (flows all
 * the same sign — no return is definable) rather than returning a wrong number.
 */
function solveXirr(flows: XirrFlow[]): number | null {
  if (flows.length < 2) return null
  const t0 = Math.min(...flows.map((f) => f.date.getTime()))
  const hasPositive = flows.some((f) => f.amount > 0)
  const hasNegative = flows.some((f) => f.amount < 0)
  if (!hasPositive || !hasNegative) return null // all in or all out — no rate can zero this

  let rate = 0.1
  for (let i = 0; i < 100; i++) {
    const f = npv(flows, t0, rate)
    const df = dNpv(flows, t0, rate)
    if (Math.abs(df) < 1e-10) break
    const next = rate - f / df
    if (!Number.isFinite(next) || next <= -1) break
    if (Math.abs(next - rate) < 1e-9) return next
    rate = next
  }

  // Newton didn't cleanly converge — bisect over a wide, sane bracket instead.
  let lo = -0.9999
  let hi = 10
  let fLo = npv(flows, t0, lo)
  let fHi = npv(flows, t0, hi)
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo * fHi > 0) return null
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2
    const fMid = npv(flows, t0, mid)
    if (!Number.isFinite(fMid)) return null
    if (Math.abs(fMid) < 1e-6) return mid
    if (fLo * fMid < 0) { hi = mid; fHi = fMid } else { lo = mid; fLo = fMid }
  }
  return (lo + hi) / 2
}

/**
 * Since-inception money-weighted return (XIRR), as a decimal annual rate (0.184 = 18.4%/yr).
 *
 * `contributions` should be the RESOLVED series from lib/contribution-ledger.ts
 * (cash-preferred, cross-provenance deduped), oldest first — the raw
 * ContributionRecord table mixes cash deposits with trade-proxy records and
 * annualising that mix is what produced the live −86.5%/yr. `currentValueSgd`
 * is today's NAV (SGD) — the same figure the dashboard/portfolio pages already
 * compute, cash included (see lib/holdings-sync.ts's getCashBalanceSgd).
 *
 * Returns null when there isn't enough data to define a rate: fewer than one
 * contribution, a zero/negative current value, a cash flow pattern XIRR
 * genuinely cannot solve (e.g. every contribution exactly offset already),
 * a flow span under MIN_ANNUALISATION_SPAN_DAYS (a "/yr" rate from a shorter
 * window is an extrapolation — see computeSinceInceptionTotalReturn for the
 * honest figure there), or opts.incompleteFlows (known-missing inflows).
 */
export function computeSinceInceptionReturn(
  contributions: ContributionCashFlow[],
  currentValueSgd: number,
  asOf: Date,
  opts?: SinceInceptionOptions,
): number | null {
  if (opts?.incompleteFlows) return null
  if (contributions.length === 0 || !(currentValueSgd > 0)) return null
  const earliest = Math.min(...contributions.map((c) => c.date.getTime()))
  if ((asOf.getTime() - earliest) / DAY_MS < MIN_ANNUALISATION_SPAN_DAYS) return null
  // Sign-flip to XIRR's convention (see file header): a deposit is money leaving the investor's
  // pocket (negative); the liquidation value at the end is money returned to them (positive).
  const flows: XirrFlow[] = contributions.map((c) => ({ date: c.date, amount: -c.amount }))
  flows.push({ date: asOf, amount: currentValueSgd })
  return solveXirr(flows)
}

/**
 * Since-inception TOTAL return (not annualised), as a decimal
 * (0.192 = +19.2% over the whole span): today's value versus net external
 * cash in. Timing-independent, so it is the honest figure for a flow span
 * under a year — and the fallback the cockpit shows while the annualised
 * rate is withheld. Null on the same grounds as computeSinceInceptionReturn
 * except the span: no contributions, non-positive net cash in, a
 * zero/negative current value, or opts.incompleteFlows.
 */
export function computeSinceInceptionTotalReturn(
  contributions: ContributionCashFlow[],
  currentValueSgd: number,
  opts?: SinceInceptionOptions,
): number | null {
  if (opts?.incompleteFlows) return null
  if (contributions.length === 0 || !(currentValueSgd > 0)) return null
  const netIn = contributions.reduce((s, c) => s + c.amount, 0)
  if (!(netIn > 0)) return null
  return currentValueSgd / netIn - 1
}
