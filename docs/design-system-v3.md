# Atlas Design System v3 — "Constitution Ink"

The visual system for Atlas Core as of the design overhaul on branch
`atlas-design-v3-wow`, from main including PR #131 (merge commit `5f721eb`,
design v2 "Ledger"). Behaviour and data logic are unchanged; this document
describes appearance only.

## Direction — the reference is the constitution itself

David sent the Atlas constitution document page
(`public/atlas-core-constitution.html`, v1.3) as the reference for v3, with no
comment, right after asking for "wow". That page — not the warm-paper Ledger
look of v2 — is the register the whole app now lives in:

- Deep ink `#050710`, panel `#0d111c`, raised `#131828`, hairline `#1d2536`.
- Text `#edeff3`, body `#c7ccd6`, muted `#8890a3`.
- Lavender accent `#a897ff`, gold `#c9a668`, mint `#5fd9c0`, coral `#ff8f8f`.
- Newsreader serif display + Inter sans body. The document's hero is a gold
  kicker with a 26px gold rule, a large white serif headline
  ("One book, five vehicles, one number that matters in 2045."), grey-blue
  body copy, and a stats row of serif numbers under hairlines.
- SBR is its own book in the same register — "Harbour Ink" (Part 2, Nov 2026),
  "Harbour Chart" ground (Part 3, Nov 2026), "Aqua Ground" (Part 4, Nov 2026),
  "Declutter" (Part 5, Nov 2026): harbour-teal ink ground `#04120e` in
  Parts 2–3, then inverted in Part 4 to light aqua teal fading into white —
  aqua `#a9e2d4` at the top to white at the bottom, deep-teal accent
  `#0f766e`, sky `#0284c7` as second accent, teal kickers, upright serif hero
  headlines (Part 5 removed the Part 4 italics), and a route/waymark line in
  the hero instead of Atlas's gold rule. Gold `#c9a668` stays shared — it is
  the house gold (crest filigree, seal, the golden home at the road's end).
  Part 2 made the books distinguishable by background tint; Part 3 makes them
  distinguishable by background *character* — Atlas is flat document ink,
  SBR is a harbour chart (depth gradient, chart graticule, horizon glow,
  bathymetric contours), readable before any accent is read; Part 4 keeps the
  chart character but inverts the book to light, because the dark chart read
  murky — aqua teal fading into white, white cards, dark teal-ink text. Part 5
  keeps the aqua identity and removes the clutter — each fact stated once,
  each screen leading with one thing. See "SBR — Harbour Ink" below.

Two real faces again (serif display + sans body). The v2 single-family rule
was a reaction to Fraunces/Manrope/IBM Plex Mono reading as inconsistent —
the reference David sent uses exactly Newsreader + Inter, so v3 follows the
reference. Figures stay `tabular-nums` (Inter carries tabular figures).

One deliberate deviation from the reference: the document's faintest label
grey `#565f76` fails AA contrast on ink at small sizes, so app labels use
`#7e879c` (`--deck-faint`) instead. The document is a reading page; the app
is an instrument.

## Tokens

Per-portfolio `--deck-*` tokens in `app/globals.css` (single source of truth,
in the `.command-shell[data-theme]` blocks; the same Atlas values are also
declared at `:root` so pages outside the shell — login, forgot/reset
password, error states — render in ink instead of falling back to light):

| token | Atlas Core | Silicon Brick Road (Part 4, Aqua Ground) |
|---|---|---|
| --deck-bg (page) | #050710 ink | #dff3ec pale aqua |
| --deck-rail | #080b16 | #c8ece1 |
| --deck-surface (cards) | #0d111c | #ffffff |
| --deck-elevated | #131828 | #f4fbf8 |
| --deck-line (hairline) | #1d2536 | #c3e2d6 |
| --deck-line-hi | #2c3850 | #93cfba |
| --deck-text | #edeff3 | #0b2b23 deep teal ink |
| --deck-soft (secondary) | #8890a3 | #4e7267 |
| --deck-faint (small labels) | #7e879c | #6d8a7f |
| --deck-accent | #a897ff lavender | #0f766e deep teal |
| --deck-accent-2 | #c9a668 gold | #0284c7 sky |
| --deck-signal (live dot) | #5fd9c0 mint | #0d9488 |
| --deck-positive | #5fd9c0 mint | #0f766e |
| --deck-negative | #ff8f8f coral | #dc2626 |
| --deck-warn | #e0ac6c | #b45309 |
| --deck-gold | #c9a668 | #c9a668 (shared house gold) |

(Parts 2–3 SBR was dark harbour ink: bg `#04120e`, rail `#061712`,
surface `#0a1e17`, accent lagoon `#2dd4bf`, sky `#7dd3fc`, text `#edeff3`.
Part 4 inverts it — see "Ground, Part 4" below.)

Shadows are dark ambient now:
`0 1px 2px rgb(0 0 0/.45), 0 16px 40px -18px rgb(0 0 0/.65)` — except under
SBR, where `--deck-shadow` is a soft teal-tinted shadow
(`0 1px 2px rgb(11 43 35 / .07), 0 16px 40px -18px rgb(11 43 35 / .16)`).
Primary button (`.btn-brand`) is constitution gold `#c9a668` with ink text
(≈7:1) — the one gold action in the register, instantly distinct from v2's
indigo button. Lavender stays for links, focus rings and active nav.

Sleeve colours are the constitution document's own palette
(`--vwra:#8aa4ff; --smh:#d68bff; --vfea:#5fd9c0; --mmlp:#e0ac6c;
--ibit:#f0c25e`), applied in `lib/constitutions.ts`, `lib/constants.ts`,
`lib/core-holdings.ts` and the mission-control inline map. Display only —
no calculation reads a colour. Chart series colours were brightened the same
way (base case lavender, savings grey `#8890a3`, status mint/coral/amber).

Print CSS (`@media print`) and PDF export colours are NOT changed — a
printed report is a light document by design.

## Bug fixes (photographed by David, 17 Nov, ~390px)

1. **Cockpit FX chip over the hero total.** The FX line lived inside
   `.atlas-freshness` as a `nowrap` flex item beside the snapshot text, so
   at phone width it ran long and printed across "S$149,901". The FX rate
   now has its own full-width row (`.atlas-fx-line`, in `app/page.tsx` and
   `components/sbr/sbr-dashboard.tsx`), the snapshot line wraps on its own,
   nothing in the head is `nowrap` or positioned over the value bay, and the
   total is `min-width:0` with `overflow-wrap`. The same pattern was fixed
   in the SBR dashboard, which had the identical construction.
2. **Compliance seal overflow.** "CANONICAL · CURRENT" and "Owner: David"
   were set in a 190px circle (132px on mobile) — the line was wider than
   the ring. The seal is now a rectangular **seal plate**
   (`.constitution-seal`): double gold border, version in large serif, and
   CANONICAL / CURRENT as two stacked lines with Owner below
   (`app/compliance/page.tsx`), width `min(260px, 100%)`. A circle can never
   be trusted to contain a line of text at every width; the plate cannot
   spill.
3. **Cockpit toolbar ragged (follow-up, 17 Nov).** The top row — "Refresh
   Live Prices" / "Closing Refresh" buttons and the "Normal" / "Window
   opens in 1d" status badges — sat in a `flex-wrap` row, so each plate
   sized itself to its own content: uneven widths and heights, the first
   button's label clipped at 390px. They are now **one grid**
   (`.cockpit-toolbar`): 2 equal columns on phones, 4 equal columns ≥900px,
   every cell the same width/height/radius/padding, labels wrapping to two
   lines inside their cell instead of clipping. Both buttons and both
   badges share the plate treatment (14px radius, 56px minimum height):
   `.deck-button-refresh` is a plate, not a pill, and `.cycle-badge` is
   vertically centred the same way. `RefreshPricesButton` returns a
   fragment so the button itself is a grid cell; its result toast spans
   the full row (`.cockpit-toolbar-note`). The same plate pattern was
   applied to the Compliance status cards (see § Type scale below).
4. **Type scale drift (follow-up, 17 Nov).** The Compliance hero card held
   an 18px heading, a 30px gold "Review" and 14px body in one card; the
   Cockpit value-stats labels were 10px against 17px values and the donut
   legend 11px. There is now **one scale** (below) and every screen was
   audited to it — Cockpit, SBR cockpit, Compliance (hero, indicators,
   risk metrics, rules, actions), Login, donut legend/centre. No one-off
   `px` font-sizes remain in those files (login input text stays at the
   standard 14px form-control size, which is not a hierarchy role).
   The same pass later covered the two auth pages and the topbar, which
   were still on raw Tailwind sizes (forgot/reset `text-xl` headings,
   topbar `text-xl` page title): their headings are now `type-h3` /
   `type-h2`, body copy `type-small`, labels and links `type-caption`.
   Secondary screens (Forecast, Risk, Settings, Portfolio, admin) still
   carry raw Tailwind sizes and have NOT been audited to the scale —
   that is a separate pass, not part of this PR.

## Type scale — one scale, one role each

Tokens in `:root` (`app/globals.css`), with `.type-*` utility classes.
Serif is for display / H1 / hero figures only; everything else is Inter.

| role | token | size | weight | line-height | used for |
|---|---|---|---|---|---|
| display | --type-display | clamp(34px, 4vw, 62px) | 500 serif | 1.02 | hero headline / hero total |
| H1 | --type-h1 | clamp(28px, 3vw, 44px) | 500 serif | 1.05 | page hero heading, login wordmark |
| H2 | --type-h2 | clamp(20px, 2vw, 26px) | 800 | 1.15 | card hero / big status word / large figure |
| H3 | --type-h3 | 17px | 700 | 1.25 | card & section title |
| sub-heading | --type-sub | 15px | 650 | 1.35 | sub-heading — body size, heavier weight |
| body | --type-body | 15px | 400 | 1.55 | running text |
| small | --type-small | 13px | 400 | 1.5 | secondary text, badges, buttons |
| caption | --type-caption | 12px | 400 | 1.45 | detail / legend / helper text |
| label | --type-label | 11px | 650, uppercase, .04em | 1.3 | eyebrow / kicker / table heading |

The key move is **sub-heading = body size, heavier weight**: a sub-heading
is a body line with authority, not a smaller heading. That is what stopped
the Compliance hero from needing three different sizes in one card. The
one measured exception is the donut centre total (`.donut-centre-total`):
the hole is 40% of the donut's smaller dimension, so at the narrow desktop
orbit-bay width (~220px wrapper) the hole is only ~88px and a fixed 20px
"S$149,901" spilled past the ring. The total now scales with the donut
itself — the wrapper is a size container and the total is
`min(20px, 6.8cqw)`, never wrapping — so it fits the hole at every width
(20px at 320px+, ~13px in the narrow bay). Fixed 17 Nov, after the
follow-up that first noted the spill.

## SBR — "Harbour Ink" (Part 2) → "Aqua Ground" (Part 4)

SBR's theme, in the same editorial register as Atlas v3 "Constitution
Ink" (serif display, one type scale, same plate geometry, same shell
architecture) but unmistakably its own book. The old v3 SBR was Atlas with a
cooler accent — same ink ground, sky `#7cc7e8` where Atlas had lavender —
which is why the two books could be confused at a glance. Harbour Ink
(Part 2) changed the ground itself, not just the accent — and Part 4
inverts it to light (see "Ground, Part 4" below), so SBR is now the bright
book against Atlas's dark one:

