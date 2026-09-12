"use client"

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

function phaseConfig(scope: SleeveScope): Record<BitcoinCyclePhase, { label: string; description: string; className: string }> {
  const caps = bitcoinCycleCaps(scope)
  return {
    "post-halving-bull": {
      label: "Post-Halving Bull",
      description: `12–24 months post-halving. ${caps["post-halving-bull"]}% cap.`,
      className: "is-bull",
    },
    normal: {
      label: "Normal",
      description: `No active halving catalyst. ${caps.normal}% cap.`,
      className: "is-normal",
    },
    bear: {
      label: "Bear / Risk-Off",
      description: `Drawdown >50% from the post-halving cycle high. ${caps.bear}% cap (defensive).`,
      className: "is-bear",
    },
  }
}

export function BitcoinCycleBadge({ phase, scope }: BitcoinCycleBadgeProps) {
  const config = phaseConfig(scope)[phase]

  return (
    <div className={`cycle-badge ${config.className}`}>
      <span className="dot" aria-hidden="true" />
      <div>
        <p>{config.label}</p>
        <p>{config.description}</p>
      </div>
    </div>
  )
}

