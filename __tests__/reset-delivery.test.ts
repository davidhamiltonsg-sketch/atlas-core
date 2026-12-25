import { afterEach, expect, it, vi } from "vitest"

const send = vi.hoisted(() => vi.fn())
vi.mock("resend", () => ({
  Resend: class {
    emails = { send }
  },
}))
const owner = "owner@example.org"
const rejected = { error: { name: "validation_error", message: "The example.org domain is not verified." } }
const accepted = { data: { id: "mail-id" }, error: null }

async function sender() {
  vi.stubEnv("RESEND_API_KEY", "mock")
  vi.stubEnv("EMAIL_FROM", "Atlas <reset@example.org>")
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://atlas.example.org/")
  return (await import("@/lib/email")).sendPasswordResetEmail
}

afterEach(() => {
  vi.unstubAllEnvs()
  send.mockReset()
  vi.resetModules()
})

it("retries only the rejected domain, preserving recipient and reset link", async () => {
  send.mockResolvedValueOnce(rejected).mockResolvedValueOnce(accepted)
  await (
    await sender()
  )(owner, "Test", "sample")
  expect(send).toHaveBeenCalledTimes(2)
  const [first, second] = send.mock.calls.map((call) => call[0])
  expect(first.to).toBe(owner)
  expect(first.html).toContain("https://atlas.example.org/reset-password?token=sample")
  expect(second).toEqual({ ...first, from: "Atlas Core <onboarding@resend.dev>" })
})

it("does not retry an accepted message", async () => {
  send.mockResolvedValueOnce(accepted)
  await (
    await sender()
  )(owner, "Test", "sample")
  expect(send).toHaveBeenCalledTimes(1)
})

it("does not retry ambiguous failures", async () => {
  send.mockRejectedValueOnce(new Error("timeout"))
  await expect((await sender())(owner, "Test", "sample")).rejects.toThrow("timeout")
  expect(send).toHaveBeenCalledTimes(1)
})

it("propagates a rejected fallback without exposing the address", async () => {
  send
    .mockResolvedValueOnce(rejected)
    .mockResolvedValueOnce({ error: { name: "validation_error", message: owner } })
  await expect((await sender())(owner, "Test", "sample")).rejects.toThrow(
    /^Reset mail rejected: validation_error$/,
  )
})
