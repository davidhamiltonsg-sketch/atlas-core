"use client"

import { useEffect, useState, useRef, useTransition } from "react"
import { createPortal } from "react-dom"
import { X, Upload, Pencil, Check, AlertCircle, Loader2, Camera, RefreshCw, ArrowUpCircle, MinusCircle, TrendingUp, Info, ShieldAlert } from "lucide-react"
import { updateHoldingsManually, extractFromScreenshot, applyExtractedHoldings, type NeedsConfirmationRow } from "@/app/portfolio/actions"
import { isInScope } from "@/lib/approved-alternatives"
import { formatFlexDate } from "@/lib/ibkr-flex"

interface Holding {
  id: string
  ticker: string
  name: string
  latestUnits: number
  latestPrice: number
}

interface ExtractedRow {
  ticker: string
  units: number
  // Optional: the vision extractor's prompt treats value (an OCR-read account-value column,
  // in the account's OWN base currency) as authoritative and price as a secondary figure it
  // sometimes omits.
  price?: number
  value: number
  // The currency "value" is denominated in, e.g. "SGD" or "USD" — read from the screenshot,
  // never assumed. The server converts through this; treating value as already-SGD when the
  // account's own base currency is USD was the bug that made Atlas show a raw USD figure.
  currency?: string
  // Total cost basis as shown in the statement's cost-basis column, in the SAME currency
  // as "value" (a positions table shows both in the position's own trading currency).
  // Optional: omitted when the column isn't visible or fully legible. Shown in the preview
  // so the owner confirms it before it is saved; absent leaves any existing cost basis
  // untouched on the server.
  costBasis?: number
}

interface IBKRPosition {
  symbol: string
  units: number
  markPrice: number
  positionValue: number
  currency: string
  holdingId: string | null
  matched: boolean
  prevUnits: number | null
  prevPrice: number | null
}

/** A holding the account no longer carries — funded here, absent from the broker's report. */
interface IBKRClosing {
  id: string
  ticker: string
  units: number
}

interface IBKRExecution {
  tradeID: string
  symbol: string
  buySell: "BUY" | "SELL"
  quantity: number
  price: number
  fxRate: number
  tradeDate: string
  alreadyImported: boolean
  holdingKnown: boolean
}

interface IBKRDividend {
  transactionID: string
  symbol: string
  amount: number
  payDate: string
  description: string
  holdingId: string | null
  alreadyImported: boolean
  holdingKnown: boolean
}

interface IBKRLedgerEntry {
  externalId: string
  category: string
  symbol: string
  amount: number
  currency: string
  amountBase: number | null
  fxRate: number | null
  date: string
  description: string
  rawType: string
}

interface UpdatePortfolioModalProps {
  holdings: Holding[]
  onClose: () => void
  defaultMode?: "choose" | "manual" | "screenshot" | "ibkr"
  /** SBR has no IBKR account wired to this app at all — it updates from manual entry or an
   *  uploaded screenshot only (see lib/ibkr-config.ts's ibkrCredentialsFor). Hides the IBKR
   *  choose-tile and refuses to enter "ibkr" mode even if defaultMode is somehow set to it. */
  disableIbkr?: boolean
}

