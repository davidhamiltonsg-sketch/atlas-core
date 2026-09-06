"use client"

import { Badge } from "@/components/ui/badge"
import { bitcoinCycleCaps, type BitcoinCyclePhase } from "@/lib/bitcoin-cycle"
import type { SleeveScope } from "@/lib/instrument-identity"

export type { BitcoinCyclePhase }

interface BitcoinCycleBadgeProps {
  phase: BitcoinCyclePhase
  // The two constitutions carry different caps (Atlas 12/10/8, SBR 10/8/6) — this badge
  // is rendered on both dashboards, so it must read its own book's cap rather than a
  // constant baked in at module load. Confirmed live: the SBR dashboard was showing
  // Atlas's 10% "normal" cap instead of SBR's real 8%.
  scope: SleeveScope
}

function phaseConfig(scope: SleeveScope): Record<BitcoinCyclePhase, { label: string; description: string; bgColor: string }> {
  const caps = bitcoinCycleCaps(scope)
  return {
    "post-halving-bull": {
      label: "Post-Halving Bull",
      description: `12–24 months post-halving. ${caps["post-halving-bull"]}% cap.`,
      bgColor: "bg-emerald-50 border-emerald-200",
    },
    normal: {
      label: "Normal",
      description: `No active halving catalyst. ${caps.normal}% cap.`,
      bgColor: "bg-blue-50 border-blue-200",
    },
    bear: {
      label: "Bear / Risk-Off",
      description: `Drawdown >50% from the post-halving cycle high. ${caps.bear}% cap (defensive).`,
      bgColor: "bg-amber-50 border-amber-200",
    },
  }
}

export function BitcoinCycleBadge({ phase, scope }: BitcoinCycleBadgeProps) {
  const config = phaseConfig(scope)[phase]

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

