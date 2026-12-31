import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describeExtractionError } from "@/lib/extraction-error"

/**
 * A failed screenshot import showed the owner a solid coral block: the raw API JSON was
 * printed in --danger text on a --danger fill, and its unbroken strings ran past the box.
 */
const api = (status: number, type: string, message: string) =>
  Object.assign(new Error(`${status} ${JSON.stringify({ type: "error", error: { type, message }, request_id: "req_test" })}`), { status })

describe("describeExtractionError", () => {
  it("names an exhausted API credit balance and where to fix it", () => {
    const msg = describeExtractionError(
      api(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."),
    )
    expect(msg).toContain("out of credit")
    expect(msg).toContain("Manual")
  })

  it.each([
    [api(401, "authentication_error", "invalid x-api-key"), "API key"],
    [api(404, "not_found_error", "model: x"), "model"],
    [api(429, "rate_limit_error", "slow down"), "busy"],
    [api(529, "overloaded_error", "Overloaded"), "busy"],
    [api(400, "invalid_request_error", "Could not process image"), "could not read"],
  ])("maps %s to a plain sentence with no raw JSON", (err, expected) => {
    const msg = describeExtractionError(err)
    expect(msg).toContain(expected)
    expect(msg).not.toMatch(/[{}]|req_/)
  })

  it("keeps a plain non-API message and survives non-errors", () => {
    expect(describeExtractionError(new Error("Request timed out."))).toContain("Request timed out.")
    expect(describeExtractionError(undefined)).toMatch(/Manual/)
  })
})

describe("import dialogs stay legible in the default (non-.dark) ink palette", () => {
  // The app forces next-themes "light", so a `dark:` variant never softens these fills by class.
  it.each(["components/update-portfolio-modal.tsx", "components/ibkr-activity-import.tsx"])(
    "%s has no solid status fill relying on a dark: variant",
    (file) => {
      const src = readFileSync(join(process.cwd(), file), "utf8")
      expect(src).not.toMatch(/dark:(bg|border)-(danger|warning|success)/)
      expect(src).not.toMatch(/(?<![:\w-])bg-(danger|warning|success)\/60/)
    },
  )
})
