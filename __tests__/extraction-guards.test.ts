import { beforeEach, describe, expect, it, vi } from "vitest"
import { MAX_UPLOAD_BASE64, parseExtractedHoldings, uploadProblem } from "@/lib/extraction-guards"

describe("uploadProblem — server-side file checks", () => {
  it.each(["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"])("accepts %s", (mimeType) => {
    expect(uploadProblem({ imageBase64: "aGVsbG8=", mimeType })).toBeNull()
  })
  it.each(["image/heic", "text/html", "", undefined])("rejects %s", (mimeType) => {
    expect(uploadProblem({ imageBase64: "aGVsbG8=", mimeType })).toMatch(/PNG, JPEG/)
  })
  it("rejects empty, non-string and oversized bodies", () => {
    expect(uploadProblem({ imageBase64: "", mimeType: "image/png" })).toMatch(/empty/)
    expect(uploadProblem({ imageBase64: 5, mimeType: "image/png" })).toMatch(/empty/)
    expect(uploadProblem(undefined)).toBeTruthy()
    expect(uploadProblem({ imageBase64: "a".repeat(MAX_UPLOAD_BASE64 + 1), mimeType: "image/png" })).toMatch(/4 MB/)
  })
})

describe("parseExtractedHoldings — model output is untrusted", () => {
  const row = { ticker: "VWRA", units: 10, price: 100, value: 1000, currency: "USD", costBasis: 900 }

  it("passes a good row through, including text around the array", () => {
    expect(parseExtractedHoldings(`Here:\n${JSON.stringify([row])}`)).toEqual([row])
  })
  it("keeps a row with a missing value as 0, which the import flags instead of crashing the review", () => {
    expect(parseExtractedHoldings('[{"ticker":"SMH","units":5}]')).toEqual([{ ticker: "SMH", units: 5, value: 0 }])
  })
  it("never guesses at non-numeric figures and drops unusable optional ones", () => {
    const [r] = parseExtractedHoldings('[{"ticker":" smh ln ","units":"5","value":null,"price":-1,"costBasis":"x","currency":"dollars"}]')
    expect(r).toEqual({ ticker: "smh ln", units: 0, value: 0 })
  })
  it.each([
    ['[{"units":5,"value":10}]', /ticker/],
    ['[{"ticker":"<img src=x>","units":5,"value":10}]', /ticker/],
    ["[null]", /ticker/],
    ["[]", /No holdings/],
    ["Sorry, I cannot read this.", /No holdings/],
    ['[{"ticker":"VWRA",]', /could not be read/],
  ])("rejects %s", (text, message) => {
    expect(() => parseExtractedHoldings(text)).toThrow(message)
  })
  it("rejects a cut-off list even when what arrived parses, so positions are never silently missing", () => {
    expect(() => parseExtractedHoldings(JSON.stringify([row]), { truncated: true })).toThrow(/cut off/)
  })
})

// The action itself: who may spend the API budget, and how often.
const h = vi.hoisted(() => ({
  session: null as null | { userId: string; email: string; name: string; role: string },
  create: vi.fn(),
}))
vi.mock("@/lib/session", () => ({ getSession: async () => h.session }))
vi.mock("@/lib/active-portfolio", () => ({ activePortfolioContext: async () => ({ constitutionId: "atlas-core", owner: { id: "owner" } }) }))
vi.mock("@/lib/db", () => ({ db: {} }))
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: h.create } } }))

describe("extractFromScreenshot access and limits", () => {
  const png = { imageBase64: "aGVsbG8=", mimeType: "image/png" }
  const as = (userId: string, role = "user") => { h.session = { userId, role, email: `${userId}@example.com`, name: userId } }
  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test")
    h.create.mockReset().mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: '[{"ticker":"VWRA","units":1,"value":2}]' }] })
  })

  it("refuses signed-out users, viewers and bad files without calling the API", async () => {
    const { extractFromScreenshot } = await import("@/app/portfolio/actions")
    h.session = null
    expect((await extractFromScreenshot(png)).success).toBe(false)
    as("viewer")
    expect(await extractFromScreenshot(png)).toMatchObject({ success: false, error: expect.stringMatching(/Read-only/) })
    as("owner")
    expect((await extractFromScreenshot({ ...png, mimeType: "text/html" })).success).toBe(false)
    expect(h.create).not.toHaveBeenCalled()
  })

  it("lets the owner and an admin through, then caps uploads per user", async () => {
    const { extractFromScreenshot } = await import("@/app/portfolio/actions")
    as("someone", "admin")
    expect((await extractFromScreenshot(png)).success).toBe(true)
    as("owner")
    for (let i = 0; i < 20; i++) expect((await extractFromScreenshot(png)).success).toBe(true)
    expect(await extractFromScreenshot(png)).toMatchObject({ success: false, error: expect.stringMatching(/Too many/) })
    expect(h.create).toHaveBeenCalledTimes(21)
  })

  it("reports a cut-off reply instead of returning a partial list", async () => {
    const { extractFromScreenshot } = await import("@/app/portfolio/actions")
    vi.spyOn(console, "error").mockImplementation(() => {})
    as("other-admin", "admin")
    h.create.mockResolvedValue({ stop_reason: "max_tokens", content: [{ type: "text", text: '[{"ticker":"VWRA","units":1,"value":2}]' }] })
    expect(await extractFromScreenshot(png)).toMatchObject({ success: false, error: expect.stringMatching(/cut off/) })
  })
})
