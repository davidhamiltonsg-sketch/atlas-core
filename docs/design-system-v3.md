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
- SBR keeps the same ink register and architecture; only its accent cools
  (sky `#7cc7e8`, mint second accent), so the two books read as siblings of
  one document, not two different apps.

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

| token | Atlas Core | Silicon Brick Road |
|---|---|---|
| --deck-bg (page) | #050710 ink | #050710 |
| --deck-rail | #080b16 | #080b16 |
| --deck-surface (cards) | #0d111c | #0d111c |
| --deck-elevated | #131828 | #131828 |
| --deck-line (hairline) | #1d2536 | #1d2536 |
| --deck-line-hi | #2c3850 | #2c3850 |
| --deck-text | #edeff3 | #edeff3 |
| --deck-soft (secondary) | #8890a3 | #8890a3 |
| --deck-faint (small labels) | #7e879c | #7e879c |
| --deck-accent | #a897ff lavender | #7cc7e8 sky |
| --deck-accent-2 | #c9a668 gold | #5fd9c0 mint |
| --deck-signal (live dot) | #5fd9c0 mint | #5fd9c0 |
| --deck-positive | #5fd9c0 mint | #5fd9c0 |
| --deck-negative | #ff8f8f coral | #ff8f8f |
| --deck-warn | #e0ac6c | #e0ac6c |
| --deck-gold | #c9a668 | #c9a668 |

Shadows are dark ambient now:
`0 1px 2px rgb(0 0 0/.45), 0 16px 40px -18px rgb(0 0 0/.65)`.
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
