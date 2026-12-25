import { bands, sleeves } from "./atlas-shadow"
import { totalNav } from "./portfolio-value"

export type SavedPosition = {
  ticker: string
  value: number
  date: string
  isin?: string | null
  exchange?: string | null
}
export interface ShadowBook {
  positions: SavedPosition[]
  cash: number
  fx: number
  today: string
}

// Allocate integer cents by largest remainder so purchases exactly match funding.
function distribute(amount: number, weights: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (!sum) return weights.map(() => 0)
  const shares = weights.map((w) => amount * (w / sum))
  const result = shares.map(Math.floor)
  const remaining = amount - result.reduce((a, b) => a + b, 0)
  const order = shares.map((n, i) => ({ i, fraction: n - result[i] })).sort((a, b) => b.fraction - a.fraction)
  for (const { i } of order.slice(0, remaining)) result[i]++
  return result
}

// Currency is SGD throughout. Only retain actual destination instruments.
// A legacy Bitcoin vehicle, for example, must be sold to fund the IBIT line.
export function shadowTransition(book: ShadowBook, cost: number, trim: boolean) {
  const cents = (amount: number) => Math.round(amount * 100)
  if (
    ![book.cash, cost, ...book.positions.map((h) => h.value)].every(
      (v) => Number.isFinite(v) && v >= 0 && v < 1e11,
    ) ||
    book.positions.some((h) => !h.value)
  )
    return {
      error: "Check settled cash, costs and missing position values before modelling the switch.",
    } as const
  const values = new Map<string, number>()
  for (const h of book.positions) {
    const ticker = h.ticker
      .trim()
      .toUpperCase()
      .replace(/(?:\.L| LN)$/, "")
    // DBMF also names a US-listed product. Never roll it into the London line.
    const isin = h.isin?.trim().toUpperCase()
    const isOtherDbmf =
      ticker === "DBMF" && (isin ? isin !== "LU2951555585" : /ARCA|NYSE|NASDAQ|BATS/i.test(h.exchange ?? ""))
    const line = isOtherDbmf ? "DBMF (other listing)" : ticker
    values.set(line, (values.get(line) ?? 0) + cents(h.value))
  }
  const cash = cents(book.cash)
  const before = totalNav(
    [...values.values()].reduce((a, b) => a + b, 0),
    cash,
  )
  const fees = cents(cost)
  if (before <= fees)
    return {
      error: "Save a portfolio screenshot and check that costs are below the portfolio value.",
    } as const
  const net = before - fees
  const exits = [...values]
    .filter(([t]) => !sleeves.some((s) => s === t))
    .map(([ticker, value]) => ({ ticker, value }))
  const targets = distribute(
    net,
    sleeves.map((s) => bands[s][0]),
  )
  const held = sleeves.map((s) => values.get(s) ?? 0)
  const trims = held.map((n, i) => (trim ? Math.max(0, n - targets[i]) : 0))
  const sales = exits.reduce((a, b) => a + b.value, 0) + trims.reduce((a, b) => a + b, 0)
  const purchases = sales + cash - fees
  if (purchases < 0) return { error: "Costs exceed cash and simulated proceeds." } as const
  const buys = distribute(
    purchases,
    held.map((n, i) => Math.max(0, targets[i] - n)),
  )
  const rows = sleeves.map((ticker, i) => {
    const value = held[i] - trims[i] + buys[i]
    const [target, , , floor, cap] = bands[ticker]
    return {
      ticker,
      held: held[i],
      change: buys[i] - trims[i],
      value,
      target,
      pct: (value * 100) / net,
      review: value * 100 < floor * net || value * 100 > cap * net,
    }
  })
  return { rows, exits, sales, purchases, before, net, cash, fees }
}
