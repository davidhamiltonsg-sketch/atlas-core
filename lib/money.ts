// ─────────────────────────────────────────────────────────────────────────────
// Money — a value that carries its own currency, plus the single place currency is
// formatted or converted.
//
// Migration pillar 4 ("money is a type; currency is a boundary"): an amount should not
// travel through the app as a bare `number` whose currency is inferred from context
// (`isSbr ? "SGD" : "USD"`). A `Money` carries its own `ccy`; `formatMoney` renders it;
// `convert` is the ONE declared reporting boundary where a rate is applied.
//
// `formatMoney` is byte-identical to the legacy `formatCurrency(value, ccy)` — adopting it
// changes no displayed string. scripts/check-money.ts asserts that equality across a grid,
// so the foundation can land and be adopted incrementally without a render regression.
// ─────────────────────────────────────────────────────────────────────────────

export type Currency = "USD" | "SGD"

export interface Money {
  amount: number
  ccy: Currency
}

/** Construct a Money value. */
export function money(amount: number, ccy: Currency): Money {
  return { amount, ccy }
}

/**
 * Format a Money for display. Identical output to the legacy formatCurrency(amount, ccy).
 *
 * SGD is special-cased. Under the "en-SG" locale, `Intl.NumberFormat` disambiguates USD as
 * "US$" (matching the app's own hand-written convention, e.g. "US$3,000/month" in
 * app/contributions/page.tsx) but renders SGD's own CLDR symbol as bare "$" — indistinguishable
 * from USD in a book that shows both (Article III contributions are USD; NAV is SGD). Every
 * other SGD figure in the app is written with the literal "S$" prefix by hand for exactly
 * that reason (e.g. holding-row.tsx, update-portfolio-modal.tsx); this was the one path still
 * trusting Intl's asymmetric default instead of matching that convention. Confirmed live: the
 * Dividends & Costs widget on /reports read "$388" next to figures elsewhere on the same
 * page reading "S$45.33".
 */
export function formatMoney(m: Money): string {
  if (m.ccy === "SGD") {
    const sign = m.amount < 0 ? "-" : ""
    const abs = new Intl.NumberFormat("en-SG", { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(Math.abs(m.amount))
    return `${sign}S$${abs}`
  }
  return new Intl.NumberFormat("en-SG", {
    style: "currency",
    currency: m.ccy,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(m.amount)
}

/** The ONE reporting boundary: convert a Money into another currency at an explicit rate.
 *  `rate` is units of `to` per one unit of `m.ccy`. A same-currency convert is a no-op, so
 *  callers can convert unconditionally without smuggling a wrong rate onto matching currencies. */
export function convert(m: Money, to: Currency, rate: number): Money {
  if (m.ccy === to) return m
  return { amount: m.amount * rate, ccy: to }
}
