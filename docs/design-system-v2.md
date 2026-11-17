# Atlas Design System v2 ("Ledger")

The visual system for Atlas Core as of the design overhaul (branch `atlas-design-overhaul`, from main `df515067`). One typeface, warm-paper surfaces, one restrained accent per portfolio. Behaviour and data logic are unchanged; this document describes appearance only.

## Direction

The current app is a "Violet Aurora / command deck" system: aurora meshes,
glass cards, gradient brand buttons, animated spinning rings, glowing crests,
dark flight-deck gradients on a light app. It reads busy and loud for a private,
constitution-governed portfolio app. v2 is **calm, precise, premium** — a private
bank's ledger, not a trading console:

- Flat, warm-paper surfaces. Hairline borders. One restrained shadow.
- Colour used sparingly: one accent per portfolio, status colours muted.
- One typeface (Manrope/Aptos stack — David previously read three faces as
  inconsistent, so do NOT reintroduce Fraunces or IBM Plex Mono as real faces;
  keep the existing single-family stack). Hierarchy from weight, size and
  letter-spacing. Figures always tabular-nums.
- Motion: only a subtle fade/rise on page sections and bar fills. No spins,
  pulses, glows, shine sweeps, or animated crests (marks stay static).

## Tokens (light only — the app already forces light)

Per-portfolio `--deck-*` tokens in app/globals.css — these drive the whole app,
so changing them re-skins every page coherently. New values:

| token | Atlas Core | Silicon Brick Road |
|---|---|---|
| --deck-bg (page) | #F7F6F3 warm paper | #F4F7F8 cool paper |
| --deck-rail (sidebar) | #F1EFEA | #EAF1F3 |
| --deck-surface (cards) | #FFFFFF | #FFFFFF |
| --deck-elevated | #FDFCFA | #FAFDFE |
| --deck-line (hairline) | #E4E0D8 | #DCE6E8 |
| --deck-line-hi | #C9C2B4 | #B7CBD1 |
| --deck-text | #17181C | #101C26 |
| --deck-soft (secondary) | #5B6068 | #54636E |
| --deck-accent | #453BA8 muted indigo (was #8b6cff) | #0F6A8A deep azure (was #24c3f2) |
| --deck-accent-2 | #6D5BD0 | #2E8FA8 |
| --deck-signal (live dot) | #1F7A4D | #1F7A4D |
| --deck-positive | #1F7A4D | #1F7A4D |
| --deck-negative | #B3261E | #B3261E |
| --deck-warn | #8A6100 | #8A6100 |
| --deck-gold (universe only) | #A8842F muted brass | #A8842F |

Status palette (flat tints, AA text): success #1F7A4D on #E9F4EC, warning
#8A6100 on #FBF3DF, danger #B3261E on #FCECEA, info = accent on accent tint.
Update :root --success/--warning/--danger/--info and .dark is dead code
(light is forced) — leave .dark blocks alone, do not delete.

Radius: cards 14px, inputs/buttons 10px, chips 999px.
Shadow (one system): `0 1px 2px rgb(20 20 30/.05), 0 12px 32px -16px rgb(20 20 30/.14)`.
Hero card: same shadow, slightly stronger, plus 2px accent top rule (not a ring).

## Class-name API — KEEP, redefine

Do not rename classes used across the app; redefine their look:
- `.card-lux` / `.card-elevated`: white surface, hairline border, radius 14,
  system shadow. Hover: border darkens, translateY(-1px) only on links.
- `.btn-brand`: FLAT accent background (no gradient), white text, radius 10,
  min-height 44px. Remove shine ::after.
- `.gradient-text`: solid accent colour (no gradient). `.gradient-text-universe`:
  solid muted brass #A8842F.
- `.bar-brand`: flat accent fill.
- `.ring-hero`: remove conic animation; static 1px accent border.
- `.glass`: plain white surface (no blur).
- `.glow-*`: no-op (remove box-shadow).
- `.atlas-shell` / `.command-shell::before/::after`: remove aurora/ring
  decorations (plain paper background).
