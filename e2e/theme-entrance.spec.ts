import { test, expect, type Page } from "@playwright/test"

// Part 2 — SBR "Harbour Ink" theme + cockpit entrance. Verifies the live,
// computed behaviour the unit tests cannot: the shell actually carries the
// per-portfolio theme, the two books compute different accents and grounds,
// the entrance settles into a fully static readable state, and reduced-motion
// users get that settled state immediately. Screenshots for the PR are taken
// by scripts/screenshot-theme.mjs (same logins, same viewports), not here —
// this spec asserts behaviour, so it stays fast and deterministic in CI.

const ATLAS = { email: "admin@atlas.local", password: process.env.CI_ATLAS_PASSWORD ?? "ci-smoke-test-password", theme: "atlas-core" }
const SBR = { email: "dutszm@gmail.com", password: process.env.CI_SBR_PASSWORD ?? "ci-smoke-test-password", theme: "sbr" }

async function login(page: Page, user: typeof ATLAS) {
  await page.goto(`/login?portfolio=${user.theme}`)
  await page.fill('input[name="email"]', user.email)
  await page.fill('input[name="password"]', user.password)
  await page.click('button[type="submit"]')
  await page.waitForURL("**/")
}

async function shellTokens(page: Page) {
  return page.evaluate(() => {
    const shell = document.querySelector(".command-shell") as HTMLElement | null
    if (!shell) return null
    const cs = getComputedStyle(shell)
    return {
      theme: shell.getAttribute("data-theme"),
      accent: cs.getPropertyValue("--deck-accent").trim(),
      bg: cs.getPropertyValue("--deck-bg").trim(),
      surface: cs.getPropertyValue("--deck-surface").trim(),
      // Part 3 — the harbour chart is painted background layers, not a token.
      backgroundImage: cs.backgroundImage,
      backgroundColor: cs.backgroundColor,
    }
  })
}

for (const user of [ATLAS, SBR]) {
  test.describe(`theme + entrance · ${user.theme}`, () => {
    test("shell carries the portfolio theme with its own accent and ground", async ({ page }) => {
      await login(page, user)
      await expect(page.locator(".command-shell")).toBeVisible()
      const tokens = await shellTokens(page)
      expect(tokens?.theme).toBe(user.theme)
      if (user.theme === "atlas-core") {
        expect(tokens?.accent).toBe("#a897ff")
        expect(tokens?.bg).toBe("#050710")
      } else {
        expect(tokens?.accent).toBe("#2dd4bf")
        expect(tokens?.bg).toBe("#04120e")
      }
    })

    test("background character: SBR paints the harbour chart, Atlas stays flat ink", async ({ page }) => {
      await login(page, user)
      await expect(page.locator(".command-shell")).toBeVisible()
      const tokens = await shellTokens(page)
      if (user.theme === "atlas-core") {
        // Flat document ink: no background layers at all.
        expect(tokens?.backgroundImage).toBe("none")
      } else {
        // Harbour chart: depth gradient + graticule + horizon glow, painted
        // as background layers on the #04120e token ground.
        expect(tokens?.backgroundImage).toContain("repeating-linear-gradient")
        expect(tokens?.backgroundImage).toContain("linear-gradient")
        expect(tokens?.backgroundColor).toBe("rgb(4, 18, 14)")
        // The flightdeck behind the hero carries the bathymetric contours.
        const deck = await page.evaluate(() => {
          const el = document.querySelector(".atlas-flightdeck") as HTMLElement | null
          return el ? getComputedStyle(el).backgroundImage : null
        })
        expect(deck).toContain("repeating-radial-gradient")
        expect(deck).toContain("repeating-linear-gradient")
      }
    })

    test("entrance settles: hero total at its final value, bays fully opaque", async ({ page }) => {
      const pageErrors: string[] = []
      page.on("pageerror", (err) => pageErrors.push(err.message))
      await login(page, user)
      await expect(page.locator(".atlas-flightdeck")).toBeVisible({ timeout: 15_000 })
      // Longest entrance beat ends ≈1.1s after paint; wait it out, then the
      // page must be fully static: every .cockpit-enter element at opacity 1.
      await page.waitForTimeout(2_000)
      const settled = await page.evaluate(() => {
        const els = [...document.querySelectorAll(".cockpit-enter")]
        return {
          count: els.length,
          opaque: els.filter((el) => getComputedStyle(el).opacity === "1").length,
        }
      })
      expect(settled.count).toBeGreaterThan(0)
      expect(settled.opaque).toBe(settled.count)
      // The hero total rendered (count-up finished at the real figure).
      await expect(page.locator(".atlas-total").first()).toBeVisible()
      expect(await page.locator(".atlas-total").first().innerText()).toMatch(/S\$/)
      expect(pageErrors).toEqual([])
    })

    test("cockpit has no horizontal overflow at 390px", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await login(page, user)
      await expect(page.locator(".atlas-flightdeck")).toBeVisible({ timeout: 15_000 })
      await page.waitForTimeout(1_500)
      const bodyScrollWidth = await page.evaluate(() => document.body.scrollWidth)
      const viewportWidth = await page.evaluate(() => window.innerWidth)
      expect(bodyScrollWidth).toBeLessThanOrEqual(viewportWidth + 1)
    })

    test("reduced motion: settled end state immediately, no animation running", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" })
      await login(page, user)
      await expect(page.locator(".atlas-flightdeck")).toBeVisible({ timeout: 15_000 })
      const state = await page.evaluate(() => {
        const el = document.querySelector(".cockpit-enter") as HTMLElement | null
        const total = document.querySelector(".atlas-total") as HTMLElement | null
        return {
          animationName: el ? getComputedStyle(el).animationName : null,
          opacity: el ? getComputedStyle(el).opacity : null,
          totalOpacity: total ? getComputedStyle(total).opacity : null,
        }
      })
      expect(state.animationName).toBe("none")
      expect(state.opacity).toBe("1")
      expect(state.totalOpacity).toBe("1")
    })
  })
}

test("the two books compute different accents in the same session", async ({ page }) => {
  await login(page, ATLAS)
  await expect(page.locator(".command-shell")).toBeVisible()
  const atlasTokens = await shellTokens(page)
  // Fresh session for the second book — same browser, new login. Wait past
  // the "Preparing …" splash: the shell mounts after it, and reading tokens
  // before that returns null for both books.
  await page.context().clearCookies()
  await login(page, SBR)
  await expect(page.locator(".command-shell")).toBeVisible()
  const sbrTokens = await shellTokens(page)
  expect(atlasTokens?.accent).not.toBe(sbrTokens?.accent)
  expect(atlasTokens?.bg).not.toBe(sbrTokens?.bg)
  expect(atlasTokens?.surface).not.toBe(sbrTokens?.surface)
})
