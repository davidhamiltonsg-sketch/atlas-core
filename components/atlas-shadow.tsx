"use client"

import { PaperHoldings } from "./paper-holdings"
import { ShadowTransition } from "./shadow-transition"
import type { ShadowBook } from "@/lib/shadow-transition"
import { useState } from "react"
import { extractFromScreenshot } from "@/app/portfolio/actions"
import { downscaleScreenshot } from "@/lib/client/downscale"
import { current, draftVersion, simulate, sleeves, type Entry, type Sleeve } from "@/lib/atlas-shadow"

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
const usd = (cents: number) => money.format(cents / 100)
const input = "rounded-md border border-border bg-background p-2 w-full min-w-0"
const button = "rounded-md border border-border px-3 py-2 font-medium hover:bg-muted"

export function AtlasShadow({ governing, book }: { governing: string; book: ShadowBook }) {
  const columns = [
    "Sleeve",
    "Current",
    "v" + governing,
    "v" + draftVersion,
    "Units",
    "Allocation",
    "After",
    "Current band · v" + draftVersion,
  ]
  const [rows, setRows] = useState<Entry[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [plan, setPlan] = useState<ReturnType<typeof simulate>>()
  const [version, setVersion] = useState(0)
  async function read(file: File) {
    setPlan(undefined)
    setRows([])
    setError("")
    setBusy(true)
    setVersion((v) => v + 1)
    try {
      const { base64, mime } = await downscaleScreenshot(file)
      const result = await extractFromScreenshot({ imageBase64: base64, mimeType: mime })
      if (!result.success || !Array.isArray(result.data) || !result.data.length) throw Error()
      setRows(
        result.data.map((r: { ticker: string; value: number; currency?: string }) => ({
          ticker: String(r.ticker ?? ""),
          value: Number(r.value) || 0,
          currency: String(r.currency ?? "").toUpperCase(),
        })),
      )
    } catch {
      setError("Could not read this image. Try a clearer screenshot or enter the rows below.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <details id="shadow" open className="rounded-xl bg-card border border-border p-5 mb-5 scroll-mt-20">
      <summary className="cursor-pointer font-semibold">
        v{draftVersion} · Shadow mode{" "}
        <span className="text-xs text-muted-foreground"> / Pending approval · v{governing} governs</span>
      </summary>
      <PaperHoldings />
      <details className="mt-5 border-t border-border pt-4">
        <summary className="cursor-pointer">Recalculate a hypothetical switch from today’s live book</summary>
        <ShadowTransition key={JSON.stringify(book)} book={book} />
      </details>
      <h2 className="mt-6 border-t border-border pt-5 font-semibold">Separate contribution scenario · USD</h2>
      <p className="my-3 text-sm">
        Compare a screenshot with both target sets. This preview clears when you leave. To save holdings, use
        Upload Screenshot under Update Your Portfolio.
      </p>
      <label className="block text-xs text-muted-foreground">
        Crop out account details. The image goes to Claude for extraction.
        <input
          className="block my-3 max-w-full file:mr-3 file:rounded-md file:bg-muted file:p-2"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void read(file)
            e.target.value = ""
          }}
        />
      </label>
      {busy && <p role="status">Reading positions…</p>}
      <form
        key={version}
        onChange={() => setPlan(undefined)}
        onSubmit={(e) => {
          e.preventDefault()
          setError("")
          const data = new FormData(e.currentTarget)
          const number = (name: string) => Number(data.get(name))
          const quotes: Partial<Record<Sleeve, number>> = {}
          for (const s of sleeves) quotes[s] = number(s)
          try {
            setPlan(
              simulate(rows, number("cash"), number("total"), number("deposit"), number("fees"), quotes),
            )
          } catch (err) {
            setPlan(undefined)
            setError((err as Error).message)
          }
        }}
      >
        <fieldset disabled={busy} className="space-y-3 text-sm min-w-0">
          {rows.map((r, i) => {
            const edit = (change: Partial<Entry>) =>
              setRows(rows.map((row, j) => (i === j ? { ...row, ...change } : row)))
            return (
              <div key={i} className="shadow-entry grid grid-cols-[1fr_1.4fr_auto_auto] gap-2 items-center">
                <input
                  className={input}
                  required
                  aria-label="Ticker"
                  placeholder="Ticker"
                  value={r.ticker}
                  onChange={(e) => edit({ ticker: e.target.value })}
                />
                <input
                  className={input}
                  required
                  aria-label="Market value"
                  type="number"
                  min=".01"
                  step=".01"
                  value={r.value || ""}
                  placeholder="Value"
                  onChange={(e) => edit({ value: Number(e.target.value) })}
                />
                <label>
                  <input
                    type="checkbox"
                    checked={r.currency === "USD"}
                    onChange={(e) => edit({ currency: e.target.checked ? "USD" : "" })}
                  />{" "}
                  {r.currency === "USD" ? "USD" : (r.currency || "?") + " → USD"}
                </label>
                <button
                  type="button"
                  aria-label="Remove position"
                  onClick={() => {
                    setPlan(undefined)
                    setRows(rows.filter((_, j) => i !== j))
                  }}
                >
                  ×
                </button>
              </div>
            )
          })}
          <button
            className={button}
            type="button"
            onClick={() => {
              setPlan(undefined)
              setRows([...rows, { ticker: "", currency: "USD", value: 0 }])
            }}
          >
            + Add position
          </button>
          {!!rows.length && (
            <>
              <p>
                Verify every position in USD. Convert any foreign amounts before checking USD. Include legacy
                holdings. Use DBMF only for the London UCITS line.
              </p>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {["Settled cash", "Total including cash", "New money outside total", "Estimated costs"].map(
                  (label, i) => (
                    <label key={label}>
                      {label}
                      <input
                        className={input}
                        name={["cash", "total", "deposit", "fees"][i]}
                        type="number"
                        min="0"
                        step=".01"
                        required
                        defaultValue={[undefined, undefined, 3000, 0][i]}
                      />
                    </label>
                  ),
                )}
              </div>
              <p>
                Enter whole-unit USD prices for eligible sleeves only. Leave restricted or unpriced lines
                blank to skip. Existing cash stays reserved.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {sleeves.map((s) => (
                  <label key={s}>
                    {s}
                    <input className={input} name={s} type="number" step=".01" min=".01" placeholder="Skip" />
                  </label>
                ))}
              </div>
              <button className={button}>Compare targets & simulate contribution</button>
            </>
          )}
        </fieldset>
      </form>
      {error && (
        <p role="alert" className="mt-3 text-sm">
          {error}
        </p>
      )}
      {plan && (
        <div aria-live="polite" className="mt-5 space-y-3 text-sm">
          <p>
            Current {usd(plan.before)} · Projected {usd(plan.nav)} · Unallocated new cash {usd(plan.left)}
          </p>
          <div className="overflow-x-auto">
            <table
              data-responsive="holdings"
              aria-label="Contribution comparison"
              className="w-full text-right whitespace-nowrap text-xs tabular-nums"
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
                {Array.from(new Set([...sleeves, ...plan.values.keys()])).map((t) => {
                  const r = plan.rows.find((x) => x.ticker === t)
                  const value = plan.values.get(t) ?? 0
                  return (
                    <tr key={t} className="border-t border-border">
                      {[
                        t,
                        ((value * 100) / plan.before).toFixed(2) + "%",
                        (Object.hasOwn(current, t) ? current[t] : 0) + "%",
                        (r?.target ?? 0) + "%",
                        r?.units ?? 0,
                        usd(r?.spent ?? 0),
                        (((value + (r?.spent ?? 0)) * 100) / plan.nav).toFixed(2) + "%",
                        r?.status ?? "Excluded",
                      ].map((v, i) => (
                        <td data-label={columns[i]} className="p-2" key={i}>
                          {v}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p>
            Illustrative routine purchases only. No sales, orders or ledger updates. Band flags use this
            snapshot alone. Clearance, month-end history and risk data remain unverified. All ten activation
            gates remain unconfirmed.
          </p>
        </div>
      )}
    </details>
  )
}