- `.atlas-flightdeck`: LIGHT instrument panel — white card, hairline border,
  hero total in large Manrope 700 with tabular figures, stat grid with hairline
  dividers, command line = flat accent-tint panel with 2px left accent bar.
  Remove dark gradient, radial glows, text-shadow.
- `.mc-console`: same treatment as flightdeck (light panel, flat tiles).
- `.premium-loader`: keep structure, flat paper background, static crest.
- Brand marks (`components/brand/brand-mark.tsx`): keep SVG artwork, remove
  animation class usage (mark-*-* animation classes become no-ops in CSS;
  do not delete the SVG).
- `.pulse-*`, `.spin-slow`, `.float-soft`, `.loadbar`: no animation (keep
  class names, define as static). `.reveal-stack` keep, subtle (opacity +
  8px rise, 0.4s). `.bar-fill` keep.
- Print CSS (@media print): DO NOT CHANGE. Reports/PDF export must keep working.

## Components (components/ui/*)

- badge/status-chip: flat tint background + solid AA text + 1px matching
  border, 11px semibold uppercase tracking.
- alert: flat tint, 2px left accent bar in the status colour, no glow.
- table: hairline row dividers, header 10px uppercase muted, mono tabular
  figures, row hover = 3% accent tint, sticky header where already sticky.
- input/select/textarea: white bg, hairline border, radius 10, min-height 44px,
  focus ring 2px accent at 35% opacity + border accent.
- toast: white card, hairline, system shadow.
- Buttons (all): primary = flat accent; secondary = white + hairline border;
  destructive = flat danger; min-height 44px, radius 10.

## Snapshot vs live — honesty contract (do not weaken)

- Every figure carries a source chip: `Snapshot · <date>` (warm neutral chip)
  or `Live` (green dot + "Live"). Never mix snapshot and live prices in one
  calculation or one total without the label. This is existing behaviour from
  PR #118/#120 — restyle the chips, keep the logic and wording.
- FX/staleness banners: flat tint banner, left accent bar, plain language.

## Screens

- Login ("Atlas Universe", portfolio-neutral — do NOT add portfolio branding
  pre-login): centred card, static mark, brass universe accent only in the
  wordmark; form as per component rules; error = danger tint, no red glow.
- Shell: sidebar white rail, hairline right border, 44px nav rows, active =
  flat accent tint + 2px left accent bar (no gradient wash, no glow on icon);
  topbar white, hairline bottom, title 20px/700 tight; mobile bottom nav:
  flat white pill, 48px targets, active = accent tint.
- Dashboards (portfolio, mission-control, /next, cockpit, holdings,
  allocation, reports, retirement, forecast, risk, compliance, settings,
  admin, contributions): restyle via tokens + shared components; fix hierarchy
  (one hero number per screen, eyebrow label above titles, consistent section
  spacing 24px, page max-width 1600px kept).
- Empty/loading/error states: plain muted text + skeleton shimmer only
  (keep .skeleton, muted).
- Accessibility: contrast AA for all text, focus-visible 2px accent ring,
  touch targets ≥44px, aria-current on nav (already there — keep).

## Off-limits / do not change

- All behaviour and data logic: allocations, constitutions, Monte Carlo,
  FX pipeline, auth, cron, API routes, lib/* logic (except classNames in
  JSX strings). No new deps, env vars, credentials, users, secrets.
- PR #130 files: lib/sbr-market.ts, lib/sbr-currency.ts, lib/email.ts,
  docs/secrets-rotation.md, and any file it touches — leave untouched; if a
  file it touches needs a className-only change, leave it and note it in
  the PR description.
- Print CSS, e2e specs' selectors, test files (update only if a class you
  removed breaks a test — prefer keeping class names).

## Verification

- `npm run check` (integrity/spec/routing/money/ingest/portfolio-v2/…),
  `npm test` (vitest), `npm run lint`, `npm run build`.
- Playwright e2e if feasible (needs env/DB — note honestly if not runnable).
- Screenshots of login + both dashboards if tooling allows; otherwise note
  what was and was not visually verified.
