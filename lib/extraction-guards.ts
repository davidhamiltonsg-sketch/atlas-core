import type { ExtractedRowInput } from "@/lib/screenshot-import"

// Checks either side of the one paid AI call (extractFromScreenshot). Both the uploaded
// file and the model's reply are untrusted: a server action can be posted to directly, and
// text inside an uploaded statement can steer what the model writes.

export const UPLOAD_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"] as const
export type UploadMimeType = (typeof UPLOAD_MIME_TYPES)[number]
/** 4 MB of file, base64-encoded — the same cap the upload dialog applies to PDFs. */
export const MAX_UPLOAD_BASE64 = Math.ceil((4 * 1024 * 1024) / 3) * 4

/** Why this upload can't be sent, or null when it can. */
export function uploadProblem(payload: { imageBase64?: unknown; mimeType?: unknown } | null | undefined): string | null {
  if (!UPLOAD_MIME_TYPES.includes(payload?.mimeType as UploadMimeType)) {
    return "That file type isn't supported. Upload a PNG, JPEG, WebP or GIF image, or a PDF statement."
  }
  const data = payload?.imageBase64
  if (typeof data !== "string" || data.length === 0) return "That file looks empty. Choose it again."
  if (data.length > MAX_UPLOAD_BASE64) return "That file is larger than 4 MB. Use a screenshot or a shorter statement."
  return null
}

const TICKER = /^[A-Z0-9][A-Z0-9.\-/ ]{0,19}$/i
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)

/**
 * Parse the model's reply into rows, or throw a sentence fit for the owner.
 * An unreadable units/value becomes 0, never a guess: applyExtractedHoldings already holds
 * such rows back as "could not be read". A row with no usable ticker, or a cut-off list,
 * rejects the whole import, because dropping it would silently hide a position.
 */
export function parseExtractedHoldings(text: string, { truncated = false } = {}): ExtractedRowInput[] {
  if (truncated) throw new Error("The list of holdings was cut off, so nothing was imported. Upload fewer positions at a time.")
  const match = text.match(/\[[\s\S]*\]/)
  if (!match) throw new Error("No holdings were found in that file.")
  let data: unknown
  try {
    data = JSON.parse(match[0])
  } catch {
    throw new Error("The holdings in that file could not be read. Try a clearer image.")
  }
  if (!Array.isArray(data) || data.length === 0) throw new Error("No holdings were found in that file.")

  return data.map((raw) => {
    const r = (raw ?? {}) as Record<string, unknown>
    const ticker = typeof r.ticker === "string" ? r.ticker.trim() : ""
    if (!TICKER.test(ticker)) throw new Error("One position's ticker could not be read, so nothing was imported. Try a clearer image.")
    return {
      ticker,
      units: finite(r.units) ? r.units : 0,
      value: finite(r.value) ? r.value : 0,
      ...(finite(r.price) && r.price > 0 ? { price: r.price } : {}),
      ...(typeof r.currency === "string" && /^[A-Z]{3}$/i.test(r.currency.trim()) ? { currency: r.currency.trim() } : {}),
      ...(finite(r.costBasis) && r.costBasis > 0 ? { costBasis: r.costBasis } : {}),
    }
  })
}
