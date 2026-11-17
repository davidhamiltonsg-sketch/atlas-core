import fs from "node:fs"
import path from "node:path"
import { describe, it, expect } from "vitest"

// Part 2 — SBR "Harbour Ink" theme + cockpit entrance. These are the
// machine-checkable parts of the design contract in docs/design-system-v3.md:
// the two books must differ in ground, accent and display treatment (not just
// one token), the entrance must exist and must be disabled under
// prefers-reduced-motion, and login must stay portfolio-neutral (Universe
// mark, not a portfolio crest).

const ROOT = process.cwd()
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8")
const CSS = read("app/globals.css")

function deckTokens(theme: "atlas-core" | "sbr"): Record<string, string> {
  const m = CSS.match(
    new RegExp(
      `\\.command-shell\\[data-theme="${theme}"\\]\\s*\\{([\\s\\S]*?)\\}`,
    ),
  )
  expect(m, `missing .command-shell[data-theme="${theme}"] token block`).not.toBeNull()
  const out: Record<string, string> = {}
  for (const [, key, value] of m![1].matchAll(/--deck-([a-z0-9-]+):\s*([^;]+);/g)) {
    out[key] = value.trim().toLowerCase()
  }
  return out
}

/** Bodies of every `@media (prefers-reduced-motion: reduce)` block. */
function reducedMotionBlocks(): string[] {
  const blocks: string[] = []
  const re = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g
  while (re.exec(CSS) !== null) {
    let depth = 1
    let i = re.lastIndex
    while (i < CSS.length && depth > 0) {
      if (CSS[i] === "{") depth++
      else if (CSS[i] === "}") depth--
      i++
    }
    blocks.push(CSS.slice(re.lastIndex, i - 1))
  }
  return blocks
}

describe("SBR theme — Harbour Ink", () => {
  it("SBR differs from Atlas in ground, surface, hairline and both accents", () => {
    const atlas = deckTokens("atlas-core")
    const sbr = deckTokens("sbr")
    // Ground alone must distinguish the books before any accent is read.
    expect(sbr.bg).toBe("#04120e")
    expect(sbr.bg).not.toBe(atlas.bg)
    expect(sbr.surface).not.toBe(atlas.surface)
    expect(sbr.line).not.toBe(atlas.line)
    expect(sbr.accent).toBe("#2dd4bf")
    expect(sbr.accent).not.toBe(atlas.accent)
    expect(sbr["accent-2"]).toBe("#7dd3fc")
    expect(sbr["accent-2"]).not.toBe(atlas["accent-2"])
    // Shared house gold: the two books are one house, two constitutions.
    expect(sbr.gold).toBe("#c9a668")
    expect(sbr.gold).toBe(atlas.gold)
    // Semantic status colours are shared, not identity.
    expect(sbr.positive).toBe(atlas.positive)
    expect(sbr.negative).toBe(atlas.negative)
    expect(sbr.warn).toBe(atlas.warn)
    expect(sbr.text).toBe(atlas.text)
  })

  it("the HSL semantic layer agrees with the deck layer (no azure leftovers)", () => {
    // The [data-theme="sbr"] block (not the .command-shell one) drives the
    // Tailwind semantic tokens; the old Azure Current blues must be gone.
    expect(CSS).not.toContain("#7cc7e8")
    const m = CSS.match(/\[data-theme="sbr"\]\s*\{([\s\S]*?)\}/)
    expect(m).not.toBeNull()
    expect(m![1]).toContain("--primary:            172 66% 51%")
    expect(m![1]).not.toContain("212 92%")
    expect(m![1]).not.toContain("202 95%")
  })

  it("SBR has its own display treatment: teal kicker, italic hero, route line", () => {
    expect(CSS).toContain(".command-shell[data-theme=\"sbr\"] .atlas-flightdeck-head .atlas-kicker")
    expect(CSS).toContain(".sbr-route")
    expect(CSS).toContain("font-style: italic !important")
    // Figures stay upright — an italic tabular figure is a misprint.
    expect(CSS).toContain(".command-shell[data-theme=\"sbr\"] .atlas-total")
    expect(CSS).toMatch(/\.command-shell\[data-theme="sbr"\] \.atlas-total,[\s\S]*?font-style: normal !important/)
  })

  it("the SBR loader and seal wear Harbour Ink, not sky", () => {
    expect(CSS).toContain(".premium-loader.is-sbr { --loader-accent:#2dd4bf;--loader-accent-2:#7dd3fc;background:#04120e")
    expect(CSS).toContain('[data-theme="sbr"]       { --seal: 172 70% 45%; }')
  })
})

describe("Cockpit entrance", () => {
  it("defines the entrance keyframes and staggered delays", () => {
    for (const name of ["cockpit-rise", "rule-draw", "brand-resolve"]) {
      expect(CSS).toContain(`@keyframes ${name}`)
    }
    expect(CSS).toContain(".cockpit-enter { animation: cockpit-rise")
    for (const d of ["d1", "d2", "d3", "d4", "d5", "d6"]) {
      expect(CSS).toContain(`.cockpit-enter-${d}`)
    }
    expect(CSS).toContain(".enter-rule::before")
    expect(CSS).toContain(".brand-resolve { animation: brand-resolve")
  })

  it("disables every entrance class under prefers-reduced-motion", () => {
    const blocks = reducedMotionBlocks()
    expect(blocks.length).toBeGreaterThan(0)
    const joined = blocks.join("\n")
    for (const cls of [".cockpit-enter", ".enter-rule::before", ".brand-resolve", ".sbr-route i"]) {
      expect(joined, `${cls} missing from a reduced-motion block`).toContain(cls)
    }
    expect(joined).toContain("animation: none !important")
  })

  it("both cockpits use the entrance, with the hero total counting up last", () => {
    const atlas = read("app/page.tsx")
    const sbr = read("components/sbr/sbr-dashboard.tsx")
    for (const [name, src] of [["Atlas", atlas], ["SBR", sbr]] as const) {
      expect(src, `${name} cockpit missing entrance`).toContain("cockpit-enter")
      expect(src, `${name} cockpit missing rule draw`).toContain("enter-rule")
      expect(src, `${name} hero total must count up after the bay lands`).toContain(
        "<AnimatedNumber value={d.totalValue} currency=\"SGD\" delay={250} />",
      )
    }
    // The route line is SBR's motif only.
    expect(sbr).toContain("sbr-route")
    expect(atlas).not.toContain("sbr-route")
    // The ledger keeps its existing .reveal-stack stagger — no double animation.
    expect(atlas).toContain("reveal-stack")
  })

  it("the forecast base series wears the active portfolio accent", () => {
    const panel = read("components/charts/forecast-chart-panel.tsx")
    expect(panel).toContain('stroke="var(--deck-accent)"')
    expect(panel).toContain('stopColor="var(--deck-accent)"')
  })
})

describe("Login stays portfolio-neutral", () => {
  it("shows the Atlas Universe mark, not a portfolio crest", () => {
    const login = read("app/login/page.tsx")
    expect(login).toContain("AtlasUniverseMark")
    expect(login).not.toContain("AtlasCoreMark")
    expect(login).not.toContain("SbrMark")
    expect(login).toContain('theme: "atlas-core"')
  })
})
