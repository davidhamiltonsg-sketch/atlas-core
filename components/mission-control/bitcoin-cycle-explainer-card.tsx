import {
  getBitcoinCyclePhase, bitcoinCycleCaps, btcDrawdownFromCycleHighPct, monthsSinceHalving,
  BTC_POST_HALVING_CYCLE_HIGH_USD, BTC_SPOT_REFERENCE_USD, BTC_CYCLE_REFERENCE_AS_OF, LAST_HALVING,
} from "@/lib/bitcoin-cycle"
import type { SleeveScope } from "@/lib/instrument-identity"

const C = {
  card: "var(--mc-card)", line: "var(--mc-line)", dim: "var(--mc-dim)",
  text: "var(--mc-text)", accent: "var(--mc-accent)",
} as const

const PHASE_LABEL: Record<string, string> = {
  "post-halving-bull": "Post-halving bull",
  normal: "Normal",
  bear: "Bear / risk-off",
}

/**
 * Explains WHY the Bitcoin sleeve's hard cap is what it is right now, instead of just showing
 * the number. The halving-cycle overlay (Article II / §5.3) flexes the cap by phase — this
 * card is the one place that shows the actual math (months since halving, drawdown from cycle
 * high) rather than asking the reader to trust a badge. Self-contained: reads only pure
 * functions of lib/bitcoin-cycle.ts's manually-maintained reference constants, no DB access.
 */
export function BitcoinCycleExplainerCard({ scope, mono }: { scope: SleeveScope; mono: string }) {
  const phase = getBitcoinCyclePhase()
  const caps = bitcoinCycleCaps(scope)
  const drawdown = btcDrawdownFromCycleHighPct()
  const months = monthsSinceHalving(new Date())
  const bearTriggered = drawdown <= -50
  const halvingLabel = LAST_HALVING.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
  const referenceNote = `Reference prices (cycle high $${BTC_POST_HALVING_CYCLE_HIGH_USD.toLocaleString()}, spot $${BTC_SPOT_REFERENCE_USD.toLocaleString()}) are manually maintained, last set ${BTC_CYCLE_REFERENCE_AS_OF}.`

  return (
    <section className="rounded-[14px] border p-4" style={{ background: C.card, borderColor: C.line }}>
      <p className={`${mono} text-[11px] tracking-wider`} style={{ color: C.dim }}>BITCOIN CYCLE — WHY THE CAP IS {caps[phase]}% RIGHT NOW</p>
      <h2 className="text-sm font-semibold mt-1" style={{ color: C.text }}>{PHASE_LABEL[phase]} phase</h2>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="rounded-lg border p-2" style={{ borderColor: C.line }}>
          <p className="text-[11px]" style={{ color: C.dim }}>Since halving</p>
          <p className={`${mono} mt-1 text-[11px]`} style={{ color: C.text }}>{months.toFixed(1)} months</p>
        </div>
        <div className="rounded-lg border p-2" style={{ borderColor: C.line }}>
          <p className="text-[11px]" style={{ color: C.dim }}>Drawdown from cycle high</p>
          <p className={`${mono} mt-1 text-[11px]`} style={{ color: bearTriggered ? C.accent : C.text }}>{drawdown.toFixed(1)}%</p>
        </div>
        <div className="rounded-lg border p-2" style={{ borderColor: C.line }}>
          <p className="text-[11px]" style={{ color: C.dim }}>This book&apos;s caps</p>
          <p className={`${mono} mt-1 text-[11px]`} style={{ color: C.text }}>{caps["post-halving-bull"]} / {caps.normal} / {caps.bear}%</p>
        </div>
      </div>

      <p className="mt-3 text-[11px] leading-relaxed" style={{ color: C.dim }}>
        Halved on {halvingLabel} — the cap runs {caps["post-halving-bull"]}% from month 12 to 24 post-halving,
        {" "}{caps.normal}% otherwise, and drops to {caps.bear}% on a real drawdown past 50% from the post-halving cycle high — whichever is more conservative wins on disagreement (Art. II).
        {bearTriggered && " That drawdown trigger is active right now, overriding the time-based phase."}
        {" "}{referenceNote}
      </p>
    </section>
  )
}
