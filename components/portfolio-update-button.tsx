"use client"

import { useState } from "react"
import { RefreshCw } from "lucide-react"
import { UpdatePortfolioModal } from "./update-portfolio-modal"

interface Holding {
  id: string
  ticker: string
  name: string
  latestUnits: number
  latestPrice: number
}

interface PortfolioUpdateButtonProps {
  holdings: Holding[]
  defaultMode?: "choose" | "manual" | "screenshot" | "ibkr"
  label?: string
  /** SBR has no IBKR account wired to this app — pass true to hide the IBKR option entirely. */
  disableIbkr?: boolean
}

export function PortfolioUpdateButton({ holdings, defaultMode = "choose", label = "Update Values", disableIbkr = false }: PortfolioUpdateButtonProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button onClick={() => setOpen(true)} className="deck-button-refresh">
        <RefreshCw className="h-3.5 w-3.5" />
        <span>{label}</span>
      </button>

      {open && (
        <UpdatePortfolioModal holdings={holdings} onClose={() => setOpen(false)} defaultMode={defaultMode} disableIbkr={disableIbkr} />
      )}
    </>
  )
}
