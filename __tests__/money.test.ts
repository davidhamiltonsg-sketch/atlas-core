import { describe, it, expect } from "vitest"
import { formatMoney } from "@/lib/money"
import { formatCurrency } from "@/lib/utils"

describe("formatMoney — SGD carries its own disambiguating prefix", () => {
  it("does not render SGD with Intl's bare $ symbol", () => {
    // THE DEFECT THIS FILE EXISTS FOR. Intl.NumberFormat("en-SG", {currency:"SGD"}) renders
    // SGD's CLDR symbol, which is bare "$" — identical to USD's on the same page (Article III
    // contributions are USD; NAV is SGD). Confirmed live: /reports' Dividends & Costs widget
    // read "$388" beside figures elsewhere on the same page reading "S$45.33".
    expect(formatMoney({ amount: 388, ccy: "SGD" })).toBe("S$388")
    expect(formatMoney({ amount: 388, ccy: "SGD" })).not.toBe("$388")
  })

  it("puts the sign outside S$, matching every hand-written SGD string in the app", () => {
    expect(formatMoney({ amount: -3, ccy: "SGD" })).toBe("-S$3")
    expect(formatMoney({ amount: -17, ccy: "SGD" })).toBe("-S$17")
  })

  it("was never broken for USD — en-SG's own CLDR data already disambiguates it as US$", () => {
    // Matches the app's existing hand-written convention (e.g. "US$3,000/month" in
    // app/contributions/page.tsx) — only SGD's own symbol was the ambiguous one.
    expect(formatMoney({ amount: 388, ccy: "USD" })).toBe("US$388")
  })

  it("keeps formatCurrency (the widely-used call site) in sync", () => {
    expect(formatCurrency(388, "SGD")).toBe("S$388")
    expect(formatCurrency(-3, "SGD")).toBe("-S$3")
  })

  it("rounds to whole currency units, matching the pre-existing contract", () => {
    expect(formatMoney({ amount: 1999.4, ccy: "SGD" })).toBe("S$1,999")
    expect(formatMoney({ amount: 2000, ccy: "SGD" })).toBe("S$2,000")
  })
})
