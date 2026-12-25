import { test, expect } from "@playwright/test"

test("Atlas screenshot shadow validates totals, previews and clears without saving", async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto("/login")
  await page.fill('input[name="email"]', "davidhamiltonsg@gmail.com")
  await page.fill('input[name="password"]', process.env.CI_ATLAS_PASSWORD ?? "ci-smoke-test-password")
  await page.click('button[type="submit"]')
  await page.waitForURL("**/")
  await page.goto("/portfolio#shadow")
  const view = page.locator("#shadow")
  await expect(view.getByRole("table", { name: "Tracked paper holdings" }).locator("tbody tr")).toHaveCount(
    5,
    { timeout: 30000 },
  )
  const paper = view.getByRole("region", { name: "Persistent paper portfolio" })
  if (!(await paper.getByLabel("VWRA.L").isVisible()))
    await paper.getByText("Enter missing USD prices").click()
  for (const symbol of ["VWRA.L", "JPGL.L", "AVGS.L", "DBMF.L", "IBIT"])
    await paper.getByLabel(symbol).fill("97.1234")
  await paper.getByText("Save paper prices").click()
  await expect(paper.getByText("97.1234", { exact: true })).toHaveCount(5, { timeout: 30000 })
  const units = await paper.locator("tbody tr td:nth-child(3)").allTextContents()
  await view.getByText(/Recalculate a hypothetical switch/).click()
  const shadow = view.getByRole("table", { name: "Proposed holdings" })
  await expect(shadow.locator("tbody tr")).toHaveCount(5)
  await expect(shadow).toContainText("DBMF UCITS")
  await view.getByRole("button", { name: "Exits only" }).click()
  await expect(view.getByText(/Sell outgoing positions only/)).toBeVisible()
  await view.getByText("+ Add position").click()
  await view.getByLabel("Ticker").fill("VWRA")
  await view.getByLabel("Market value").fill("900")
  await view.getByLabel("Settled cash").fill("100")
  await view.getByLabel("Total including cash").fill("1100")
  await view.getByLabel("JPGL", { exact: true }).fill("50")
  await view.getByText("Compare targets", { exact: false }).click()
  await expect(view.getByRole("alert")).toContainText("must match")
  await view.getByLabel("Total including cash").fill("1000")
  await view.getByText("Compare targets", { exact: false }).click()
  await expect(view.getByText(/Unallocated new cash/)).toContainText("$4,000.00")
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    const bounds = await view.evaluate((panel) => {
      const tables = Array.from(panel.querySelectorAll("table"))
      const cells = Array.from(panel.querySelectorAll("tbody td, tbody th, input, button"))
      const box = panel.getBoundingClientRect()
      return {
        tables: tables.length,
        clipped: cells.filter((cell) => {
          const rect = cell.getBoundingClientRect()
          return rect.width && (rect.left < box.left || rect.right > box.right + 1)
        }).length,
        outside: box.left < 0 || box.right > window.innerWidth + 1,
        layout: getComputedStyle(tables[0].tBodies[0]).display,
      }
    })
    expect(bounds.tables).toBe(3)
    expect(bounds.clipped, "clipped controls or values at " + width).toBe(0)
    expect(bounds.outside).toBe(false)
    if (width <= 768) expect(bounds.layout).toBe("grid")
    if (width === 1440) expect(bounds.layout).toBe("table-row-group")
  }
  await view.getByLabel("Settled cash").fill("300")
  await expect(view.getByText(/Unallocated new cash/)).toHaveCount(0)
  await page.reload()
  await expect(view.getByLabel("Ticker")).toHaveCount(0)
  await expect(paper.locator("tbody tr td:nth-child(3)")).toHaveText(units, { timeout: 30000 })
})
