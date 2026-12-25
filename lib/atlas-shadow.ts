export const draftVersion = "2.2"
// Research only. No access to holdings, execution or the active constitution.
export const bands = {
  VWRA: [45, 40, 50, 35, 55],
  JPGL: [20, 17, 23, 15, 25],
  AVGS: [20, 17, 23, 15, 25],
  DBMF: [10, 8, 12, 5, 15],
  IBIT: [5, 4, 6, 0, 6.5],
} as const
export type Sleeve = keyof typeof bands
export const sleeves = Object.keys(bands) as Sleeve[]
export const current: Record<string, number> = { VWRA: 66, SMHLN: 8, VFEA: 14, MMLP: 4, IBIT: 8 }
export type Entry = { ticker: string; value: number; currency: string }
const aliases = new Map(
  Object.entries({
    BTC: "IBIT",
    GBTC: "IBIT",
    BITC: "IBIT",
    IB1T: "IBIT",
    BTCW: "IBIT",
    SMH: "SMHLN",
    "SMH.US": "SMHLN",
    VWO: "VFEA",
  }),
)
const cents = (x: number) => Math.round(x * 100)

export function simulate(
  entries: Entry[],
  cash: number,
  total: number,
  deposit: number,
  fees: number,
  quotes: Partial<Record<Sleeve, number>>,
) {
  if (
    ![cash, total, deposit, fees, ...entries.map((e) => e.value)].every(
      (x) => Number.isFinite(x) && x >= 0 && x <= 1e10,
    ) ||
    total <= 0 ||
    fees > deposit ||
    !entries.length
  )
    throw Error("Check holdings, settled cash, total and fees.")
  const values = new Map<string, number>()
  const seen = new Set<string>()
  for (const e of entries) {
    const symbol = e.ticker.toUpperCase().replace(/\s+/g, "")
    if (!symbol || seen.has(symbol) || e.currency !== "USD" || cents(e.value) <= 0)
      throw Error("Confirm unique symbols and positive USD values. Convert other currencies first.")
    seen.add(symbol)
    const key = aliases.get(symbol) ?? symbol
    values.set(key, (values.get(key) ?? 0) + cents(e.value))
  }
  const before = [...values.values()].reduce((a, b) => a + b, cents(cash))
  if (Math.abs(before - cents(total)) > 1)
    throw Error("Positions plus cash must match the screenshot total in USD.")
  let left = cents(deposit) - cents(fees)
  const nav = before + left
  const rows = sleeves.map((ticker) => {
    const [target, low, high, floor, cap] = bands[ticker]
    const value = values.get(ticker) ?? 0
    const pct = (value * 100) / before
    const price = cents(quotes[ticker] ?? 0)
    if (!Number.isSafeInteger(price) || price < 0) throw Error("Check USD prices.")
    return {
      ticker,
      target,
      cap,
      value,
      pct,
      price,
      units: 0,
      spent: 0,
      status: pct > cap || pct < floor ? "Review" : pct > high || pct < low ? "Outside soft band" : "In band",
    }
  })
  // Only incremental money is available. Existing cash already counts in the denominator.
  for (let step = 0; ; step++) {
    let best: (typeof rows)[number] | undefined
    let largest = 0
    for (const r of rows) {
      const held = r.value + r.spent
      const gap = nav * r.target - 100 * held
      if (r.price > 0 && r.price <= left && (held + r.price) * 100 <= nav * r.cap && gap > largest) {
        best = r
        largest = gap
      }
    }
    if (!best) break
    if (step >= 100000) throw Error("Check prices and contribution size.")
    best.units++
    best.spent += best.price
    left -= best.price
  }
  return { rows, left, nav, values, before }
}
