"use client"

import { Badge } from "@/components/ui/badge"
import { ATLAS_BITCOIN_CYCLE_HARD_CAP, type BitcoinCyclePhase } from "@/lib/bitcoin-cycle"

// The badge only ever renders on Atlas surfaces. Named explicitly rather than through a
// book-agnostic constant, because the two constitutions now carry different caps and a shared
// name would silently show SBR's ceiling on an Atlas page.
const BITCOIN_CYCLE_HARD_CAP = ATLAS_BITCOIN_CYCLE_HARD_CAP

export type { BitcoinCyclePhase }

interface BitcoinCycleBadgeProps {
  phase: BitcoinCyclePhase
}

const PHASE_CONFIG: Record<BitcoinCyclePhase, { label: string; description: string; bgColor: string }> = {
  "post-halving-bull": {
    label: "Post-Halving Bull",
    description: `12–24 months post-halving. ${BITCOIN_CYCLE_HARD_CAP["post-halving-bull"]}% cap.`,
    bgColor: "bg-emerald-50 border-emerald-200",
  },
  normal: {
    label: "Normal",
    description: `No active halving catalyst. ${BITCOIN_CYCLE_HARD_CAP.normal}% cap.`,
    bgColor: "bg-blue-50 border-blue-200",
  },
  bear: {
    label: "Bear / Risk-Off",
    description: `Drawdown >50% from the post-halving cycle high. ${BITCOIN_CYCLE_HARD_CAP.bear}% cap (defensive).`,
    bgColor: "bg-amber-50 border-amber-200",
  },
}

export function BitcoinCycleBadge({ phase }: BitcoinCycleBadgeProps) {
  const config = PHASE_CONFIG[phase]

  return (
    <div className={`px-3 py-2 rounded-md border ${config.bgColor}`}>
      <div className="flex items-center gap-2">
        <div className="flex-1">
          <p className="font-semibold text-sm">{config.label}</p>
          <p className="text-xs text-gray-600">{config.description}</p>
        </div>
      </div>
    </div>
  )
}

