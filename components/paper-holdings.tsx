"use client"
import { useEffect, useState, useTransition } from "react"
import { refreshPaper } from "@/app/portfolio/paper-actions"
import { holdingsAt, performance, symbols, type Paper, type Quotes } from "@/lib/paper-book"
import { sleeves } from "@/lib/atlas-shadow"

const usd = (x: number) => x.toLocaleString("en-US", { style: "currency", currency: "USD" })
const pct = (x: number) => x.toFixed(2) + "%"
export function PaperHoldings() {
  const [book, setBook] = useState<Paper>()
  const [quotes, setQuotes] = useState<Quotes>({})
  const [notice, setNotice] = useState("")
  const [pending, start] = useTransition()
  function refresh(form?: FormData) {
    start(async () => {
      try {
        const result = await refreshPaper(form)
        setBook(result.book)
        setQuotes(result.fetched ?? {})
        setNotice(result.notice)
      } catch {
        setNotice("Could not update. Check saved Atlas positions, cash, price dates and sign-in, then retry.")
      }
    })
  }
  useEffect(() => {
    refresh()
  }, [])
  const last = book?.marks.at(-1)
  const history = book ? performance(book) : []
  const end = history.at(-1)
  return (
    <section className="mt-4 space-y-4 text-sm" aria-label="Persistent paper portfolio">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-lg font-semibold">Paper portfolio · USD</h2>
        <button
          type="button"
          className="rounded-lg border border-border px-3 py-2"
          disabled={pending}
          onClick={() => refresh()}
        >
          {pending ? "Updating…" : "Refresh prices"}
        </button>
      </div>
      {notice && (
        <p role="status" className="text-amber-500">
          {notice}
        </p>
      )}
      {book && (
        <>
          <p>
            Capital fixed on {book.day} SGT from saved Atlas NAV, including cash. Oldest opening position
            dated {book.sourceDate}.{" "}
            {last
              ? "Tracking since " + book.marks[0].day + " · last check " + last.day
              : "Opening allocations reserved. Units lock when all five USD prices are available."}
          </p>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
            {["Opening capital", "Paper value", "Paper gain", "Price return"].map((label, i) => (
              <div key={label} className="bg-muted/50 rounded-lg p-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <strong>
                  {
                    [
                      usd(book.opening),
                      end ? usd(end.value) : "Pending",
                      end ? usd(end.value - book.opening) : "—",
                      end ? pct(end.pct) : "—",
                    ][i]
                  }
                </strong>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table
              aria-label="Tracked paper holdings"
              className="w-full text-right text-xs whitespace-nowrap tabular-nums"
            >
              <thead>
                <tr>
                  {[
                    "Fund",
                    "Opening",
                    "Units",
                    "USD price",
                    "Price date",
                    "Value",
                    "Return",
                    "Weight",
                    "Target",
                  ].map((h) => (
                    <th key={h} className="p-2">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {holdingsAt(book, last).map((r) => (
                  <tr className="border-t border-border" key={r.ticker}>
                    <th className="p-2 text-left">{symbols[r.ticker]}</th>
                    {[
                      usd(r.basis),
                      r.units?.toFixed(5) ?? "Pending",
                      r.quote?.price.toFixed(4) ?? "—",
                      r.quote ? r.quote.day + (r.quote.manual ? " · manual" : "") : "—",
                      end ? usd(r.value) : "—",
                      end ? pct((r.value / r.basis - 1) * 100) : "—",
                      end ? pct((r.value / end.value) * 100) : "—",
                      r.target + "%",
                    ].map((val, i) => (
                      <td className="p-2" key={i}>
                        {val}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {end && last && end.actualGain!==null && (
            <div className="rounded-lg bg-muted/40 p-3">
              <p>
                Saved Atlas gain after recorded cash flows <strong>{usd(end.actualGain)}</strong> · Paper
                difference <strong>{usd(end.value - book.opening - end.actualGain)}</strong>
              </p>
              <p className="text-xs text-muted-foreground">
                Approximate USD comparison from the first price check. Oldest current Atlas snapshot{" "}
                {last.actualDate}. Unrecorded deposits, withdrawals, cash, FX and stale holdings can distort
                this comparison.
              </p>
            </div>
          )}
          {(book.fxIndicative || last?.fxIndicative) && (
            <p className="text-amber-500">Indicative USD conversion uses fallback FX.</p>
          )}
          <p className="text-xs text-muted-foreground">
            Fixed fractional units, no additional deposits, fees or cash distributions. Yahoo USD quotes after
            refresh or daily at 06:30 Singapore time. DBMF.L is the London UCITS line. Live holdings and
            subsequent screenshots never reset these units.
          </p>
          <details>
            <summary className="cursor-pointer">Price history · {history.length} observations</summary>
            <div className="max-h-56 overflow-auto">
              {history
                .slice()
                .reverse()
                .map((p, i) => (
                  <div key={i} className="flex justify-between gap-3 text-xs py-2 tabular-nums">
                    <span>{p.day}</span>
                    <span>{usd(p.value)}</span>
                    <span>{pct(p.pct)}</span>
                  </div>
                ))}
            </div>
          </details>
          <details open={!last}>
            <summary className="cursor-pointer">Enter missing USD prices</summary>
            <form
              className="space-y-3 mt-3"
              onSubmit={(e) => {
                e.preventDefault()
                refresh(new FormData(e.currentTarget))
              }}
            >
              <p>
                Use the listed USD lines. Manual prices override the same day’s feed. The first complete set
                fixes opening units permanently.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <label>
                  Quote date (UTC)
                  <input
                    type="date"
                    name="day"
                    required
                    defaultValue={new Date().toISOString().slice(0, 10)}
                    className="w-full bg-background border border-border rounded-md p-2"
                  />
                </label>
                {sleeves.map((s) => (
                  <label key={s}>
                    {symbols[s]}
                    <input
                      name={s}
                      type="number"
                      min="0.000001"
                      step="any"
                      placeholder={quotes[s]?.price.toString() ?? "USD"}
                      className="w-full bg-background border border-border rounded-md p-2"
                    />
                  </label>
                ))}
              </div>
              <button disabled={pending} className="rounded-md border border-border p-2">
                Save paper prices
              </button>
            </form>
          </details>
        </>
      )}
    </section>
  )
}
