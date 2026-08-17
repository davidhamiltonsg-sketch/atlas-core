// Article V (v11) — the drawdown behaviour protocol, as data the app can enforce.
// Tiers are drawdown from all-time high (negative percent). Each tier carries the
// constitution's MANDATED behaviour — behavioural guardrails, never sell triggers.
// Calibration notes reference the replayed real-data shocks recorded in Article IX
// (2022 rate-shock ~-30% weekly, COVID ~-33% weekly), so a modelled crisis landing
// in its expected band is presented as the plan working, not the plan failing.

export interface DrawdownTier {
  /** Tier activates once drawdown is at or below this threshold (e.g. -10). */
  thresholdPct: number
  label: string
  mandate: string
}

export const DRAWDOWN_TIERS: DrawdownTier[] = [
  {
    thresholdPct: -10,
    label: ">10% — Normal",
    mandate: "Continue the contribution engine (Article III) unchanged. No review needed.",
  },
  {
    thresholdPct: -20,
    label: ">20% — Reinforce, don't react",
    mandate: "Re-read Article II.I before considering any change. No discretionary sales.",
  },
  {
    thresholdPct: -30,
    label: ">30% — Reduce check frequency to monthly",
    mandate: "The deficit-routing rule is doing the buying, not judgement. A replayed 2022-style shock for this target lands at this line (Article IX) — expect it, do not treat it as new information.",
  },
  {
    thresholdPct: -40,
    label: ">40% — Monthly checks only; no sale is authorised",
    mandate: "Do not open the cockpit more than monthly. No sale is authorised at this depth absent a documented Article II.I broken-thesis finding.",
  },
]

/** The active tier for a drawdown (null when above -10% or unknown). */
export function drawdownTier(drawdownPct: number | null | undefined): DrawdownTier | null {
  if (drawdownPct == null || !(drawdownPct <= -10)) return null
  let active: DrawdownTier | null = null
  for (const tier of DRAWDOWN_TIERS) if (drawdownPct <= tier.thresholdPct) active = tier
  return active
}
