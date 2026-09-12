import { DIVERGENCES, divergenceState } from "@/lib/ratified/divergence"

const C = {
  card: "var(--mc-card)", line: "var(--mc-line)", dim: "var(--mc-dim)",
  text: "var(--mc-text)", warn: "var(--mc-warn)", negative: "var(--mc-negative)",
} as const

/**
 * §5.6 disclosure — Atlas-only. Resolved in v1.3 (2026-09-12): the Principal confirmed Path A
 * (migrate) executed ahead of the 1 Dec 2026 deadline, so this now renders a resolved summary
 * rather than a live countdown and stand-in table. State comes from lib/ratified/divergence.ts
 * (built for the per-row "provisional" badges elsewhere); the empty-table and "resolved" phase
 * branches below are what keep this card honest if a future amendment reopens a divergence.
 * Pure function of the ratified document and today's date — no DB read, no props needed.
 */
export function DivergenceTrackerCard({ mono }: { mono: string }) {
  const state = divergenceState()
  const phaseColor = state.phase === "red" ? C.negative : state.phase === "due" ? C.warn : state.phase === "resolved" ? C.text : C.dim

  return (
    <section className="rounded-2xl border p-4" style={{ background: C.card, borderColor: C.line }}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <p className={`${mono} text-[11px] tracking-wider`} style={{ color: C.dim }}>§5.6 DIVERGENCE TRACKER</p>
          <h2 className="text-sm font-semibold mt-1" style={{ color: C.text }}>
            {state.phase === "resolved" ? "Resolved — mandated vehicles held" : "Stand-ins held against the mandate"}
          </h2>
        </div>
        <span
          className={`${mono} rounded-full border px-2.5 py-1 text-[11px] font-semibold`}
          style={{ borderColor: phaseColor, color: phaseColor }}
        >
          {state.phase === "red" ? "OVERDUE — CONTRIBUTIONS PAUSED" : state.phase === "due" ? "DECISION DUE TODAY" : state.phase === "resolved" ? "RESOLVED · PATH A · MIGRATE" : `${state.daysUntilDeadline}D TO DECISION`}
        </span>
      </div>

      {DIVERGENCES.length === 0 ? (
        <p className="text-xs" style={{ color: C.dim }}>No divergent vehicles on file — every sleeve is held in its mandated instrument.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-[11px]">
            <thead>
              <tr style={{ color: C.dim, borderBottom: `1px solid ${C.line}` }}>
                <th className="py-2">Sleeve</th><th>Mandated</th><th>Held instead</th><th>Value</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {DIVERGENCES.map(d => (
                <tr key={d.sleeve} style={{ borderBottom: `1px solid ${C.line}` }}>
                  <td className="py-2 font-semibold" style={{ color: C.text }}>{d.sleeve}</td>
                  <td style={{ color: C.dim }}>{d.mandated}</td>
                  <td style={{ color: C.text }}>{d.held}</td>
                  <td className="tabular-nums" style={{ color: C.text }}>${d.valueUsd.toLocaleString()}</td>
                  <td style={{ color: C.dim }}>{d.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-3 text-[11px] leading-relaxed" style={{ color: C.dim }}>
        {state.phase === "resolved"
          ? "Resolved 12 Sep 2026 (v1.3): the Principal confirmed Path A — migrate — executed ahead of the 1 Dec 2026 deadline. All five sleeves are contribution-eligible and no verdict is provisional."
          : state.contributionsPaused
          ? "The decision deadline has passed with no amendment logged — §5.6's red-defect rule pauses ALL contributions until it is."
          : <>
              {`Only sleeves held in their mandated instrument may receive new contributions while this is open: ${state.contributionEligibleSleeves.join(", ") || "none"}.`}
              {" "}Every verdict on a divergent sleeve is provisional — judged through the §5.6 mapping, not the mandate itself.
            </>}
      </p>
    </section>
  )
}
