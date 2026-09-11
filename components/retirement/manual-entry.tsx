"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { PlusCircle, Trash2 } from "lucide-react"
import { upsertRetirementAccount, deleteRetirementAccount } from "@/app/retirement/actions"
import { useToast } from "@/components/ui/toast"
import { formatCurrency } from "@/lib/utils"

const inputCls =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/40"
const labelCls = "block text-[11px] font-semibold text-muted-foreground mb-1"

export interface RetirementAccountRow {
  id: string
  provider: string
  jurisdiction: string
  currency: string
  balance: number
  balanceSgd: number
  asOf: string
  note: string | null
}

function currencySymbol(currency: string): "HKD" | "AUD" | "SGD" {
  return currency === "HKD" || currency === "AUD" ? currency : "SGD"
}

export function RetirementAccountsPanel({ accounts, canMutate }: { accounts: RetirementAccountRow[]; canMutate: boolean }) {
  const router = useRouter()
  const { toast } = useToast()
  const [editing, setEditing] = useState<RetirementAccountRow | null>(null)
  const [adding, setAdding] = useState(false)
  const [pending, startTransition] = useTransition()

  function remove(id: string) {
    startTransition(async () => {
      const result = await deleteRetirementAccount(id)
      if (result.success) { toast("Account removed.", { type: "success" }); router.refresh() }
      else toast(result.error, { type: "error" })
    })
  }

  return (
    <div className="space-y-4">
      {accounts.length > 0 && (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          {accounts.map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border last:border-0">
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{a.provider}</p>
                <p className="text-[11px] text-muted-foreground">
                  {a.jurisdiction} · confirmed {new Date(a.asOf).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                  {a.note ? ` · ${a.note}` : ""}
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="font-data text-sm font-bold tabular-nums">{formatCurrency(a.balance, currencySymbol(a.currency))}</p>
                <p className="text-[11px] text-muted-foreground tabular-nums">≈ {formatCurrency(a.balanceSgd, "SGD")}</p>
              </div>
              {canMutate && (
                <div className="flex items-center gap-1 shrink-0">
                  <button onClick={() => setEditing(a)} className="text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors px-2 py-1">
                    Edit
                  </button>
                  <button onClick={() => remove(a.id)} disabled={pending} className="text-muted-foreground hover:text-danger transition-colors p-1" aria-label={`Remove ${a.provider}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {canMutate && (adding || editing ? (
        <AccountForm
          initial={editing}
          onDone={() => { setAdding(false); setEditing(null) }}
        />
      ) : (
        <button
          onClick={() => setAdding(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-sm font-semibold hover:bg-accent transition-colors"
        >
          <PlusCircle className="h-4 w-4" />
          {accounts.length === 0 ? "Add a retirement account" : "Add another account"}
        </button>
      ))}
    </div>
  )
}

function AccountForm({ initial, onDone }: { initial: RetirementAccountRow | null; onDone: () => void }) {
  const router = useRouter()
  const { toast } = useToast()
  const [provider, setProvider] = useState(initial?.provider ?? "")
  const [jurisdiction, setJurisdiction] = useState(initial?.jurisdiction ?? "HK")
  const [currency, setCurrency] = useState(initial?.currency ?? "HKD")
  const [balance, setBalance] = useState(initial ? String(initial.balance) : "")
  const [asOf, setAsOf] = useState(initial ? initial.asOf.slice(0, 10) : new Date().toISOString().slice(0, 10))
  const [note, setNote] = useState(initial?.note ?? "")
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, startTransition] = useTransition()

  function jurisdictionChanged(j: string) {
    setJurisdiction(j)
    setCurrency(j === "AU" ? "AUD" : "HKD")
  }

  function submit() {
    setMessage(null)
    startTransition(async () => {
      const result = await upsertRetirementAccount({
        provider, jurisdiction, currency, balance: Number(balance), asOf, note: note || undefined,
      })
      if (result.success) {
        toast(initial ? "Account updated." : "Account added.", { type: "success" })
        onDone()
        router.refresh()
      } else {
        setMessage({ ok: false, text: result.error })
        toast(result.error, { type: "error" })
      }
    })
  }

  return (
    <div className="rounded-xl border border-border bg-card card-elevated overflow-hidden">
      <div className="px-5 py-4 border-b border-border flex items-center justify-between">
        <h2 className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
          {initial ? "Edit account" : "Add account"}
        </h2>
        <button onClick={onDone} className="text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors">
          Close
        </button>
      </div>

      <div className="p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelCls} htmlFor="rt-provider">Provider / account name</label>
            <input id="rt-provider" className={inputCls} value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="Sun Life HK MPF" disabled={!!initial} />
          </div>
          <div>
            <label className={labelCls} htmlFor="rt-jurisdiction">Jurisdiction</label>
            <select id="rt-jurisdiction" className={inputCls} value={jurisdiction} onChange={(e) => jurisdictionChanged(e.target.value)}>
              <option value="HK">Hong Kong (MPF)</option>
              <option value="AU">Australia (super)</option>
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="rt-balance">Balance ({currency})</label>
            <input id="rt-balance" className={inputCls} type="number" step="0.01" value={balance} onChange={(e) => setBalance(e.target.value)} placeholder="0.00" />
          </div>
          <div>
            <label className={labelCls} htmlFor="rt-asof">Confirmed as of</label>
            <input id="rt-asof" className={inputCls} type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className={labelCls} htmlFor="rt-note">Note (optional)</label>
            <input id="rt-note" className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. checked via provider app" />
          </div>
        </div>

        {message && !message.ok && <p className="text-xs text-danger">{message.text}</p>}

        <button
          onClick={submit}
          disabled={pending || !provider || !balance}
          className="inline-flex items-center gap-2 rounded-lg bg-primary text-primary-foreground px-4 py-2.5 text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
        >
          {pending ? "Saving…" : initial ? "Save changes" : "Add account"}
        </button>
      </div>
    </div>
  )
}