- **Ground:** harbour-teal ink `#04120e` (page), `#061712` (rail),
  `#0a1e17` (cards), `#0e2a20` (raised), hairline `#1b3128`. Against
  Atlas's violet ink `#050710` / `#0d111c` / `#1d2536`, the books are
  distinguishable by background tint alone, before any accent is read.
- **Ground, Part 3 — "Harbour Chart" (Nov 2026).** David's verdict on Part 2
  was that SBR's background still felt like Atlas's, and he was right: a
  flat `#04120e` against a flat `#050710` is a tint difference, not a
  different ground. Part 3 gives SBR a ground with character, while Atlas
  stays flat document ink — nothing on it, exactly as v3 left it:
  - **Depth gradient:** the shell ground falls from shallow teal `#0a2e22`
    at the top-left to deep `#020d0a` at the bottom
    (`linear-gradient(160deg, #0a2e22 0%, #04120e 45%, #020d0a 100%)`), so
    the page visibly lightens toward the horizon and deepens as it falls.
    Atlas is uniform `#050710` top to bottom.
  - **Graticule:** a faint 64px chart grid in lagoon teal at 5%
    (`repeating-linear-gradient` on both axes) across the shell ground, the
    sidebar rail, the flightdeck and its well and foot — the graph paper a
    navigator plots a course on. It reads in the gutters and behind the
    panels; it is the texture difference, not a tint.
  - **Horizon glow:** a sky-teal band fading out 220px down from the top of
    the shell (160px on the rail, 72px on the topbar) — the light over the
    water. Atlas has no top band; the topbar is the horizon strip.
  - **Bathymetric contours:** the flightdeck carries concentric rings in
    lagoon teal at 8%, repeating every 124px out from the destination
    corner (`repeating-radial-gradient(ellipse 900px 420px at 88% -10%, …)`),
    like depth lines on a harbour chart. The Part 2 teal/sky washes survive
    underneath, at the same strength.
  - **The head had to go transparent — and the wash needed `!important`.**
    The Part 2 wash never actually showed, twice over: the shell's flat
    `background: var(--deck-surface) !important` on `.atlas-flightdeck`
    overrode it (`!important` beats the higher-specificity SBR rule), and
    the head's opaque surface would have covered it anyway. Under SBR the
    head is `background: transparent` and the chart background carries
    `!important`, so the chart shows through the whole hero. Atlas's head
    stays opaque surface.
  - **Layered panels:** the three bays get a shallow-water fall
    (`#0d251c` → `#0a1e17`) and a 1px lagoon waterline inset along the top
    (`inset 0 1px 0 rgb(45 212 191 / .16)`) — the only bright edge in the
    book. Geometry is unchanged: same radius, border and grid; the
    waterline is an inset shadow, not a border, so no plate moves.
  - **Static by construction:** every Part 3 layer is a background image —
    no animation, no keyframes, nothing for `prefers-reduced-motion` to
    disable. `--deck-bg` stays `#04120e` (token, loader and computed ground
    unchanged); the chart is built on top of it. Covered by
    `__tests__/sbr-theme.test.ts` ("SBR harbour-chart background") and
    `e2e/theme-entrance.spec.ts` (computed `backgroundImage`: SBR paints
    the chart, Atlas computes `none`).