const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function UpdatePortfolioModal({ holdings, onClose, defaultMode = "choose", disableIbkr = false }: UpdatePortfolioModalProps) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<"choose" | "manual" | "screenshot" | "ibkr">(disableIbkr && defaultMode === "ibkr" ? "choose" : defaultMode)

  // Mobile keyboard fix: the on-screen keyboard shrinks the VISUAL viewport, but the CSS
  // `dvh` unit the dialog's max-height falls back to doesn't reliably track that shrink on
  // every mobile browser — so a centred, height-capped dialog could compute itself taller
  // than what's actually visible once the keyboard is up (this form is nothing but number
  // inputs), pushing the footer's Save button below the fold with no way to scroll to it.
  // window.visualViewport DOES track the keyboard, so use it to cap the dialog live.
  const [viewportHeight, setViewportHeight] = useState<number | null>(null)
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null
    if (!vv) return
    const update = () => setViewportHeight(vv.height)
    update()
    vv.addEventListener("resize", update)
    vv.addEventListener("scroll", update)
    return () => {
      vv.removeEventListener("resize", update)
      vv.removeEventListener("scroll", update)
    }
  }, [])

  // Manual state
  const [manualValues, setManualValues] = useState<Record<string, { units: string; price: string }>>(
    Object.fromEntries(holdings.map((h) => [h.id, { units: String(h.latestUnits), price: String(h.latestPrice) }]))
  )
  // One currency for the whole batch — matching how someone actually fills this in (typing
  // numbers off a single broker screen at a time). Explicit and owner-set rather than assumed:
  // an unstated default here (previously always USD) silently mis-converted anything typed for
  // an SGD-native holding (SBR's A35) or a EUR-native one (SBR's DBMFE).
  const [manualCurrency, setManualCurrency] = useState<"USD" | "SGD" | "EUR">("USD")

  // Screenshot state
  const [screenshotState, setScreenshotState] = useState<"idle" | "processing" | "preview" | "flagged" | "error">("idle")
  const [extractedRows, setExtractedRows] = useState<ExtractedRow[]>([])
  const [flaggedRows, setFlaggedRows] = useState<NeedsConfirmationRow[]>([])
  const [totalMismatch, setTotalMismatch] = useState<{ currentTotal: number; proposedTotal: number } | null>(null)
  const [extractError, setExtractError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // IBKR state — positions (required half of the closing refresh)
  const [ibkrState, setIbkrState] = useState<"idle" | "fetching" | "preview" | "error">("idle")
  const [ibkrPositions, setIbkrPositions] = useState<IBKRPosition[]>([])
  const [ibkrClosing, setIbkrClosing] = useState<IBKRClosing[]>([])
  const [ibkrError, setIbkrError] = useState<string | null>(null)
  const [ibkrMeta, setIbkrMeta] = useState<{ accountId: string; reportDate: string } | null>(null)

  // IBKR state — activity (trades/dividends/cash). Optional half: if this fails or isn't
  // configured, positions can still be reviewed and saved on their own.
  const [activityState, setActivityState] = useState<"idle" | "loaded" | "unavailable">("idle")
  const [activityError, setActivityError] = useState<string | null>(null)
  const [executions, setExecutions] = useState<IBKRExecution[]>([])
  const [dividends, setDividends] = useState<IBKRDividend[]>([])
  const [ledger, setLedger] = useState<IBKRLedgerEntry[]>([])
  const [selectedTrades, setSelectedTrades] = useState<Set<string>>(new Set())
  const [selectedDivs, setSelectedDivs] = useState<Set<string>>(new Set())
  const [behaviourAcknowledged, setBehaviourAcknowledged] = useState(false)
  const [saveSummary, setSaveSummary] = useState<{ positions: number; closed: number; trades: number; dividends: number; ledger: number } | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  const [isPending, startTransition] = useTransition()
  const [saved, setSaved] = useState(false)

  // Opening straight into "ibkr" mode (defaultMode="ibkr", skipping the choose screen) has
  // nothing to fetch it automatically the way the choose-screen's card onClick does — kick
  // it off here instead. Guarded on ibkrState==="idle" so it fires once on mount and never
  // re-fires from the choose-screen path (which already sets ibkrState past "idle" in the
  // same synchronous click handler before this effect re-evaluates).
  useEffect(() => {
    if (!disableIbkr && mode === "ibkr" && ibkrState === "idle") handleIBKRSync()
  }, [disableIbkr, mode, ibkrState])

  useEffect(() => {
    closeRef.current?.focus()

    // Lock body scroll behind the modal while it's open, restoring whatever was there before.
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { onClose(); return }
      if (event.key !== "Tab") return
      // Focus trap: keep Tab/Shift+Tab cycling within the dialog instead of escaping to the page behind it.
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      if (!focusable || focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("keydown", onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [onClose])

  // ── Manual ────────────────────────────────────────────────────────────────

  function handleManualChange(holdingId: string, field: "units" | "price", value: string) {
    setManualValues((prev) => ({ ...prev, [holdingId]: { ...prev[holdingId], [field]: value } }))
  }

  function handleSaveManual() {
    // ZERO UNITS IS A REAL ANSWER — it is how you say "I sold this". The filter this replaces
    // required units > 0, so a sold position was unexpressible here (and in the row editor, and
    // in the screenshot import); the only path in the app that accepted a zero was the
    // owner-only data-correction panel, which is a tool for fixing mistakes, not for recording
    // an ordinary sale.
    //
    // But `parseFloat("") || 0` turns a CLEARED field into 0 too, and a blank must never zero a
    // position — which is the reason the old filter was written that way. So the test moves off
    // the parsed number and onto the raw string: an empty box is skipped, a typed 0 is honoured.
    // Price is still required, because a row needs a price to be valued at all.
    const updates = holdings.map((h) => {
      const v = manualValues[h.id]
      return { holdingId: h.id, unitsRaw: v.units, units: parseFloat(v.units), price: parseFloat(v.price) || 0 }
    })
      .filter((u) => u.unitsRaw.trim() !== "" && Number.isFinite(u.units) && u.units >= 0 && u.price > 0)
      .map(({ holdingId, units, price }) => ({ holdingId, units, price, currency: manualCurrency }))

    startTransition(async () => {
      await updateHoldingsManually(updates)
      setSaved(true)
      setTimeout(() => { setSaved(false); onClose() }, 1200)
    })
  }

  // ── Screenshot ────────────────────────────────────────────────────────────

  // Downscale a screenshot in the browser before sending it to the server action. Phone
  // screenshots are multiple MB; a Server Action request body is capped (~1MB by default), so an
  // un-resized image is rejected BEFORE the action runs — which previously left the modal stuck
  // on "Analysing…" forever. Resizing to a ~1600px JPEG keeps the payload well under the limit
  // and speeds up the vision call.
  async function downscaleScreenshot(file: File, maxEdge = 1600, quality = 0.8): Promise<{ base64: string; mime: string }> {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(r.result as string)
      r.onerror = () => reject(new Error("Could not read the image file"))
      r.readAsDataURL(file)
    })
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error("Could not decode the image"))
      i.src = dataUrl
    })
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height))
    const ctx = scale < 1 ? document.createElement("canvas").getContext("2d") : null
    if (!ctx) return { base64: dataUrl.split(",")[1], mime: file.type } // already small enough
    ctx.canvas.width = Math.round(img.width * scale)
    ctx.canvas.height = Math.round(img.height * scale)
    ctx.drawImage(img, 0, 0, ctx.canvas.width, ctx.canvas.height)
    return { base64: ctx.canvas.toDataURL("image/jpeg", quality).split(",")[1], mime: "image/jpeg" }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setScreenshotState("processing")
    setExtractError(null)
    // try/catch so a failed action (oversized body, timeout, network) surfaces an error instead of
    // leaving the spinner stuck forever — the previous code awaited inside reader.onload with no catch.
    try {
      let base64: string, mime: string
      if (file.type === "application/pdf") {
        // PDFs go through unmodified (no canvas downscale) — cap the size so the base64 body
        // stays inside the server-action limit (next.config: 8mb).
        if (file.size > 4 * 1024 * 1024) {
          throw new Error("This PDF is larger than 4 MB — export a shorter statement (positions section only) or use a screenshot instead.")
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const r = new FileReader()
          r.onload = () => resolve(r.result as string)
          r.onerror = () => reject(new Error("Could not read the PDF file"))
          r.readAsDataURL(file)
        })
        base64 = dataUrl.split(",")[1]
        mime = "application/pdf"
      } else {
        ;({ base64, mime } = await downscaleScreenshot(file))
      }
      // Single-object payload on purpose: bare string args count toward the flight decoder's
      // 1M array-slot budget and a base64 PDF exceeds it (see extractFromScreenshot).
      const result = await extractFromScreenshot({ imageBase64: base64, mimeType: mime })
      if (result.success) {
        setExtractedRows(result.data)
        setScreenshotState("preview")
      } else {
        setExtractError(result.error)
        setScreenshotState("error")
      }
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : "Could not process the screenshot — try again or use Manual entry.")
      setScreenshotState("error")
    }
  }

  function handleConfirmScreenshot() {
    // Safe rows apply immediately; anything the server judges suspicious (unknown ticker,
    // >5× unit jump, >3× portfolio swing, or a row it can't read at all) comes back as
    // needsConfirmation and is shown for an explicit second confirmation — misread
    // screenshots can no longer mint phantom positions or silently overwrite governed rows.
    // value is the authoritative field the extractor's own prompt asks for (an OCR-read
    // account-value column, in the account's own base currency) — price is a secondary
    // figure the model sometimes omits. A row with a real value and no price is still a real
    // position, not something to drop silently. currency MUST be forwarded: the server
    // converts value through it rather than assuming SGD (an account run in USD would
    // otherwise have its raw USD total stored and displayed as if it were SGD).
    // Every extracted row with a ticker is sent — filtering out units<=0/value<=0 HERE, before
    // the server ever saw the row, was the actual bug: a real holding whose units or value
    // misread as blank/zero would vanish with no error and no needsConfirmation entry. The
    // server now flags those instead of this client silently dropping them (see actions.ts).
    const rows = extractedRows
      .filter((r) => r.ticker && r.ticker.trim())
      .map((r) => ({ ticker: r.ticker, units: r.units, price: r.price, value: r.value, currency: r.currency, costBasis: r.costBasis }))

    startTransition(async () => {
      const result = await applyExtractedHoldings(rows)
      if (result.needsConfirmation.length > 0) {
        setFlaggedRows(result.needsConfirmation)
        setTotalMismatch(result.totalMismatch ?? null)
        setScreenshotState("flagged")
        return
      }
      setSaved(true)
      setTimeout(() => { setSaved(false); onClose() }, 1200)
    })
  }

  function handleConfirmFlagged() {
    // Rows with no readable units/value write nothing even with confirmed:true — there is no
    // number to write — so they are excluded here rather than resent behind a "saved" message
    // that would otherwise silently lie about them being imported.
    const writable = flaggedRows.filter((r) => !r.unreadable)
    startTransition(async () => {
      if (writable.length > 0) {
        await applyExtractedHoldings(
          writable.map((r) => ({ ticker: r.ticker, units: r.units, price: r.price, value: r.value, currency: r.currency, costBasis: r.costBasis })),
          { confirmed: true },
        )
      }
      setFlaggedRows([])
      setTotalMismatch(null)
      setSaved(true)
      setTimeout(() => { setSaved(false); onClose() }, 1200)
    })
  }

  // ── IBKR FLEX — "Closing Refresh": positions (units/price/cost basis) AND activity
  // (trades/dividends/cash/tax) fetched together, reviewed together, saved together. ──

  async function handleIBKRSync() {
    setIbkrState("fetching")
    setIbkrError(null)
    setActivityState("idle")
    setActivityError(null)
    setSaveSummary(null)
    setSaveError(null)

    const [posResult, actResult] = await Promise.all([
      fetch("/api/sync-ibkr", { method: "POST" })
        .then(async (res) => ({ ok: res.ok, data: await res.json() }))
        .catch(() => ({ ok: false, data: { error: "Network error — check your connection" } })),
      fetch("/api/sync-ibkr/activity", { method: "POST" })
        .then(async (res) => ({ ok: res.ok, data: await res.json() }))
        .catch(() => ({ ok: false, data: { error: "Network error — check your connection" } })),
    ])

    // Positions is the required half — without it there's nothing to review.
    if (!posResult.ok) {
      setIbkrError(posResult.data.error ?? "Failed to fetch from IBKR")
      setIbkrState("error")
      return
    }
    setIbkrPositions(posResult.data.positions)
    setIbkrClosing(posResult.data.closing ?? [])
    setIbkrMeta({ accountId: posResult.data.accountId, reportDate: posResult.data.reportDate })
    setIbkrState("preview")

    // Activity is optional — not configured or transiently unavailable never blocks positions.
    if (!actResult.ok) {
      setActivityError(actResult.data.error ?? "Failed to fetch activity from IBKR")
      setActivityState("unavailable")
      return
    }
    setExecutions(actResult.data.executions)
    setDividends(actResult.data.dividends)
    setLedger(actResult.data.ledger ?? [])
    setSelectedTrades(new Set(
      (actResult.data.executions as IBKRExecution[]).filter((e) => !e.alreadyImported).map((e) => e.tradeID)
    ))
    setSelectedDivs(new Set(
      (actResult.data.dividends as IBKRDividend[]).filter((d) => !d.alreadyImported).map((d) => d.transactionID)
    ))
    setActivityState("loaded")
  }

  const hasSells = executions.some((e) => selectedTrades.has(e.tradeID) && e.buySell === "SELL")
  const canConfirmIBKR = ibkrPositions.length > 0 && (!hasSells || behaviourAcknowledged)

  function handleConfirmIBKR() {
    // Send ALL positions — matched ones update in place, new tickers (e.g. IBIT) are created.
    // Positions already carry IBKR's own reported cost basis/unrealised P&L, so saving them
    // reflects the true post-trade state directly — no separate "go update units manually"
    // reconciliation step needed once activity is imported alongside.
    startTransition(async () => {
      setSaveError(null)
      const posRes = await fetch("/api/sync-ibkr", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          positions: ibkrPositions.map((p) => ({
            holdingId:     p.holdingId,
            symbol:        p.symbol,
            units:         p.units,
            markPrice:     p.markPrice,
            positionValue: p.positionValue,
          })),
        }),
      })
      if (!posRes.ok) {
        const d = await posRes.json().catch(() => ({}))
        setSaveError(d.error ?? "Failed to save positions")
        return
      }
      const posData = await posRes.json()

      let actSummary = { trades: 0, dividends: 0, ledger: 0 }
      const tradesToImport = executions.filter((e) => selectedTrades.has(e.tradeID))
      const divsToImport = dividends.filter((d) => selectedDivs.has(d.transactionID))
      if (activityState === "loaded" && (tradesToImport.length > 0 || divsToImport.length > 0 || ledger.length > 0)) {
        const actRes = await fetch("/api/sync-ibkr/activity", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ executions: tradesToImport, dividends: divsToImport, ledger }),
        })
        // Positions are already saved at this point — an activity failure here is surfaced
        // as a partial result, not rolled back or blocked.
        if (actRes.ok) {
          const actData = await actRes.json()
          actSummary = { trades: actData.tradesImported, dividends: actData.dividendsImported, ledger: actData.ledgerImported ?? 0 }
        } else {
          const d = await actRes.json().catch(() => ({}))
          setActivityError(d.error ?? "Positions saved, but activity import failed")
        }
      }

      setSaveSummary({ positions: posData.updated ?? ibkrPositions.length, closed: posData.closed ?? 0, ...actSummary })
      setSaved(true)
      setTimeout(() => { setSaved(false); onClose() }, 2400)
    })
  }

  // ── Render ────────────────────────────────────────────────────────────────

  // Portal straight to document.body: this dialog is opened from buttons nested inside
  // `bg-card`-classed panels, and `.atlas-shell main .bg-card` carries a permanent
  // `backdrop-filter` (app/globals.css) — any CSS filter/transform/backdrop-filter on an
  // ancestor creates a new containing block for `position: fixed` descendants, so without
  // a portal this dialog's "fixed inset-0" was being sized against that small card's box
  // instead of the real viewport, clipping it and leaving the Save button unreachable.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-portfolio-title"
        style={viewportHeight ? { maxHeight: `${viewportHeight - 16}px` } : undefined}
        className="relative z-10 flex max-h-[calc(100dvh-16px)] w-full max-w-lg flex-col overflow-hidden rounded-[14px] border border-border bg-card shadow-sm"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-border">
          <div>
            <h2 id="update-portfolio-title" className="text-sm font-semibold">Update Portfolio Values</h2>
            <p className="text-xs text-muted-foreground mt-0.5">{disableIbkr ? "Upload a screenshot, or enter manually" : "Closing refresh from IBKR, or enter manually"}</p>
          </div>
          <button ref={closeRef} onClick={onClose} aria-label="Close portfolio update" className="flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent transition-colors">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">

          {/* Mode choose */}
          {mode === "choose" && (
            <div className={`grid ${disableIbkr ? "grid-cols-2" : "grid-cols-3"} gap-3`}>
              {/* IBKR Sync — never offered for SBR, which has no IBKR account wired to this
                  app (see disableIbkr / lib/ibkr-config.ts) */}
              {!disableIbkr && (
                <button
                  onClick={() => { setMode("ibkr"); handleIBKRSync() }}
                  className="flex flex-col items-center gap-3 rounded-xl border border-[var(--deck-accent)]/30 bg-[var(--deck-accent)]/[0.06] p-4 hover:bg-[var(--deck-accent)]/10 transition-colors text-left group"
                >
                  <div className="h-10 w-10 rounded-xl bg-[var(--deck-accent)] dark:bg-[var(--deck-accent)]/15 flex items-center justify-center group-hover:bg-[var(--deck-accent)] dark:group-hover:bg-[var(--deck-accent)]/25 transition-colors">
                    <RefreshCw className="h-5 w-5 text-[var(--deck-accent)] dark:text-[var(--deck-accent)]" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold">Closing Refresh</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Positions, cost basis, trades, dividends &amp; cash from IBKR</p>
                  </div>
                </button>
              )}

              {/* Manual */}
              <button
                onClick={() => setMode("manual")}
                className="flex flex-col items-center gap-3 rounded-xl border border-border p-4 hover:bg-accent/50 transition-colors text-left group"
              >
                <div className="h-10 w-10 rounded-xl bg-muted flex items-center justify-center group-hover:bg-accent transition-colors">
                  <Pencil className="h-5 w-5 text-muted-foreground group-hover:text-foreground" />
                </div>
                <div>
                  <p className="text-sm font-semibold">Manual</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Enter units and price</p>
                </div>
              </button>

              {/* Screenshot */}
              <button
                onClick={() => setMode("screenshot")}
                className="flex flex-col items-center gap-3 rounded-xl border border-border p-4 hover:bg-accent/50 transition-colors text-left group"
              >
                <div className="h-10 w-10 rounded-xl bg-muted flex items-center justify-center group-hover:bg-accent transition-colors">
                  <Camera className="h-5 w-5 text-muted-foreground group-hover:text-foreground" />
                </div>
                <div>
                  <p className="text-sm font-semibold">Screenshot</p>
                  <p className="text-xs text-muted-foreground mt-0.5">AI reads IBKR screenshot</p>
                </div>
              </button>
            </div>
          )}

          {/* IBKR mode */}
          {mode === "ibkr" && (
            <div>
              {ibkrState === "fetching" && (
                <div className="flex flex-col items-center gap-3 py-10">
                  <RefreshCw className="h-8 w-8 text-[var(--deck-accent)] animate-spin" />
                  <p className="text-sm font-medium">Fetching from IBKR…</p>
                  <p className="text-xs text-muted-foreground">Generating FLEX report — usually takes 5–10 seconds</p>
                </div>
              )}

              {ibkrState === "error" && (
                <div className="rounded-xl bg-danger dark:bg-danger/10 border border-danger dark:border-danger/20 p-4">
                  <div className="flex items-start gap-2 mb-3">
                    <AlertCircle className="h-4 w-4 text-danger shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs font-semibold text-danger dark:text-danger">IBKR sync failed</p>
                      <p className="text-xs text-danger mt-0.5">{ibkrError}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => { setIbkrState("idle"); handleIBKRSync() }}
                    className="text-xs text-danger dark:text-danger underline"
                  >
                    Retry
                  </button>
                </div>
              )}

              {ibkrState === "preview" && (
                <div>
                  {ibkrMeta && (
                    <div className="flex items-center justify-between mb-3">
                      <p className="text-xs font-medium text-muted-foreground">
                        Review positions — report date: <span className="text-foreground">{ibkrMeta.reportDate}</span>
                      </p>
                      <span className="text-[11px] text-muted-foreground">{ibkrMeta.accountId}</span>
                    </div>
                  )}
                  <div className="space-y-2 mb-1">
                    {ibkrPositions.map((pos) => {
                      const offScope = !isInScope(pos.symbol)
                      return (
                      <div
                        key={pos.symbol}
                        className={`flex items-center justify-between rounded-lg px-3 py-2.5 border ${
                          pos.matched
                            ? "bg-success dark:bg-success/10 border-success dark:border-success/20"
                            : "bg-[var(--deck-accent)] dark:bg-[var(--deck-accent)]/[0.08] border-[var(--deck-accent)] dark:border-[var(--deck-accent)]/20"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          {pos.matched
                            ? <Check className="h-3.5 w-3.5 text-success" />
                            : <ArrowUpCircle className="h-3.5 w-3.5 text-[var(--deck-accent)]" />
                          }
                          <span className="text-xs font-bold">{pos.symbol}</span>
                          {!pos.matched && <span className="text-[11px] text-[var(--deck-accent)]">new — will be added</span>}
                          {offScope && <span className="text-[11px] text-warning dark:text-warning font-semibold">not in plan</span>}
                        </div>
                        <div className="text-right">
                          <span className="text-xs font-semibold tabular-nums">
                            S${pos.positionValue.toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                          <span className="text-[11px] text-muted-foreground ml-2 tabular-nums">
                            {pos.units} × {pos.units > 0 && pos.positionValue > 0 ? `S$${(pos.positionValue / pos.units).toFixed(2)}` : `${pos.markPrice.toFixed(2)} (fund ccy)`}
                          </span>
                          {pos.prevUnits !== null && pos.prevUnits !== pos.units && (
                            <span className="ml-2 text-[11px] text-warning">
                              was {pos.prevUnits}u
                            </span>
                          )}
                        </div>
                      </div>
                      )
                    })}
                  </div>
                  {ibkrPositions.length === 0 && (
                    <p className="text-xs text-muted-foreground text-center py-2">
                      No open positions returned by IBKR.
                    </p>
                  )}

                  {/* Sold at the broker. The report lists OPEN positions, so a funded row it
                      doesn't mention has been closed — showing it here is what makes a sale
                      visible before it is written, rather than a row that quietly never
                      updates again. */}
                  {ibkrClosing.length > 0 && (
                    <div className="mt-4">
                      <h3 className="text-xs font-bold uppercase tracking-widest text-muted-foreground mb-2">
                        No longer held ({ibkrClosing.length})
                      </h3>
                      <div className="space-y-2">
                        {ibkrClosing.map((row) => (
                          <div key={row.id} className="flex items-center justify-between rounded-lg border border-warning dark:border-warning/20 bg-warning/60 dark:bg-warning/[0.06] px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <MinusCircle className="h-3.5 w-3.5 text-warning shrink-0" />
                              <span className="text-xs font-bold">{row.ticker}</span>
                              <span className="text-[11px] text-warning dark:text-warning">not in this report — will be closed</span>
                            </div>
                            <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                              {row.units.toLocaleString("en-SG")} u → 0
                            </span>
                          </div>
                        ))}
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1.5">
                        IBKR reports open positions only, so a holding it omits has been sold. The row and its history stay in the ledger at zero.
                      </p>
                    </div>
                  )}

                  {/* Activity — optional half of the closing refresh */}
                  {activityState === "unavailable" && (
                    <div className="mt-4 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2.5 flex items-start gap-2">
                      <Info className="h-3.5 w-3.5 text-warning shrink-0 mt-0.5" />
                      <div>
                        <p className="text-[11px] font-semibold text-warning dark:text-warning">Trades, dividends &amp; cash weren&apos;t pulled</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">{activityError} Positions above are still current and can be saved on their own.</p>
                      </div>
                    </div>
                  )}

                  {activityState === "loaded" && (
                    <div className="mt-5 space-y-6">
                      {/* Trades */}
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <h3 className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Trades ({executions.length})</h3>
                          {executions.some((e) => !e.alreadyImported) && (
                            <span className="text-[11px] text-[var(--deck-accent)] font-semibold">{executions.filter((e) => !e.alreadyImported).length} new</span>
                          )}
                        </div>
                        {executions.length === 0 ? (
                          <p className="text-xs text-muted-foreground py-1">No executions in this period.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {executions.map((e) => {
                              const isSelected = selectedTrades.has(e.tradeID)
                              const canSelect = !e.alreadyImported
                              return (
                                <span key={e.tradeID} className={`flex items-center gap-3 rounded-lg px-3 py-2 border transition-colors ${
                                  e.alreadyImported ? "border-border bg-muted/30 opacity-50 cursor-not-allowed"
                                    : isSelected ? "border-[var(--deck-accent)]/40 bg-[var(--deck-accent)]/[0.06] cursor-pointer"
                                    : "border-border bg-card cursor-pointer hover:bg-accent/30"
                                }`}>
                                  <input type="checkbox" checked={isSelected} disabled={!canSelect} className="shrink-0 accent-[var(--deck-accent)]"
                                    onChange={(ev) => setSelectedTrades((prev) => {
                                      const next = new Set(prev)
                                      if (ev.target.checked) next.add(e.tradeID); else next.delete(e.tradeID)
                                      return next
                                    })}
                                  />
                                  <ArrowUpCircle className={`h-3.5 w-3.5 shrink-0 ${e.buySell === "BUY" ? "text-success" : "text-danger"}`} />
                                  <div className="flex-1 min-w-0 flex items-center gap-1.5">
                                    <span className={`text-xs font-bold ${e.buySell === "BUY" ? "text-success" : "text-danger"}`}>{e.buySell}</span>
                                    <span className="text-xs font-semibold">{e.symbol}</span>
                                    <span className="text-[11px] text-muted-foreground">{e.quantity} × ${e.price.toFixed(2)}</span>
                                    {!e.holdingKnown && <span className="text-[11px] text-[var(--deck-accent)] italic">new</span>}
                                  </div>
                                  <span className="text-[11px] text-muted-foreground shrink-0">{formatFlexDate(e.tradeDate)}</span>
                                  {e.alreadyImported && <span className="text-[11px] text-muted-foreground italic shrink-0">imported</span>}
                                </span>
                              )
                            })}
                          </div>
                        )}
                      </div>

                      {/* Dividends */}
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <h3 className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Dividends ({dividends.length})</h3>
                          {dividends.some((d) => !d.alreadyImported) && (
                            <span className="text-[11px] text-[var(--deck-accent)] font-semibold">{dividends.filter((d) => !d.alreadyImported).length} new</span>
                          )}
                        </div>
                        {dividends.length === 0 ? (
                          <p className="text-xs text-muted-foreground py-1">No dividends in this period.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {dividends.map((d) => {
                              const isSelected = selectedDivs.has(d.transactionID)
                              const canSelect = !d.alreadyImported
                              return (
                                <span key={d.transactionID} className={`flex items-center gap-3 rounded-lg px-3 py-2 border transition-colors ${
                                  d.alreadyImported ? "border-border bg-muted/30 opacity-50 cursor-not-allowed"
                                    : isSelected ? "border-success/40 bg-success/[0.04] cursor-pointer"
                                    : "border-border bg-card cursor-pointer hover:bg-accent/30"
                                }`}>
                                  <input type="checkbox" checked={isSelected} disabled={!canSelect} className="shrink-0 accent-[var(--deck-accent)]"
                                    onChange={(ev) => setSelectedDivs((prev) => {
                                      const next = new Set(prev)
                                      if (ev.target.checked) next.add(d.transactionID); else next.delete(d.transactionID)
                                      return next
                                    })}
                                  />
                                  <TrendingUp className="h-3.5 w-3.5 shrink-0 text-success" />
                                  <div className="flex-1 min-w-0 flex items-center gap-1.5">
                                    <span className="text-xs font-semibold">{d.symbol}</span>
                                    <span className="text-[11px] text-muted-foreground truncate">{d.description}</span>
                                  </div>
                                  <span className="text-[11px] tabular-nums font-semibold text-success shrink-0">
                                    +S${d.amount.toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                  {d.alreadyImported && <span className="text-[11px] text-muted-foreground italic shrink-0">imported</span>}
                                </span>
                              )
                            })}
                          </div>
                        )}
                      </div>

                      {/* Cash — deposits, withdrawals, fees, tax, interest, conversions */}
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-widest text-muted-foreground mb-2">Cash &amp; adjustments ({ledger.length})</h3>
                        {ledger.length === 0 ? (
                          <p className="text-xs text-muted-foreground py-1">No deposits, withdrawals, fees, tax, interest or conversions in this period.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {ledger.map((entry) => (
                              <div key={entry.externalId} className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2">
                                <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-bold text-muted-foreground shrink-0">{entry.category.replaceAll("_", " ")}</span>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-[11px] font-medium">{entry.description || entry.rawType}</p>
                                  <p className="text-[11px] text-muted-foreground">{entry.symbol || entry.currency} · {formatFlexDate(entry.date)}</p>
                                </div>
                                <span className={`text-[11px] font-semibold tabular-nums shrink-0 ${entry.amount >= 0 ? "text-success" : "text-danger"}`}>
                                  {entry.amount >= 0 ? "+" : ""}{entry.amount.toLocaleString("en-SG", { maximumFractionDigits: 2 })} {entry.currency}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Governance gate — required acknowledgment for SELL trades */}
                      {hasSells && (
                        <span className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning/5 px-4 py-3 cursor-pointer">
                          <input type="checkbox" checked={behaviourAcknowledged} onChange={(e) => setBehaviourAcknowledged(e.target.checked)} className="mt-0.5 shrink-0 accent-warning" />
                          <div className="flex items-start gap-1.5">
                            <ShieldAlert className="h-3.5 w-3.5 text-warning shrink-0 mt-0.5" />
                            <p className="text-[11px] text-warning dark:text-warning">
                              <span className="font-semibold">Governance gate:</span> I confirm this sale was reviewed against the investment policy, justified by the Behaviour Log, and does not constitute panic selling or speculation.
                            </p>
                          </div>
                        </span>
                      )}
                    </div>
                  )}

                  {activityError && activityState === "loaded" && (
                    <div className="mt-3 rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-[11px] text-danger dark:text-danger">
                      {activityError}
                    </div>
                  )}

                  {saveError && (
                    <div className="mt-3 rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-[11px] text-danger dark:text-danger">
                      {saveError}
                    </div>
                  )}

                  {saveSummary && (
                    <div className="mt-3 rounded-lg border border-success/40 bg-success/5 px-3 py-2.5 text-[11px] text-success dark:text-success">
                      Saved {saveSummary.positions} position{saveSummary.positions !== 1 ? "s" : ""}
                      {saveSummary.closed > 0 && ` · closed ${saveSummary.closed} no longer held`}
                      {(saveSummary.trades > 0 || saveSummary.dividends > 0 || saveSummary.ledger > 0) &&
                        ` · ${saveSummary.trades} trade${saveSummary.trades !== 1 ? "s" : ""}, ${saveSummary.dividends} dividend${saveSummary.dividends !== 1 ? "s" : ""}, ${saveSummary.ledger} cash entr${saveSummary.ledger === 1 ? "y" : "ies"}`}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Manual input */}
          {mode === "manual" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-[11px] font-medium text-muted-foreground">Prices below are in:</span>
                <div className="inline-flex rounded-lg border border-border p-0.5">
                  {(["SGD", "USD", "EUR"] as const).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setManualCurrency(c)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        manualCurrency === c ? "bg-[var(--deck-accent)] text-white" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_70px_70px] gap-2 px-1 text-[11px] font-medium text-muted-foreground sm:grid-cols-[1fr_90px_90px] sm:text-[11px]">
                <span>Holding</span>
                <span className="text-right">Units</span>
                <span className="text-right">Price ({manualCurrency})</span>
              </div>
              {holdings.map((h) => (
                <div key={h.id} className="grid grid-cols-[minmax(0,1fr)_70px_70px] items-center gap-2 sm:grid-cols-[1fr_90px_90px]">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold">{h.ticker}</span>
                    <span className="text-[11px] text-muted-foreground truncate hidden sm:block">{h.name}</span>
                  </div>
                  <input
                    type="number"
                    step="0.001"
                    value={manualValues[h.id]?.units ?? ""}
                    onChange={(e) => handleManualChange(h.id, "units", e.target.value)}
                    className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-right outline-none focus:ring-2 focus:ring-[var(--deck-accent)]/30 focus:border-[var(--deck-accent)] transition-all"
                  />
                  <input
                    type="number"
                    step="0.01"
                    value={manualValues[h.id]?.price ?? ""}
                    onChange={(e) => handleManualChange(h.id, "price", e.target.value)}
                    className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-right outline-none focus:ring-2 focus:ring-[var(--deck-accent)]/30 focus:border-[var(--deck-accent)] transition-all"
                  />
                </div>
              ))}
            </div>
          )}

          {/* Screenshot upload */}
          {mode === "screenshot" && (
            <div>
              {screenshotState === "idle" && (
                <div>
                  <input ref={fileInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleFileChange} />
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-border hover:border-[var(--deck-accent)] dark:hover:border-[var(--deck-accent)] py-10 transition-colors group"
                  >
                    <div className="h-12 w-12 rounded-xl bg-muted flex items-center justify-center group-hover:bg-[var(--deck-accent)] dark:group-hover:bg-[var(--deck-accent)]/10 transition-colors">
                      <Upload className="h-6 w-6 text-muted-foreground group-hover:text-[var(--deck-accent)] transition-colors" />
                    </div>
                    <div className="text-center">
                      <p className="text-sm font-medium">Click to upload screenshot</p>
                      <p className="text-xs text-muted-foreground mt-1">PNG, JPG, WEBP or PDF statement (max 4 MB) · Claude AI extracts the data</p>
                    </div>
                  </button>
                </div>
              )}

              {screenshotState === "processing" && (
                <div className="flex flex-col items-center gap-3 py-10">
                  <Loader2 className="h-8 w-8 text-[var(--deck-accent)] animate-spin" />
                  <p className="text-sm font-medium">Analysing screenshot…</p>
                  <p className="text-xs text-muted-foreground">Claude AI is extracting your holdings data</p>
                </div>
              )}

              {screenshotState === "error" && (
                <div className="rounded-xl bg-danger dark:bg-danger/10 border border-danger dark:border-danger/20 p-4">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 text-danger shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs font-semibold text-danger dark:text-danger">Extraction failed</p>
                      <p className="text-xs text-danger mt-0.5">{extractError}</p>
                    </div>
                  </div>
                  <button onClick={() => setScreenshotState("idle")} className="mt-3 text-xs text-danger dark:text-danger underline">
                    Try again
                  </button>
                </div>
              )}

              {screenshotState === "preview" && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-3">Extracted holdings — review before confirming. New tickers will be added automatically.</p>
                  <div className="space-y-2 mb-4">
                    {extractedRows.map((row) => {
                      const matched = holdings.find((h) => h.ticker === row.ticker)
                      const offScope = !isInScope(row.ticker)
                      // Cost basis shares the row's currency (same trading-currency column
                      // as value), so it takes the same label — never "S$" for a figure that
                      // hasn't been converted yet.
                      const currencyLabel = row.currency && row.currency.trim().toUpperCase() !== "SGD" ? `${row.currency.trim().toUpperCase()} ` : "S$"
                      return (
                        <div key={row.ticker} className={`flex items-center justify-between rounded-lg px-3 py-2 border ${matched ? "bg-success dark:bg-success/10 border-success dark:border-success/20" : "bg-[var(--deck-accent)] dark:bg-[var(--deck-accent)]/[0.08] border-[var(--deck-accent)] dark:border-[var(--deck-accent)]/20"}`}>
                          <div className="flex items-center gap-2">
                            {matched ? <Check className="h-3.5 w-3.5 text-success" /> : <ArrowUpCircle className="h-3.5 w-3.5 text-[var(--deck-accent)]" />}
                            <span className="text-xs font-bold">{row.ticker}</span>
                            {!matched && <span className="text-[11px] text-[var(--deck-accent)]">new — will be added</span>}
                            {offScope && <span className="text-[11px] text-warning dark:text-warning font-semibold">not in plan</span>}
                          </div>
                          <div className="text-right">
                            {/* row.value is still in ITS OWN currency here — conversion to SGD happens
                                server-side in applyExtractedHoldings. Labeling a USD (or other)
                                figure "S$" at this stage is exactly the bug this fixes: an account
                                whose IBKR base currency isn't SGD had its raw total shown as if it
                                already were. */}
                            <span className="text-xs font-semibold">
                              {currencyLabel}
                              {row.value.toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                            <span className="text-[11px] text-muted-foreground ml-2">{row.units} × {row.price && row.price > 0 ? row.price : row.units > 0 ? (row.value / row.units).toFixed(2) : "—"} (fund ccy)</span>
                            {row.costBasis != null && row.costBasis > 0 && (
                              <div className="text-[11px] text-muted-foreground">
                                Cost basis {currencyLabel}{row.costBasis.toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {screenshotState === "flagged" && (
                <div>
                  <div className="rounded-xl bg-warning dark:bg-warning/10 border border-warning dark:border-warning/30 p-4 mb-3">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-semibold text-warning dark:text-warning">These rows look wrong — nothing was written</p>
                        <p className="text-xs text-warning/80 dark:text-warning/80 mt-0.5">
                          {totalMismatch
                            ? `Applying this import would move the portfolio total from S$${totalMismatch.currentTotal.toLocaleString("en-SG")} to S$${totalMismatch.proposedTotal.toLocaleString("en-SG")} — that usually means one row below was misread, not that every row is wrong. Compare each "was → now" figure against your brokerage before confirming.`
                            : "Unknown tickers or very large jumps usually mean the screenshot was misread. Only confirm if the numbers match your brokerage exactly."}
                        </p>
                        {flaggedRows.some((r) => r.unreadable) && (
                          <p className="text-xs text-danger/90 dark:text-danger/90 mt-1">
                            Rows marked in red were recognised but had no readable unit count or value — those will not be written even if you confirm below. Add them with Manual entry instead.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2 mb-1">
                    {flaggedRows.map((row) => (
                      <div key={row.ticker} className={`rounded-lg border px-3 py-2 ${row.unreadable ? "border-danger dark:border-danger/20 bg-danger/60 dark:bg-danger/[0.06]" : "border-warning dark:border-warning/20 bg-warning/60 dark:bg-warning/[0.06]"}`}>
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold">{row.ticker}</span>
                          {row.unreadable ? (
                            <span className="text-[11px] text-danger dark:text-danger font-semibold">not included below</span>
                          ) : (
                            <span className="text-[11px] text-muted-foreground tabular-nums">{row.units} × {row.price && row.price > 0 ? row.price : row.units > 0 ? (row.value / row.units).toFixed(2) : "—"} (fund ccy)</span>
                          )}
                        </div>
                        <p className={`text-[11px] mt-0.5 ${row.unreadable ? "text-danger dark:text-danger" : "text-warning dark:text-warning"}`}>{row.reason}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <button
            onClick={() => {
              if (mode !== "choose") { setMode("choose"); setIbkrState("idle") }
              else onClose()
            }}
            className="text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            {mode !== "choose" ? "← Back" : "Cancel"}
          </button>

          <div className="flex items-center gap-2">
            {saved && (
              <div className="flex items-center gap-1.5 text-success text-xs font-medium">
                <Check className="h-3.5 w-3.5" />
                Saved
              </div>
            )}

            {mode === "ibkr" && ibkrState === "preview" && ibkrPositions.length > 0 && !saveSummary && (
              <button
                onClick={handleConfirmIBKR}
                disabled={isPending || saved || !canConfirmIBKR}
                className="flex items-center gap-1.5 rounded-lg bg-[var(--deck-accent)] hover:bg-[var(--deck-accent)] disabled:opacity-60 text-white text-xs font-semibold px-4 py-2 transition-colors"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                Save Closing Refresh
                {(() => {
                  const activityCount = selectedTrades.size + selectedDivs.size + ledger.length
                  return activityCount > 0
                    ? ` (${ibkrPositions.length} + ${activityCount})`
                    : ` (${ibkrPositions.length})`
                })()}
              </button>
            )}

            {mode === "manual" && (
              <button
                onClick={handleSaveManual}
                disabled={isPending || saved}
                className="flex items-center gap-1.5 rounded-lg bg-[var(--deck-accent)] hover:bg-[var(--deck-accent)] disabled:opacity-60 text-white text-xs font-semibold px-4 py-2 transition-colors"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                Save Values
              </button>
            )}

            {mode === "screenshot" && screenshotState === "flagged" && (() => {
              const writableCount = flaggedRows.filter((r) => !r.unreadable).length
              return (
                <button
                  onClick={handleConfirmFlagged}
                  disabled={isPending || saved || writableCount === 0}
                  className="flex items-center gap-1.5 rounded-lg bg-warning hover:bg-warning disabled:opacity-60 text-white text-xs font-semibold px-4 py-2 transition-colors"
                >
                  {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlertCircle className="h-3.5 w-3.5" />}
                  {writableCount > 0
                    ? `Import ${writableCount} flagged row${writableCount !== 1 ? "s" : ""} anyway`
                    : "Nothing importable — enter manually"}
                </button>
              )
            })()}

            {mode === "screenshot" && screenshotState === "preview" && (
              <button
                onClick={handleConfirmScreenshot}
                disabled={isPending || saved || extractedRows.filter((r) => r.ticker && r.ticker.trim()).length === 0}
                className="flex items-center gap-1.5 rounded-lg bg-[var(--deck-accent)] hover:bg-[var(--deck-accent)] disabled:opacity-60 text-white text-xs font-semibold px-4 py-2 transition-colors"
              >
                {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                Confirm & Save
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
