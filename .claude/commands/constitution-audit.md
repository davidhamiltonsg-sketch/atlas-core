Audit every numerical threshold in the codebase and verify it matches the Atlas Core Constitution v11.0. Report any mismatches, duplicates, or missing guards.

## How to audit

The single machine-readable source of truth is `lib/portfolio-spec.ts` (ATLAS_SPEC). The served document is `public/downloads/atlas-core-constitution-v11.0.html`. Run `npm run check:spec` first — it pins every derived constant to the spec.

### 1. Position targets and hard limits (Article II)

| Ticker | Target | Band | Hard floor | Hard cap |
|--------|--------|------|-----------|----------|
| VWRA   | 60.2%  | ±5   | 55%       | 70%      |
| SMH    | 13.1%  | ±3   | 8%        | 18%      |
| VFEM   | 12.1%  | ±3   | 6%        | 18%      |
| MMLP   | 4%     | ±1.5 | —         | 8%       |
| BTC    | 5.6%   | ±1.5 | 2%        | cycle-aware 10/8/6 (lib/bitcoin-cycle.ts) |
| V      | 5%     | ±1   | —         | 6% (never bought above target) |

### 2. Combined ceiling (Article II)
- COMBINED_TECH_RULE: SMH + VFEM — watch 22 (monitoring only; the combined target 25.2% exceeds it by design), hard 30 (pauses additions).

### 3. Look-through (Article IV)
- Single company 7/9 (Visa counts wholly as one company); IT 45/50; semiconductors 25/30; US 70/75; unclassified >0 blocks; freshness 35/75 days.
- MMLP = energy infrastructure, zero IT/semis. Visa = GICS Financials, not IT.

### 4. Estate tax (Articles VII, X.2)
- $60,000 exemption; $45,000 watch; $54,000 mandatory review; permanent US-situs weight 10.6% (BTC sleeve + Visa); portfolio-value triggers ~$424,528 / ~$509,434 (US_SITUS_PORTFOLIO_TRIGGERS).

### 5. Behaviour (Article V)
- Drawdown tiers >10/20/30/40 (lib/drawdown-protocol.ts); SGD 10,000 external reserve floor; 72-hour rule.

### 6. Seeds and checks
- scripts/init-db.mjs, prisma/governance-data.ts, prisma/seed.ts must seed v11 numbers, never an older constitution.
- All scripts/check-*.ts must pass.

SBR (Silicon Brick Road) is a separate constitution (v10.6) and intentionally still governs EQAC/DBMFE — do not flag SBR files for that.
