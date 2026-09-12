Check that Atlas Core and Silicon Brick Road (SBR) remain isolated. Atlas-only thresholds and logic must not reach SBR code paths, and vice versa.

Note the rosters OVERLAP by design — both books hold VWRA, SMH and BTC. Isolation is therefore about which SPEC and which ENGINE a code path reads, never about a ticker string appearing in a file. Do not report a shared ticker as contamination.

Current rosters (authoritative source is `lib/portfolio-spec.ts` — read it rather than trusting this list):
- Atlas Core v1.2: VWRA, SMHLN, VFEA, MMLP, IBIT
- SBR v1.1: VWRA, EQAC, SMH, BTC, DBMFE, IBKR, A35 (A35 is contributionsClosed — held, never a routing destination)

## What to verify

### 1. Constitution branching on shared pages

Every page serving both books must branch on `active.constitutionId` (from `activePortfolioContext`), not on a hardcoded assumption. Check that each of these either branches or is Atlas-only by redirect:
- app/forecast/page.tsx — branches to `SbrForecast`
- app/reports/page.tsx
- app/risk/page.tsx
- app/portfolio/page.tsx
- app/next/page.tsx — `isSbr` branch selecting `computeSbrNextMove`/`computeSbrDca`
- app/compliance/page.tsx — `sbr` branch selecting `evaluateSbrGovernance`
- app/mission-control/page.tsx

Confirm the compliance page routes SBR to the SBR constitution and governance engine, never the Atlas engine.

### 2. Engine separation

The Atlas engines (`lib/next-best-move.ts`, `lib/ladder.ts`, `lib/governance-status.ts`, `lib/look-through.ts`, `lib/health.ts`) must read `ATLAS_SPEC` only. The SBR engines (`lib/sbr-engine.ts`, `lib/sbr-governance.ts`, `lib/sbr-look-through.ts`, `lib/sbr-forecast.ts`, `lib/sbr-market.ts`) must read `SBR_SPEC` only. Grep each side for the opposing spec import — that, not a ticker string, is the real contamination signal.

### 3. Atlas-only concepts must not reach SBR paths

These exist only in Atlas and must not appear in `lib/sbr-*.ts` or `components/sbr/*`:
- the Bitcoin sleeve model (BTC run-off / IBIT accumulation, `applyBitcoinSleeve`)
- the combined tech ceiling (`COMBINED_TECH_RULE`)
- US-situs estate logic (`isActuallyUsSited`, `lib/us-estate-tax.ts`)
- the Article V drawdown tiers (`lib/drawdown-protocol.ts`)
- `VFEM`, `MMLP`, `V` — genuinely Atlas-only tickers

### 4. ensureCoreHoldings guard

`lib/holdings-sync.ts` — `ensureCoreHoldings` must confirm the user is an Atlas owner before creating Atlas tickers, so it never seeds an SBR user with the Atlas book.

### 5. Admin user creation

`app/admin/users/actions.ts` — a new user's constitution must be derived from that user's own email, never copied from the admin creating them.

### 6. SBR is frozen at v10.6

SBR is deliberately NOT on v11.0 and still governs EQAC and DBMFE, which Atlas retired. An SBR path referencing EQAC or DBMFE is correct, not stale — do not "fix" it.

## How to check

Read the file and confirm the branch or guard is present. For contamination, grep for the opposing SPEC import and for the Atlas-only concepts in §3 — never for a bare shared ticker.

## Output format

Per check: **PASS** (guard present and correct), **FAIL** (missing or wrong — give file and line), or **WARNING** (suspicious but possibly intentional).

End with: "Portfolios are isolated" or a list of what needs fixing.
