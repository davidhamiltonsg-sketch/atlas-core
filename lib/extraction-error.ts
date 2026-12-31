/**
 * Turns a failed screenshot/PDF extraction into one plain sentence for the owner.
 * The Anthropic SDK's own message is `<status> <raw JSON body>`; the server action logs
 * that in full, and the dialog shows this instead.
 */
const FALLBACK = "Use Manual entry to update your holdings in the meantime."

export function describeExtractionError(err: unknown): string {
  const raw = err instanceof Error ? err.message : ""
  const status = typeof (err as { status?: unknown } | null | undefined)?.status === "number"
    ? (err as { status: number }).status
    : undefined

  if (/credit balance is too low/i.test(raw)) {
    return `The Anthropic API account that reads screenshots is out of credit. Top it up under Plans & Billing in the Claude Console, then try again. ${FALLBACK}`
  }
  if (status === 401 || status === 403) {
    return `The Anthropic API key on this server was rejected. Check ANTHROPIC_API_KEY in the Vercel project settings. ${FALLBACK}`
  }
  if (status === 404) return `The AI model that reads screenshots is unavailable to this API key. ${FALLBACK}`
  if (status === 429 || (status !== undefined && status >= 500)) {
    return `The screenshot reader is busy right now. Try again in a minute. ${FALLBACK}`
  }
  if (status !== undefined) {
    return `The screenshot reader could not read this file. Try a clearer or smaller image. ${FALLBACK}`
  }
  return raw ? `${raw} ${FALLBACK}` : `Something went wrong reading the file. ${FALLBACK}`
}
