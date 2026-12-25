import { sleeves, type Sleeve, bands } from "./atlas-shadow"

export const symbols: Record<Sleeve, string> = {
  VWRA: "VWRA.L",
  JPGL: "JPGL.L",
  AVGS: "AVGS.L",
  DBMF: "DBMF.L",
  IBIT: "IBIT",
}
export type Quote = { price: number; day: string; manual?: boolean }
export type Quotes = Partial<Record<Sleeve, Quote>>
export type Mark = {
  day: string
  quotes: Quotes
  actual: number | null
  flows: number
  actualDate: string
  fxIndicative: boolean
}
export type Paper = {
  day: string
  opening: number
  sourceDate: string
  fxIndicative: boolean
  marks: Mark[]
  pending?: Quotes
  allocations?: Partial<Record<Sleeve, number>>
}
export function parseQuote(
  symbol: string,
  meta: { symbol?: string; currency?: string; regularMarketTime?: number; regularMarketPrice?: number },
  now: number,
): Quote | undefined {
  const time = Number(meta.regularMarketTime) * 1000
  const price = Number(meta.regularMarketPrice)
  if (
    meta.symbol !== symbol ||
    meta.currency !== "USD" ||
    !Number.isFinite(time) ||
    time > now + 60000 ||
    now - time > 5 * 86400000 ||
    !Number.isFinite(price) ||
    price <= 0
  )
    return
  return { day: new Date(time).toISOString().slice(0, 10), price }
}

export function markBook(book: Paper, next: Mark): Paper {
  const last = book.marks.at(-1)
  if (last && next.day < last.day) return book
  const quotes: Quotes = {}
  for (const s of sleeves) {
    const prior = last?.quotes[s] ?? book.pending?.[s]
    const q = next.quotes[s]
    if (prior && (!q || q.day < prior.day || (prior.manual && q.day === prior.day && !q.manual)))
      quotes[s] = prior
    else if (q) quotes[s] = q
  }
  if (!last)
    for (const s of sleeves) {
      const q = quotes[s]
      if (q && Date.parse(next.day) - Date.parse(q.day) > 7 * 86400000) delete quotes[s]
    }
  if (!sleeves.every((s) => quotes[s])) return { ...book, pending: quotes }
  // Keep the opening valuation immutable even on its first day.
  const replace = book.marks.length > 1 && last?.day === next.day
  if (
    last &&
    last.actual === next.actual &&
    last.flows === next.flows &&
    last.day === next.day &&
    sleeves.every(
      (s) =>
        last.quotes[s]?.price === quotes[s]?.price &&
        last.quotes[s]?.day === quotes[s]?.day &&
        last.quotes[s]?.manual === quotes[s]?.manual,
    )
  )
    return book
  return {
    ...book,
    pending: undefined,
    marks: [...(replace ? book.marks.slice(0, -1) : book.marks), { ...next, quotes }],
  }
}

export function holdingsAt(book: Paper, mark?: Mark) {
  const start = book.marks[0]
  return sleeves.map((ticker) => {
    const target = book.allocations?.[ticker] ?? bands[ticker][0]
    const basis = (book.opening * target) / 100
    const initial = start?.quotes[ticker]?.price
    const units = initial ? basis / initial : null
    const quote = mark?.quotes[ticker]
    const value = units !== null && quote ? units * quote.price : basis
    return { ticker, target, basis, units, quote, value }
  })
}
export function performance(book: Paper) {
  return book.marks.map((mark) => {
    const value = holdingsAt(book, mark).reduce((a, r) => a + r.value, 0)
    const initial = book.marks[0]
    return {
      day: mark.day,
      value,
      pct: (value / book.opening - 1) * 100,
      actualGain:
        mark.actual === null || initial.actual === null
          ? null
          : mark.actual - initial.actual - (mark.flows - initial.flows),
    }
  })
}