- **Ground, Part 4 — "Aqua Ground" (Nov 2026).** David's verdict on Part 3
  was that the dark harbour chart "reads poo sick" — murky, sickly
  green-brown. He was right: near-black teal with bright-teal lines is a
  swamp at a glance. Part 4 inverts the book to light aqua fading into
  white, while Atlas stays flat document ink — nothing on it, exactly as
  v3 left it:
  - **Aqua fall:** the shell ground falls from clear aqua `#a9e2d4` at the
    top through pale aqua `#d3f1e8` / `#f2fbf7` to white `#ffffff` at the
    bottom (`linear-gradient(180deg, #a9e2d4 0%, #d3f1e8 34%, #f2fbf7 68%,
    #ffffff 100%)`). The page visibly lightens as it falls. Atlas is
    uniform `#050710` top to bottom.
  - **Graticule, light:** the same faint 64px chart grid, now in deep teal
    at 7% (`repeating-linear-gradient` on both axes) across the shell
    ground, the sidebar rail, the flightdeck and its well and foot. At
    light values it stays clean — pale lines on pale aqua, never muddy.
  - **Horizon glow:** an aqua band fading out 220px down from the top of
    the shell (160px on the rail, 72px on the topbar) — the light over the
    water. Atlas has no top band; the topbar is the horizon strip.
  - **Bathymetric contours, light:** the flightdeck keeps the concentric
    rings in the same geometry (every 124px out from the destination
    corner), now in deep teal at 10% on white — chart paper, not depth
    lines in dark water. The Part 2 teal/sky washes survive underneath at
    half strength, as pale aqua/sky tints.
  - **A light ground means light tokens too.** A white ground with the old
    dark-book tokens would be unreadable (near-white text on white), so
    Part 4 flips the whole SBR token set in `app/globals.css`: ground
    `#dff3ec`, rail `#c8ece1`, cards white `#ffffff`, hairline `#c3e2d6`,
    text dark teal ink `#0b2b23`, secondary text muted teal-grey `#4e7267`.
    Accent deepens from lagoon `#2dd4bf` to `#0f766e` (second accent sky
    `#7dd3fc` → `#0284c7`) so kickers, links and buttons stay AA-legible
    as text on white; the old lagoon survives only as a pale wash tint,
    never as text. Status text deepens with it (positive `#0f766e`,
    negative `#dc2626`, warn `#b45309`). The HSL semantic layer
    (`[data-theme="sbr"]`) flips the same way — pale-aqua background,
    deep-teal-ink foreground, white cards, `--primary` `175 84% 26%`.
  - **Layered panels, light:** the three bays are white cards settling
    into pale aqua (`#ffffff` → `#f4fbf8`) with a 1px deep-teal waterline
    inset along the top (`inset 0 1px 0 rgb(13 148 136 / .25)`). Geometry
    is unchanged: same radius, border and grid; the waterline is an inset
    shadow, not a border, so no plate moves.
  - **Shadows soften:** the generic `--deck-shadow` is black ink — right
    on Atlas, dirt on white — so SBR overrides it with a teal-tinted
    shadow at a fraction of the weight
    (`0 1px 2px rgb(11 43 35 / .07), 0 16px 40px -18px rgb(11 43 35 / .16)`).
  - **Light tints that would wash out are deepened under SBR:** status
    lines written in `text-red-400` / `text-green-400` / `text-amber-400`
    (and `text-sky-300` hovers) take dark legible equivalents in
    `app/globals.css`, scoped to `[data-theme="sbr"]` — Atlas keeps the
    light tints, which read on ink.
  - **Static by construction:** every Part 4 layer is a background image —
    no animation, no keyframes, nothing for `prefers-reduced-motion` to
    disable. `--deck-bg` is `#dff3ec` now (token, loader and computed
    ground are the light aqua); the gradient is built on top of it. The
    loader (`.premium-loader.is-sbr`) follows: aqua-to-white, dark text.
    Covered by `__tests__/sbr-theme.test.ts` ("SBR aqua ground") and
    `e2e/theme-entrance.spec.ts` (computed `backgroundImage`: SBR paints
    the aqua chart, Atlas computes `none`).
