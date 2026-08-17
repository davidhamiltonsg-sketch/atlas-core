import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import { SBR_ASSET_EXPECTED_RETURNS } from "@/lib/sbr-forecast"

// ── Atlas Core derived constants ────────────────────────────────────────────

const atlasFundsWithTarget = ATLAS_SPEC.funds.filter(f => f.target > 0)

export const ATLAS_TARGET_HHI = atlasFundsWithTarget.reduce(
  (s, f) => s + (f.target / 100) ** 2, 0,
)
export const ATLAS_TARGET_HHI_PCT = ATLAS_TARGET_HHI * 100

export const ATLAS_HHI_THRESHOLDS = {
  onTarget: ATLAS_TARGET_HHI + 0.04,
  drifting: ATLAS_TARGET_HHI + 0.10,
  onTargetPct: ATLAS_TARGET_HHI_PCT + 4,
  driftingPct: ATLAS_TARGET_HHI_PCT + 10,
} as const

export function atlasConcentrationLabel(hhi: number): "On Target" | "Drifting" | "Concentrated" {
  if (hhi < ATLAS_HHI_THRESHOLDS.onTarget) return "On Target"
  if (hhi < ATLAS_HHI_THRESHOLDS.drifting) return "Drifting"
  return "Concentrated"
}

// ── SBR derived constants ───────────────────────────────────────────────────

export { SBR_ASSET_EXPECTED_RETURNS }
