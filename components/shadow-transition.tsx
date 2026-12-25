"use client"

import { useState } from "react"
import { shadowTransition, type ShadowBook } from "@/lib/shadow-transition"

const colors = ["#9f90ff", "#57c9c0", "#85b3ff", "#e4b563", "#f38a86"]
const dollars = (n: number) =>
  (n / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function ShadowTransition({ book }: { book: ShadowBook }) {
  const columns = [
    "Fund",
    "Saved SGD",
    "Simulated change SGD",
    "Shadow SGD",
    "Shadow USD ≈",
    "Weight",
    "Target",
  ]
  const [trim, setTrim] = useState(true)
  const [cost, setCost] = useState("0")
  const [cash, setCash] = useState(String(book.cash))
  const plan = shadowTransition({ ...book, cash: cash.trim() ? Number(cash) : NaN }, Number(cost), trim)
  const dates = [...new Set(book.positions.map((p) => p.date))].sort()
  return (
    <section className="mt-5 space-y-4 text-sm" aria-label="Shadow holdings">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-lg">Shadow holdings · {book.today} SGT</h2>
          <p className="text-xs text-muted-foreground">
            Saved Atlas positions ·{" "}
            {dates.length
              ? dates.length === 1
                ? dates[0]
                : dates[0] + " to " + dates.at(-1)
              : "No dated values"}
          </p>
        </div>
        <div className="flex rounded-lg bg-muted p-1 text-xs">
          {["Full target", "Exits only"].map((label, i) => (
            <button
              key={label}
              type="button"
              aria-pressed={trim === (i === 0)}
              className="px-3 py-2 rounded-md aria-pressed:bg-background aria-pressed:shadow"
              onClick={() => setTrim(i === 0)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {dates.some((d) => d !== book.today) && (
        <p className="text-amber-500">
          Using earlier saved valuations. Upload a current screenshot under Update Your Portfolio to refresh
          them.
        </p>
      )}
      <p>
        {trim
          ? "Sell outgoing positions and trim retained holdings to their proposed weights."
          : "Sell outgoing positions only. Split available money in proportion to target shortfalls."}{" "}
        This is a one-time simulation. No new contributions or live trades.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <label>
          Cash to include (SGD)
          <input
            type="number"
            step="0.01"
            className="block w-full bg-background border border-border rounded-md p-2"
            value={cash}
            onChange={(e) => setCash(e.target.value)}
          />
        </label>
        <label>
          Switching costs (SGD)
          <input
            type="number"
            min="0"
            step="0.01"
            className="block w-full bg-background border border-border rounded-md p-2"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        Check saved cash separately. Screenshot updates cover positions and may leave old cash balances in
        place. Changes here affect this preview only.
      </p>
      {"error" in plan ? (
        <p role="status">{plan.error}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 tabular-nums">
            {["Starting NAV", "Sales", "Purchases", "Shadow NAV"].map((label, i) => (
              <div key={label} className="rounded-lg bg-muted/50 p-3">
                <p className="text-xs text-muted-foreground">{label} · SGD</p>
                <strong>{dollars([plan.before, plan.sales, plan.purchases, plan.net][i])}</strong>
              </div>
            ))}
          </div>
          <div className="flex h-3 overflow-hidden rounded-full" aria-hidden>
            {plan.rows.map((r, i) => (
              <span key={r.ticker} style={{ width: r.pct + "%", background: colors[i] }} />
            ))}
          </div>
          <div className="overflow-x-auto">
            <table
              data-responsive="holdings"
              aria-label="Proposed holdings"
              className="w-full whitespace-nowrap tabular-nums text-right text-xs"
            >
              <thead>
                <tr>
                  {columns.map((h) => (
                    <th className="p-2" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((r, i) => (
                  <tr key={r.ticker} className="border-t border-border">
                    <th className="p-2 text-left">
                      <span style={{ color: colors[i] }}>● </span>
                      {r.ticker === "DBMF" ? "DBMF UCITS" : r.ticker}
                    </th>
                    <td data-label={columns[1]} className="p-2">
                      {dollars(r.held)}
                    </td>
                    <td data-label={columns[2]} className="p-2">
                      {r.change === 0
                        ? "Hold"
                        : (r.change > 0 ? "Buy " : "Sell ") + dollars(Math.abs(r.change))}
                    </td>
                    <td data-label={columns[3]} className="p-2 font-semibold">
                      {dollars(r.value)}
                    </td>
                    <td data-label={columns[4]} className="p-2">
                      {book.fx > 0 ? dollars(r.value / book.fx) : "—"}
                    </td>
                    <td data-label={columns[5]} className="p-2">
                      {r.pct.toFixed(2)}% {r.review ? "· Review" : ""}
                    </td>
                    <td data-label={columns[6]} className="p-2">
                      {r.target}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            <strong>Full exits · SGD</strong>{" "}
            {plan.exits.map((e) => e.ticker + " " + dollars(e.value)).join(" · ") || "None"}
          </p>
          <p className="text-xs text-muted-foreground">
            Proceeds + cash − costs = purchases. Assumes full reinvestment after settlement, fractional values
            and no market movement. USD uses the app’s SGD rate of {book.fx.toFixed(4)}. Values are estimates,
            not executable share counts. DBMF refers to the London UCITS listing.
          </p>
        </>
      )}
    </section>
  )
}