- **Accent:** deep teal `#0f766e` (the road's lit course), second accent
  sky `#0284c7` (the horizon it climbs toward). The HSL semantic layer
  (`[data-theme="sbr"]` in `app/globals.css`) agrees — `--primary` is the
  same teal, so a `bg-primary` / `text-info` outside the `.command-shell`
  overrides renders teal, never the retired azure. (Parts 2–3 the accent
  was lagoon `#2dd4bf` with sky `#7dd3fc` — text on ink. On white it
  washed out, so Part 4 deepened it.)
- **Shared gold:** `--deck-gold` stays `#c9a668` on both books. Gold is the
  house gold — crest filigree, crown, cradle, the golden home at the road's
  end, the seal plate, the Universe bridge — so the two books still read as
  one house, two constitutions. Semantic status is no longer shared: the
  dark book's mint/coral/amber text colours wash out on white, so SBR
  deepens them (positive `#0f766e`, negative `#dc2626`, warn `#b45309`).
  Only identity colours and gold differ otherwise.
- **Display treatment:** SBR kickers go teal with a teal rule — the head
  kicker (Atlas: gold) and the value-bay kicker (Atlas: grey) — hero
  headlines are upright Newsreader (Part 5 removed the Part 4 italics — the
  road no longer leans; hierarchy is weight, size and colour only), and the
  hero carries a **route line** (`.sbr-route` in
  `components/sbr/sbr-dashboard.tsx`): a hairline track with four waymarks,
  the last one lit as the destination, popping in with the entrance. Atlas's
  hero carries the gold rule instead. Figures stay upright on both books —
  an italic tabular figure is a misprint, not a flourish.
- **Wash and button:** the flightdeck's ground is the aqua chart under
  SBR (contours + graticule + teal/sky washes on white, head transparent so
  it shows) and flat surface under Atlas, and the primary button is deep
  teal with white text (≈5.9:1) instead of gold. The loader
  (`.premium-loader.is-sbr`) follows the aqua ground; the seal (`--seal`,
  mid teal) is unchanged from Part 2 — it reads on white too.
- **Forecast:** the live forecast chart's base series (the book's own
  expected path) wears the active portfolio's accent via
  `var(--deck-accent)` — lavender on Atlas, teal on SBR. The other series
  keep their scenario colours.
