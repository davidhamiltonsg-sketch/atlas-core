import { test, expect, type Page } from "@playwright/test"

// Auth-routing suite — the per-route enforcement tests (middleware.ts +
// login-first routing). Verifies the golden rule any future route change
// must never break: an unauthenticated visitor sees nothing but the login
// page, and the login — not the URL — decides which portfolio opens.
//
// Users are the CI seeds (scripts/ci-seed.ts): davidhamiltonsg@gmail.com is the
// Atlas Core admin, dutszm@gmail.com is the Silicon Brick Road owner.
// Passwords come from CI_ATLAS_PASSWORD / CI_SBR_PASSWORD in CI; the
// defaults below are the local smoke-test passwords only.

const ATLAS = { email: "davidhamiltonsg@gmail.com", password: process.env.CI_ATLAS_PASSWORD ?? "ci-smoke-test-password" }
const SBR = { email: "dutszm@gmail.com", password: process.env.CI_SBR_PASSWORD ?? "ci-smoke-test-password" }

async function login(page: Page, user: typeof ATLAS) {
  // Login-first: no ?portfolio= parameter — the login decides the portfolio.
  await page.goto("/login")
  await page.fill('input[name="email"]', user.email)
  await page.fill('input[name="password"]', user.password)
  await page.click('button[type="submit"]')
  await page.waitForURL("**/")
}

test.describe("auth routing", () => {
  test("unauthenticated / redirects to /login and shows no portfolio content", async ({ page }) => {
    await page.goto("/")
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByText(/portfolio value/i)).toHaveCount(0)
  })

  test("unauthenticated protected pages redirect to /login", async ({ page }) => {
    for (const path of ["/portfolio", "/settings", "/forecast", "/compliance", "/risk", "/reports"]) {
      await page.goto(path)
      await expect(page).toHaveURL(/\/login/, { timeout: 10_000 })
    }
  })

  test("unauthenticated API routes answer 401, not a redirect to HTML", async ({ page }) => {
    const res = await page.request.get("/api/reports/atlas")
    expect(res.status()).toBe(401)
  })

  test("David login opens Atlas Core, not SBR", async ({ page }) => {
    await login(page, ATLAS)
    await expect(page).toHaveURL("/")
    await expect(page.getByText(/Atlas Core — Constitution/i).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/Silicon Brick Road — flexible medium-term growth/i)).toHaveCount(0)
  })

  test("Dami login opens Silicon Brick Road, not Atlas Core", async ({ page }) => {
    await login(page, SBR)
    await expect(page).toHaveURL("/")
    await expect(page.getByText(/Silicon Brick Road — flexible medium-term growth/i).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/Atlas Core — Constitution/i)).toHaveCount(0)
  })

  test("the SBR owner cannot switch to Atlas Core", async ({ page }) => {
    await login(page, SBR)
    // The switcher cookie is honoured only for the user's own portfolio or
    // for accounts permitted to view all portfolios (admins, cross-view
    // emails) — Dami is neither, so this cookie must be ignored.
    const origin = new URL(page.url()).origin
    await page.context().addCookies([{
      name: "active_portfolio", value: "atlas-core", url: origin,
    }])
    await page.goto("/")
    await expect(page.getByText(/Silicon Brick Road — flexible medium-term growth/i).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/Atlas Core — Constitution/i)).toHaveCount(0)
  })
})
