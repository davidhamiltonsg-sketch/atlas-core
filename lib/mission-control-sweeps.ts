// Round-trips a Mission Control sweep through GovernanceLog.details — see
// app/mission-control/actions.ts's recordGovernanceSweep for the write side. Pulled out as a
// pure function (no DB access) so the parse logic is unit-testable without a database.

export interface ParsedSweepFlag {
  name: string
  msg: string
}

export interface ParsedSweep {
  total: number
  flagged: ParsedSweepFlag[]
  summary: string
}

const MARKER = "[sweep] "

/** Build the details string recordGovernanceSweep writes. */
export function formatSweepLogDetails(input: { total: number; unit: string; flagged: ParsedSweepFlag[] }): string {
  const summary = input.flagged.length > 0
    ? input.flagged.map(f => `${f.name} (${f.msg})`).join("; ")
    : "all clear"
  const payload: ParsedSweep = {
    total: input.total,
    flagged: input.flagged,
    summary: `Swept ${input.total} ${input.unit}, ${input.flagged.length} flagged: ${summary}`,
  }
  return `${MARKER}${JSON.stringify(payload)}`
}

/**
 * Parse a GovernanceLog row's `details` back into a sweep, or null if it isn't one (a different
 * event type reusing this table) or is malformed (never fatal to the rest of a list).
 *
 * Deliberately requires the WHOLE remainder after the marker to be one JSON object — never
 * mixed with trailing unstructured text — because a flagged agent's message can itself contain
 * punctuation like " — " that would make a text delimiter ambiguous to split back out.
 */
export function parseSweepLogDetails(details: string): ParsedSweep | null {
  if (!details.startsWith(MARKER)) return null
  try {
    const parsed = JSON.parse(details.slice(MARKER.length)) as Partial<ParsedSweep>
    if (typeof parsed.total !== "number" || !Array.isArray(parsed.flagged)) return null
    return { total: parsed.total, flagged: parsed.flagged, summary: parsed.summary ?? "" }
  } catch {
    return null
  }
}