- **Unchanged:** currency and labels (SGD, EUR/SGD line, snapshot-vs-live),
  the type scale, plate alignment, the PR #132 fixes, and the honesty
  contract. The SBR crest (brick road, golden home, silicon traces) is
  unchanged — the theme is the frame around it, not a new mark.
- **Ground, Part 5 — "Declutter" (Nov 2026).** David's brief: "Remove the
  clutter on sbr, move the design and don't use italics." Part 5 is a design
  move, not a rebrand: the aqua identity is untouched — same ground, accent,
  route line, contours and graticule — but the book gets quieter. Each fact
  is stated once, each screen leads with one thing, and nothing leans:
  - **No italics anywhere on SBR.** The Part 4 hero rule set the cockpit,
    governance, portfolio and report hero headlines italic; Part 5 makes
    them explicitly upright (`font-style: normal !important`, same selector
    list, `app/globals.css`), and adds a blanket SBR-scoped guard
    (`.command-shell[data-theme="sbr"] em, … i, … .italic
    { font-style: normal !important; }`) that neutralises every other italic
    that could reach an SBR screen — the `<em>` band-track markers on
    Compliance, the bare `<i>` markers (route waymarks, donut strips, the
    sidebar dot — all text-free, so the guard changes nothing visible on
    them, but makes the claim literally true in computed style), the Tailwind
    `italic` notes in shared components
    (`components/dashboard/execution-plan.tsx`, the import modals). Those
    shared components keep their source italics for Atlas; the guard only
    applies under the SBR theme. The one SBR-owned source italic — the
    decision-ladder note in
    `components/next-move/sbr-decision-ladder-card.tsx` — lost its `italic`
    class as well. Email HTML (`lib/email.ts`) still uses italics; it is
    not a screen, and it is out of scope. The Newsreader italic axis is
    still loaded in `app/layout.tsx` (shared with Atlas) — harmless, and
    removing it would touch Atlas's font stack, so it stays.
  - **Cockpit hero, one statement per fact.** The freshness block and the
    FX line underneath it repeated each other almost verbatim (EUR/SGD
    rate, the DBMFE sentence, the values/weights provenance line). The FX
    line now carries USD/SGD only; EUR/SGD + DBMFE + provenance live once,
    in the freshness block (`components/sbr/sbr-dashboard.tsx`). The hero
    subline ("Value, performance, ownership…") is cut — the page shows all
    of that — and the kicker shortens from "SILICON BRICK ROAD · LIVE
    PORTFOLIO POSITION" to "LIVE PORTFOLIO POSITION": the book name already
    sits in the topbar and the rail. The cycle badge (`.cycle-badge`) stops
    being a floating bordered plate beside Update Values; under SBR it is a
    flat status line (dot + text, no border/background/shadow), so the hero
    has one plate — the button — instead of two.
  - **Cockpit banners and plates, deduplicated.** The amber "Buying window
    is open" banner restated the WHAT'S NEXT card's own "WINDOW OPEN ·
    Closes 30 Nov" chip directly below it, so it is removed; the terminal
    "you're done" state, the EME banner and the snapshot-age warnings stay,
    because nothing else states them. The constitution teaser plate and the
    "Flexible growth mode" plate are removed — both restated what the rail
    and the compliance page already carry — while the Decision Journal
    (a tool, not a teaser), the Road Report and the PDF download stay. The
    cockpit now ends on the two things only it can do.
  - **Contributions leads with the money.** The "How to Rebalance" guide
    sat above the figures on a money-in ledger page; for SBR it moves below
    the cash-bank history (`app/contributions/page.tsx` — Atlas keeps it at
    the top). In the empty state the "no broker connection" info plate is
    hidden, because the "No contributions recorded yet" plate below it
    already says to add a deposit via manual entry; once records exist the
    plate returns — it explains *why* tracking is manual.
  - **Forecast loses its restatements.** The "Compliance & Watch Status"
    link plate restated the two tiles above it (S$1,000/month, 8.4% p.a.)
    and the sidebar already links to Compliance, so it is removed from the
    SBR forecast, as is the rebalancing guide (off-topic on a page of
    growth ranges; it stays on contributions). Atlas keeps both. The
    forecast deck's first child was a plate wrapped around three stat
    tiles — a plate inside a plate — so under SBR the outer plate goes away
    (`.forecast-deck > div:first-child` flattened in `app/globals.css`)
    and the tiles sit directly on the aqua ground.
  - **Compliance, legibility only.** The stale look-through banner's
    `text-danger` was the light coral from the dark book — pale pink on
    white, nearly unreadable. Under SBR it deepens to `#b91c1c` (pale
    bg/border tints stay), finishing the job Part 4 started on
    `.text-red-400` / `.text-green-400` / `.text-amber-400`. No structural
    change: the compliance dashboard header is shared with Atlas, so its
    restated overall-status line is deliberately left alone.
  - **Deliberately left unchanged:** the 390px first-paint overlap (hero
    total half-hidden behind the fixed mobile bottom nav until scrolled) is
    a pre-existing layout bug, not clutter — out of scope for this pass.
    The holdings ledger, the governance seal, the donut legend, the
    probability engine and the rule register are data, not decoration, and
    stay as they are. Covered by `__tests__/sbr-theme.test.ts` (new "SBR
    declutter (Part 5)" block) and the before/after screenshots in the PR.

Login stays portfolio-neutral by design (see the login section): the page
now shows the Atlas Universe mark (two interlocking rings, one gold star)
instead of the Atlas Core crest, so it reads as the front door to both
books, not as Atlas Core's login. No portfolio name, mark or email
placeholder leaks pre-login.

## Entrance animation — donut + login (follow-up, 17 Nov)

- **Donut** (`components/charts/allocation-donut.tsx` + `.donut-enter` /
  `.donut-centre` in `globals.css`): on load the rings sweep in — outer
  ring 800ms from 100ms, inner ring 800ms from 250ms (Recharts
  `animationBegin`/`animationDuration`) — while the whole wheel fades and
  settles from 96% scale (700ms) and the centre total fades in last
  (450ms delay) with the number counting up behind it (`AnimatedNumber`
  delay 300ms / 900ms). Total entrance ~900ms, then fully static: the
  wheel never spins and no data animates.
- **Login** (`app/login/page.tsx` + `.login-anim` / `.login-d1`–`.login-d4`):
  the same staged reveal — mark/wordmark first, form card second, forgot
  link third, footer last — each rising 12px and fading in over 600ms,
  staggered 100ms apart. The mark itself also resolves (`.brand-resolve`,
  scale 85% → 100%, Part 2), as does the sidebar crest.
- **Reduced motion**: `prefers-reduced-motion: reduce` disables
  `.donut-enter`, `.donut-centre` and `.login-anim` in CSS, and
  `AnimatedNumber` already renders its final value without counting up.
  The ring sweep is JS-driven (Recharts), so the CSS query alone cannot
  stop it — `allocation-donut.tsx` reads reduced motion as external store
  state (`useSyncExternalStore`, server snapshot false so hydration stays
  consistent) and renders both rings static (`isAnimationActive={false}`). Reduced-motion users
  get the settled end state instantly.

## Entrance animation — cockpit (Part 2)

- **Cockpit** (`app/page.tsx`, `components/sbr/sbr-dashboard.tsx`,
  `.cockpit-enter` / `.cockpit-enter-d1`–`.cockpit-enter-d8` /
  `.enter-rule` / `.brand-resolve` in `globals.css`): a proper entrance
  sequence on first load, not a spinner — toolbar plates land (d1), the
  kicker rule draws left-to-right while the headline and snapshot line rise
  (d1–d2), the hero total counts up (`AnimatedNumber` delay 250ms, so the
  number resolves as its bay lands), value stats, chart and orbit bays rise
  in turn (d3–d5), foot stats settle (d6). Longest beat ends ≈1.1s after
  paint; after that the page is fully static and readable — nothing loops,
  nothing pulses. The compliance hero rides the same classes (text d1, seal
  plate d2), and the SBR route-line waymarks pop in with it (d3).
- **Never a gate on data:** the entrance is pure CSS transform/opacity on
  server-rendered content. The real figures are in the DOM from first paint
  and animate in place — if data is slow, the skeleton underneath still
  shows; nothing is held hostage behind a fake loading state, and no JS
  timer decides when numbers may appear.
- **Builds on v3, doesn't replace it:** the donut sweep, login reveal and
  seal ring sweep are untouched, and the cockpit's outer sections still ride
  the existing `.reveal-stack` stagger — this is the inner choreography
  inside the flightdeck. Mount-based, like the donut/login entrances: it
  plays when the cockpit mounts, including on a client-side navigation back
  to the cockpit.
- **Reduced motion:** all entrance classes (`.cockpit-enter`,
  `.enter-rule::before`, `.brand-resolve`, `.sbr-route i`) are listed in the
  `prefers-reduced-motion` block, and `AnimatedNumber` / `AllocationDonut`
  honour it on the JS side — reduced-motion users get the settled end state
  instantly. Covered by `__tests__/sbr-theme.test.ts` (classes present in a
  reduced-motion block) and `e2e/theme-entrance.spec.ts` (emulated reduced
  motion: animation `none`, opacity 1 immediately).

## Screens

- **Cockpit hero** — ink panel with the document's faint violet/teal radial
  wash, gold kicker + 26px gold rule, Newsreader headline, oversized serif
  total (`clamp(44px, 11vw, 76px)`), value stats as the document's
  headline-stats row (serif numbers, hairline top/bottom), foot stats as
  serif figures. The FX strip is its own row (see above).
- **Allocation** — the donut stays (actual outer ring vs target inner ring),
  and beneath it a segmented bar shows the whole book at a glance: one
  segment per sleeve, width = actual %, plus a per-sleeve actual/target
  list (`components/charts/allocation-donut.tsx`).
- **Login** — ink with the faint violet wash, gold kicker + rule, serif
  "Atlas Universe" wordmark, grey-blue subcopy, panel card, ink-inset
  inputs, gold button, coral error tint. Still portfolio-neutral pre-login:
  no portfolio name, mark or email placeholder leaks (see `LOGIN_META`).
  Forgot/reset password and the global error page follow the same tokens.
- **Compliance** — governance hero in the same register (serif headline,
  gold kicker, seal plate), rule register / hierarchy / math / allocation
  cards as ink panels with serif headings. Stats rows get real bottom
  padding on mobile (32px) so a row can never sit cut off against the
  bottom nav or browser chrome.
- **Shell / bottom nav** — ink rail and topbar, active nav = accent tint
  with a 2px accent bar (desktop) / accent-tint pill (mobile bottom rail,
  dark panel, 54px targets).
- **Secondary screens** (portfolio, /next, mission control, reports,
  retirement, forecast, risk, settings, admin, contributions) follow the
  same system via the tokens and the `.atlas-shell` / `.command-shell`
  overrides — no page was left on the old light look. Hardcoded light
  fallbacks (`var(--deck-*, #F7F6F3)` etc.) and `bg-white` were flipped
  across `app/` and `components/`; the only light surfaces left are print
  and PDF export, deliberately.

## Snapshot vs live — honesty contract (unchanged)

- Every figure carries a source chip: `Snapshot · <date>` or `Live`.
  Never mixed silently. The FX strip keeps its source and staleness
  wording (`live (yahoo-live)` / `STALE fallback`); only its layout moved.
- FX/staleness banners: same wording, ink tints.

## Accessibility / motion

- AA contrast for text on ink (text `#edeff3`, muted `#8890a3`, faint
  `#7e879c`, gold `#c9a668`, lavender `#a897ff`, mint `#5fd9c0`).
- No flashing, no casino green/red: status is mint/coral/amber, used
  sparingly. The seal ring's single 1.5s sweep and the reveal-stack fade
  are the only motion; `prefers-reduced-motion` disables them as before.
- Focus-visible: 2px accent ring. Touch targets stay ≥44px (54px bottom nav).

## What v3 deliberately does not change

Allocations, constitutions, Monte Carlo, FX pipeline, auth, snapshot-vs-live
labelling, or any data logic. No new dependencies, credentials, users,
secrets or env vars. PR #130 (`atlas-sbr-fx-fixes`) is untouched.
