/**
 * Forgot-password email guard (16 Nov 2026).
 *
 * sendPasswordResetEmail used to be the one sender in lib/email.ts with no
 * emailConfigured() guard: with RESEND_API_KEY missing, instantiating Resend
 * threw, and app/forgot-password/actions.ts surfaced that as an error — which
 * only a registered address could ever see, leaking registration. The action
 * now swallows send failures (server-side log only) and this sender skips
 * like every other sender when no key is configured.
 */
import { describe, it, expect, afterEach } from "vitest"
import { sendPasswordResetEmail } from "@/lib/email"

describe("sendPasswordResetEmail", () => {
  const savedKey = process.env.RESEND_API_KEY

  afterEach(() => {
    if (savedKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = savedKey
  })

  it("skips instead of throwing when RESEND_API_KEY is not set", async () => {
    delete process.env.RESEND_API_KEY
    const result = await sendPasswordResetEmail("dutszm@gmail.com", "Dami", "test-token")
    expect(result).toEqual({ skipped: true, reason: "RESEND_API_KEY not set" })
  })
})
