// PR screenshots for the SBR identity work (Part 4 "Aqua Ground").
//
// Referenced by e2e/theme-entrance.spec.ts, which asserts behaviour and stays
// fast — this script takes the pictures. Assumes the app is already built and
// running against a seeded throwaway SQLite DB (same setup as the e2e suite:
// `prisma db push` + scripts/ci-seed.ts, then `npx next start -p 3100`).
// Never point it at production: the logins below are the CI seed accounts.
//
//   node scripts/screenshot-theme.mjs [out-dir]
//   BASE_URL=http://127.0.0.1:3100 OUT_DIR=~/workspace/atlas-sbr-identity-shots \
//     node scripts/screenshot-theme.mjs
//
// Writes, per book (atlas-core, sbr) and per viewport (390px, 1440px):
//   <book>-cockpit-<width>.png, <book>-compliance-<width>.png
// plus the portfolio-neutral login once per viewport:
//   login-<width>.png
// Entrance settled (2s wait) before every shot, so the pictures show the
// resting state, not a mid-animation frame.

import fs from "node:fs"
import path from "node:path"
import { chromium } from "playwright"

const BASE_URL = process.env.BASE_URL ?? "http://127.0.0.1:3100"
const OUT_DIR = path.resolve(
  process.argv[2] ??
    process.env.OUT_DIR ??
    path.join(process.env.HOME ?? "~", "workspace", "atlas-sbr-identity-shots"),
)

const USERS = [
  {
    book: "atlas",
    theme: "atlas-core",
    email: "davidhamiltonsg@gmail.com",
    password: process.env.CI_ATLAS_PASSWORD ?? "ci-smoke-test-password",
  },
  {
    book: "sbr",
    theme: "sbr",
    email: "dutszm@gmail.com",
    password: process.env.CI_SBR_PASSWORD ?? "ci-smoke-test-password",
  },
]

const VIEWPORTS = [
  { width: 390, height: 844, label: "390" },
  { width: 1440, height: 900, label: "1440" },
]

async function login(page, user) {
  await page.goto(`${BASE_URL}/login?portfolio=${user.theme}`)
  await page.fill('input[name="email"]', user.email)
  await page.fill('input[name="password"]', user.password)
  await page.click('button[type="submit"]')
  await page.waitForURL("**/")
  await page.waitForSelector(".atlas-flightdeck", { timeout: 15_000 })
  // Longest entrance beat ends ≈1.1s after paint; wait it out so the shot
  // shows the settled page, fully opaque, at its final figures.
  await page.waitForTimeout(2_000)
}

async function shot(page, name) {
  const file = path.join(OUT_DIR, name)
  await page.screenshot({ path: file, fullPage: true })
  console.log(`[screenshot-theme] ${file}`)
}

const browser = await chromium.launch()
try {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  for (const vp of VIEWPORTS) {
    // Login is portfolio-neutral by design — one shot per viewport is the
    // whole story; it must show the Atlas Universe mark, never a book.
    const loginPage = await browser.newPage({ viewport: { width: vp.width, height: vp.height } })
    await loginPage.goto(`${BASE_URL}/login?portfolio=atlas-core`)
    await loginPage.waitForTimeout(1_500)
    await shot(loginPage, `login-${vp.label}.png`)
    await loginPage.close()

    for (const user of USERS) {
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } })
      await login(page, user)
      await shot(page, `${user.book}-cockpit-${vp.label}.png`)
      await page.goto(`${BASE_URL}/compliance`)
      await page.waitForTimeout(1_500)
      await shot(page, `${user.book}-compliance-${vp.label}.png`)
      await page.close()
    }
  }
} finally {
  await browser.close()
}
console.log(`[screenshot-theme] done → ${OUT_DIR}`)
