import fs from "node:fs"
import path from "node:path"
import { describe, it, expect } from "vitest"

// Part 4 — SBR "Aqua Ground" theme + cockpit entrance. These are the
// machine-checkable parts of the design contract in docs/design-system-v3.md:
// the two books must differ in ground, accent and display treatment (not just
// one token), the entrance must exist and must be disabled under
// prefers-reduced-motion, and login must stay portfolio-neutral (Universe
// mark, not a portfolio crest).
//
// History: Parts 2–3 were dark "Harbour Ink / Harbour Chart". David's verdict
// on Part 3 was that the dark chart "reads poo sick" — murky, sickly
// green-brown — so Part 4 inverts SBR to light aqua fading into white. The
// assertions below pin the light book: pale-aqua token ground, deep-teal
// accent that stays legible as text on white, dark teal-ink text.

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

describe("SBR theme — Aqua Ground", () => {
  it("SBR differs from Atlas in ground, surface, hairline and both accents", () => {
    const atlas = deckTokens("atlas-core")
    const sbr = deckTokens("sbr")
    // Ground alone must distinguish the books before any accent is read —
    // now by lightness, not tint: SBR is a bright aqua book, Atlas is ink.
    expect(sbr.bg).toBe("#dff3ec")
    expect(sbr.bg).not.toBe(atlas.bg)
    expect(sbr.surface).toBe("#ffffff")
    expect(sbr.surface).not.toBe(atlas.surface)
    expect(sbr.line).not.toBe(atlas.line)
    // Deep teal accent: the old lagoon #2dd4bf washed out on white, so the
    // accent deepened to a text-safe teal. Same for the second accent.
    expect(sbr.accent).toBe("#0f766e")
    expect(sbr.accent).not.toBe(atlas.accent)
    expect(sbr["accent-2"]).toBe("#0284c7")
    expect(sbr["accent-2"]).not.toBe(atlas["accent-2"])
    // Shared house gold: the two books are one house, two constitutions.
    expect(sbr.gold).toBe("#c9a668")
    expect(sbr.gold).toBe(atlas.gold)
    // Status colours are NOT shared any more: the dark book's mint/coral/
    // amber text colours wash out on white, so SBR deepens them. Gold is
    // the only shared colour; text is the opposite pole (dark ink on white
    // vs near-white on ink).
    expect(sbr.positive).toBe("#0f766e")
    expect(sbr.positive).not.toBe(atlas.positive)
    expect(sbr.negative).toBe("#dc2626")
    expect(sbr.negative).not.toBe(atlas.negative)
    expect(sbr.warn).toBe("#b45309")
    expect(sbr.warn).not.toBe(atlas.warn)
    expect(sbr.text).toBe("#0b2b23")
    expect(sbr.text).not.toBe(atlas.text)
  })

  it("the HSL semantic layer agrees with the deck layer (no azure leftovers)", () => {
    // The [data-theme="sbr"] block (not the .command-shell one) drives the
    // Tailwind semantic tokens; the old Azure Current blues must be gone.
    expect(CSS).not.toContain("#7cc7e8")
    const m = CSS.match(/\[data-theme="sbr"\]\s*\{([\s\S]*?)\}/)
    expect(m).not.toBeNull()
    expect(m![1]).toContain("--primary:            175 84% 26%")
    expect(m![1]).not.toContain("212 92%")
    expect(m![1]).not.toContain("202 95%")
  })

  it("SBR has its own display treatment: teal kicker, upright hero, route line", () => {
    expect(CSS).toContain(".command-shell[data-theme=\"sbr\"] .atlas-flightdeck-head .atlas-kicker")
    expect(CSS).toContain(".sbr-route")
    // Part 5 — David asked for no italics on SBR. The Part 4 hero rule set
    // these headlines italic ("the road leans forward"); they are now
    // explicitly upright, and the blanket guard below catches every other
    // italic that could reach an SBR screen (<em> markers, Tailwind `italic`
    // notes in shared components). Hierarchy is weight, size and colour only.
    expect(CSS).not.toContain("font-style: italic")
    expect(CSS).not.toContain("font-style:italic")
    expect(CSS).toContain(
      '.command-shell[data-theme="sbr"] .report-hero h1 { font-style: normal !important; }',
    )
    expect(CSS).toContain(
      '.command-shell[data-theme="sbr"] em,\n.command-shell[data-theme="sbr"] i,\n.command-shell[data-theme="sbr"] .italic { font-style: normal !important; }',
    )
    // Figures stay upright — an italic tabular figure is a misprint.
    expect(CSS).toContain(".command-shell[data-theme=\"sbr\"] .atlas-total")
    expect(CSS).toMatch(/\.command-shell\[data-theme="sbr"\] \.atlas-total,[\s\S]*?font-style: normal !important/)
  })

  it("the SBR loader and seal wear Aqua Ground, not sky", () => {
    expect(CSS).toContain(".premium-loader.is-sbr { --loader-accent:#0f766e;--loader-accent-2:#0284c7;background:linear-gradient(180deg,#bfe9dd,#ffffff);color:#0b2b23")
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

describe("SBR aqua ground (Part 4)", () => {
  // David's verdict on Part 3: the dark harbour chart "reads poo sick" —
  // murky, sickly green-brown. Part 4 inverts SBR to light aqua fading into
  // white. The chart idea survives, but only in light tints — a faint aqua
  // graticule, a pale horizon glow, contours in light aqua on white — while
  // Atlas stays flat document ink. These assertions pin the light ground
  // and that no dark ground survives anywhere in the SBR rules.

  /** Bodies of every `.command-shell[data-theme="…"] { … }` block. */
  function themeBlocks(theme: "atlas-core" | "sbr"): string[] {
    const out: string[] = []
    const re = new RegExp(
      `\\.command-shell\\[data-theme="${theme}"\\](?:\\s+\\.[a-z-]+)*\\s*\\{([\\s\\S]*?)\\}`,
      "g",
    )
    for (const m of CSS.matchAll(re)) out.push(m[1])
    return out
  }

  it("SBR's shell ground is aqua teal fading into white, with a light graticule", () => {
    const blocks = themeBlocks("sbr")
    expect(blocks.length).toBeGreaterThan(0)
    const ground = blocks.find((b) => b.includes("background-image"))
    expect(ground, "missing SBR shell background-image rule").toBeDefined()
    // Aqua fall: clear aqua at the top fading to white at the bottom.
    expect(ground).toContain("linear-gradient(180deg, #a9e2d4 0%, #d3f1e8 34%, #f2fbf7 68%, #ffffff 100%)")
    // Graticule: a chart grid on both axes, in a light aqua tint.
    expect(ground).toContain("repeating-linear-gradient(0deg, rgb(13 148 136 / .07) 0 1px, transparent 1px 64px)")
    expect(ground).toContain("repeating-linear-gradient(90deg, rgb(13 148 136 / .07) 0 1px, transparent 1px 64px)")
    // Horizon: aqua glow band fading out 220px down from the top.
    expect(ground).toContain("rgb(20 184 166 / .12)")
    // The token is the light aqua ground — the gradient is built on it.
    expect(ground).toContain("background-color: #dff3ec")
  })

  it("no dark harbour ground survives in any SBR rule", () => {
    for (const block of themeBlocks("sbr")) {
      for (const dark of ["#04120e", "#0a1e17", "#0a2e22", "#020d0a", "#0e2a20", "#061712"]) {
        expect(block, `dark ground ${dark} still in an SBR rule`).not.toContain(dark)
      }
    }
    // The flightdeck fallback, the button and the loader are light too.
    expect(CSS).not.toContain("var(--deck-surface, #0a1e17)")
    expect(CSS).not.toContain('.premium-loader.is-sbr { --loader-accent:#2dd4bf')
  })

  it("Atlas has no chart layer anywhere — its ground stays flat ink", () => {
    for (const block of themeBlocks("atlas-core")) {
      expect(block).not.toContain("repeating-linear-gradient")
      expect(block).not.toContain("repeating-radial-gradient")
      expect(block).not.toContain("background-image")
    }
    expect(CSS).not.toContain('[data-theme="atlas-core"] .atlas-flightdeck')
  })

  it("SBR's flightdeck is an aqua chart with light bathymetric contours", () => {
    const m = CSS.match(
      /\.command-shell\[data-theme="sbr"\] \.atlas-flightdeck\s*\{([\s\S]*?)\}/,
    )
    expect(m, "missing SBR flightdeck rule").not.toBeNull()
    // Contours: concentric rings out from the destination corner, in a
    // light aqua tint on white.
    expect(m![1]).toContain("repeating-radial-gradient(ellipse 900px 420px at 88% -10%")
    expect(m![1]).toContain("rgb(13 148 136 / .10)")
    // The graticule runs through the hero too.
    expect(m![1]).toContain("repeating-linear-gradient(0deg, rgb(13 148 136 / .05)")
    // The Part 2 washes survive underneath, at half strength.
    expect(m![1]).toContain("rgb(45 212 191 / .10)")
    expect(m![1]).toContain("rgb(125 211 252 / .12)")
    // White surface under the chart, not harbour ink.
    expect(m![1]).toContain("var(--deck-surface, #ffffff)")
    // The head must be transparent, or the chart is painted behind an
    // opaque panel and nobody sees it — which is what happened to the
    // Part 2 wash.
    expect(CSS).toContain(
      '.command-shell[data-theme="sbr"] .atlas-flightdeck-head { background: transparent !important; }',
    )
  })

  it("SBR's rail, topbar, well, foot and bays carry the aqua chart; all of it static", () => {
    for (const sel of [
      '.command-shell[data-theme="sbr"] .atlas-sidebar',
      '.command-shell[data-theme="sbr"] .atlas-topbar',
      '.command-shell[data-theme="sbr"] .atlas-flightdeck-grid',
      '.command-shell[data-theme="sbr"] .atlas-flightdeck-foot',
    ]) {
      expect(CSS, `${sel} missing`).toContain(sel)
    }
    // Bays: white cards settling into pale aqua, with a 1px deep-teal
    // waterline inset on top — and soft teal-tinted shadows, not black ink.
    expect(CSS).toContain("linear-gradient(180deg, #ffffff 0%, #f4fbf8 100%)")
    expect(CSS).toContain("inset 0 1px 0 rgb(13 148 136 / .25)")
    expect(CSS).toContain("rgb(11 43 35 / .07)")
    // The primary button is deep teal with white text (≈5.9:1), not lagoon
    // teal with ink text.
    expect(CSS).toContain('.command-shell[data-theme="sbr"] .btn-brand { background: var(--deck-accent, #0f766e); color: #ffffff; }')
    // Static by construction: background layers only, no animation on any
    // chart rule, so there is nothing for prefers-reduced-motion to disable.
    // (The pre-existing `@keyframes chart-enter` is the chart component's
    // own entrance, not a background treatment — it is untouched here.)
    for (const block of themeBlocks("sbr")) {
      expect(block).not.toContain("animation")
    }
  })

  it("SBR's light status tints are deepened so they read on white", () => {
    expect(CSS).toContain('.command-shell[data-theme="sbr"] .text-red-400 { color: #dc2626 !important; }')
    expect(CSS).toContain('.command-shell[data-theme="sbr"] .text-green-400 { color: #15803d !important; }')
    expect(CSS).toContain('.command-shell[data-theme="sbr"] .text-amber-400 { color: #b45309 !important; }')
    // Part 5 — .text-danger is the same story: the light coral from the dark
    // book read as pale pink on white, which left the compliance stale-data
    // banner nearly unreadable. Only the text deepens; the pale bg/border
    // tints stay.
    expect(CSS).toContain('.command-shell[data-theme="sbr"] .text-danger { color: #b91c1c !important; }')
  })
})

describe("SBR declutter (Part 5)", () => {
  // David's brief: "Remove the clutter on sbr, move the design and don't use
  // italics." The aqua identity is untouched — same ground, accent, route
  // line, contours and graticule (pinned above) — but each fact is stated
  // once, each screen leads with one thing, and nothing leans. These
  // assertions pin the removals so a later pass can't quietly re-add them.

  it("the hero states each FX fact once — no EUR/SGD repeat in the FX line", () => {
    const sbr = read("components/sbr/sbr-dashboard.tsx")
    // The freshness block above keeps EUR/SGD + the DBMFE sentence + the
    // snapshot/live provenance; the FX line below it keeps USD/SGD only.
    // (The freshness block's own "Values & weights" line has no leading
    // bullet; the FX line's copy did — that bullet is what this pins.)
    expect(sbr).toContain("atlas-fx-line")
    expect(sbr).not.toContain("EUR/SGD <b>{d.eurSgdRateInfo")
    expect(sbr).not.toContain("· Values &amp; weights")
    expect(sbr).toContain("Values &amp; weights: snapshot")
    expect(sbr).toContain("USD/SGD")
  })

  it("the cockpit no longer stacks the window banner over the next-move card", () => {
    const sbr = read("components/sbr/sbr-dashboard.tsx")
    expect(sbr).not.toContain("Buying window is open")
    // The terminal "you're done" state stays — nothing else states it — and
    // the next-move card still carries the window chip.
    expect(sbr).toContain("You&apos;re done for")
    expect(sbr).toContain("NextMovePreviewCard")
  })

  it("the cockpit's restated link plates are gone; the report actions stay", () => {
    const sbr = read("components/sbr/sbr-dashboard.tsx")
    expect(sbr).not.toContain("Flexible medium-term compounding")
    expect(sbr).not.toContain("Read the full constitution")
    expect(sbr).not.toContain("Flexible growth mode")
    expect(sbr).not.toContain("There is no automatic value phase")
    // The Decision Journal is a tool, not a teaser — it stays.
    expect(sbr).toContain("DECISION JOURNAL")
    expect(sbr).toContain("Road Report")
    expect(sbr).toContain("DownloadReportCard")
  })

  it("the cycle badge is a flat status line under SBR, not a floating plate", () => {
    expect(CSS).toContain(
      '.command-shell[data-theme="sbr"] .cycle-badge { border: 0 !important; background: transparent !important; box-shadow: none !important; padding: 0 !important; min-height: 0 !important; }',
    )
  })

  it("the forecast tiles sit directly on the ground — no plate inside a plate", () => {
    expect(CSS).toContain(
      '.command-shell[data-theme="sbr"] .forecast-deck > div:first-child { background: transparent !important; border: 0 !important; box-shadow: none !important; padding: 0 !important; }',
    )
  })

  it("the SBR forecast drops the restated compliance plate and the off-topic guide", () => {
    const forecast = read("app/forecast/page.tsx")
    expect(forecast).not.toContain("Compliance & Watch Status")
    expect(forecast).not.toContain('<RebalancingGuide portfolio="silicon-brick-road" />')
    // Atlas keeps both — the removal is SBR-only.
    expect(forecast).toContain('<RebalancingGuide portfolio="atlas-core" />')
  })

  it("the SBR contributions page leads with the money, not the manual", () => {
    const page = read("app/contributions/page.tsx")
    // Atlas still renders the guide at the top; SBR renders it after the
    // cash-bank history at the bottom, so the page leads with the money.
    expect(page).toContain("{!isSbr && <RebalancingGuide portfolio=\"atlas-core\" />}")
    expect(page).toContain("{isSbr && <RebalancingGuide portfolio=\"silicon-brick-road\" />}")
    expect(page.indexOf("{isSbr && <RebalancingGuide")).toBeGreaterThan(
      page.indexOf("CashBankHistory entries"),
    )
    expect(page.indexOf("{!isSbr && <RebalancingGuide")).toBeLessThan(
      page.indexOf("Added this year"),
    )
  })

  it("no SBR screen renders an italic — source-level check on SBR-owned files", () => {
    // The CSS guard is pinned above; this catches a source italic that the
    // guard would only paper over. The decision-ladder note lost its
    // `italic` class in Part 5; the shared components it sits beside
    // (execution-plan, update-portfolio-modal) keep theirs for Atlas and
    // are neutralised on SBR screens by the guard alone.
    const ladder = read("components/next-move/sbr-decision-ladder-card.tsx")
    expect(ladder).not.toContain("italic")
    const dash = read("components/sbr/sbr-dashboard.tsx")
    expect(dash).not.toMatch(/font-style:\s*italic/)
    expect(dash).not.toContain(" italic ")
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
