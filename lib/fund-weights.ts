// ─────────────────────────────────────────────────────────────────────────────
// Canonical fund-level weight tables — the SINGLE source of truth for what each
// governed ETF is made of underneath. Both lib/look-through.ts (Atlas) and
// lib/sbr-look-through.ts (SBR) read from here instead of hand-copying their own
// tables. That hand-copying is exactly how the two engines silently drifted apart
// before this file existed: Atlas had VWRA's technology-sector weight at 37%, SBR
// had it at 27% — both dated as "refreshed 2026-07-16 from fact sheets," but
// nobody had reconciled them. The real figure, from Vanguard's own fund
// documentation, is 35.10%; both engines now derive from that one number.
//
// GOVERNED FUNDS ONLY (plus the EQQQ/SEMI legacy exchange-line aliases of
// EQAC/SMH, and the FWRA/DBMF lines the v11.1 draft proposes — classified early
// because an unclassified holding blocks concentration-led instructions outright). A ticker missing from a table below is unclassified for that
// dimension — each engine's own aggregation makes that an explicit warning, not a
// silent zero. Baselines refreshed 2026-07-16 from: Vanguard VWRA fact sheet
// (technology sector 35.10%, confirmed against Vanguard's own fund documentation
// 2026-07-19), Invesco EQQQ holdings (Q2 2026), VanEck SMH holdings (July 2026).
// The daily cron's Yahoo refresh (lib/look-through-refresh.ts) supersedes these at
// runtime for the equity funds.
export const FUND_WEIGHTS_AS_OF = "2026-07-19"
// Visa inside VWRA: 0.55% as of 2026-06-30 (holdings position #22). Sourced, not estimated —
// without it the look-through company cap saw only the direct Visa sleeve and under-counted
// total exposure to the one company Atlas holds both directly and through the core.

// Approximate % of each ETF made up by each mega-cap (fund fact-sheet level).
export const FUND_COMPANY_WEIGHTS: Record<string, Record<string, number>> = {
  VWRA: { Nvidia: 4.7, Microsoft: 3.2, Apple: 4.3, Amazon: 2.5, Meta: 1.5, Alphabet: 2.1, Broadcom: 1.5, TSMC: 1.2, Visa: 0.55 },
  // FWRA tracks the SAME FTSE All-World index as VWRA through a different instrument
  // (IE000716YHJ7, Invesco, 0.15%), so its composition mirrors VWRA's by construction.
  // Classified now, ahead of any v11.1 ratification: an unclassified ticker BLOCKS every
  // concentration-led instruction (worstLookThroughBreach), so leaving the proposed core
  // line unclassified would degrade live governance the moment a single unit was held.
  FWRA: { Nvidia: 4.7, Microsoft: 3.2, Apple: 4.3, Amazon: 2.5, Meta: 1.5, Alphabet: 2.1, Broadcom: 1.5, TSMC: 1.2, Visa: 0.55 },
  EQAC: { Nvidia: 8.6, Microsoft: 5.4, Apple: 7.4, Amazon: 5.0, Meta: 3.4, Alphabet: 4.8, Broadcom: 4.6, TSMC: 0.0, Visa: 0 },
  EQQQ: { Nvidia: 8.6, Microsoft: 5.4, Apple: 7.4, Amazon: 5.0, Meta: 3.4, Alphabet: 4.8, Broadcom: 4.6, TSMC: 0.0, Visa: 0 },
  SMH:  { Nvidia: 19.0, Microsoft: 0.0, Apple: 0.0, Amazon: 0.0, Meta: 0.0, Alphabet: 0.0, Broadcom: 5.6, TSMC: 9.4, ASML: 7.0, AMD: 5.6, Visa: 0 },
  // v1.2 keys the semiconductor sleeve on SMHLN. Same fund, same look-through — the entry is
  // duplicated rather than aliased because these tables are keyed by the SLEEVE the engine
  // asks for, and a missing key silently contributes zero to every concentration measure.
  SMHLN: { Nvidia: 19.0, Microsoft: 0.0, Apple: 0.0, Amazon: 0.0, Meta: 0.0, Alphabet: 0.0, Broadcom: 5.6, TSMC: 9.4, ASML: 7.0, AMD: 5.6, Visa: 0 },
  SMGB: { Nvidia: 19.0, Microsoft: 0.0, Apple: 0.0, Amazon: 0.0, Meta: 0.0, Alphabet: 0.0, Broadcom: 5.6, TSMC: 9.4, ASML: 7.0, AMD: 5.6, Visa: 0 },
  BTC:  {},
  DBMFE: {},
  // DBMF: managed futures held through swaps on a CTA replication index — no equity
  // company weights at all. Zero here is a MEASURED zero, not an unclassified gap.
  DBMF: {},
  DBMG: {},
  IBIT: {},
  // v11 additions. VFEM: no governed mega-cap overlap (TSMC sits in its index family via
  // Taiwan — reflected below). MMLP: ~19 midstream names, none in the governed mega-cap
  // list; its capped largest holding contributes <0.6% of NAV at the 4% target (Art. IV,
  // look-through gap closed). V: a single stock — it IS its own 100% "holding"; tracked
  // through the dedicated Visa company cap in lib/look-through.ts, not the mega-cap rows.
  VFEM: { Nvidia: 0.0, Microsoft: 0.0, Apple: 0.0, Amazon: 0.0, Meta: 0.0, Alphabet: 0.0, Broadcom: 0.0, TSMC: 9.5 },
  // VFEA (IE00BK5BR733) is a DIFFERENT fund from VFEM (IE00B3VVMM84) — same manager, same
  // FTSE EM index family, different share class and domicile line. The look-through
  // composition is the index's, so it is the same; the instruments are not, and are never
  // conflated for storage or cost basis.
  VFEA: { Nvidia: 0.0, Microsoft: 0.0, Apple: 0.0, Amazon: 0.0, Meta: 0.0, Alphabet: 0.0, Broadcom: 0.0, TSMC: 9.5 },
  MMLP: {},
  V:    { Visa: 100 },
}

// Approximate sector / geography make-up of each ETF (% of the ETF). "digital" is
// the governed "information technology" sector figure (Article IV); ai is a
// broader AI-infrastructure lens that overlaps with digital and semiconductor.
export const FUND_SECTOR_WEIGHTS: Record<string, { semiconductor: number; digital: number; us: number; ai: number }> = {
  VWRA: { semiconductor: 10,  digital: 35.1, us: 63,  ai: 18 },
  FWRA: { semiconductor: 10,  digital: 35.1, us: 63,  ai: 18 },
  EQAC: { semiconductor: 32,  digital: 62,   us: 97,  ai: 35 },
  EQQQ: { semiconductor: 32,  digital: 62,   us: 97,  ai: 35 },
  SMH:  { semiconductor: 100, digital: 90,   us: 66,  ai: 70 },
  SMHLN: { semiconductor: 100, digital: 90,  us: 66,  ai: 70 },
  SMGB: { semiconductor: 100, digital: 90,   us: 66,  ai: 70 },
  BTC:  { semiconductor: 0,   digital: 0,    us: 0,   ai: 0 },
  DBMFE:{ semiconductor: 0,   digital: 0,    us: 0,   ai: 0 },
  DBMF: { semiconductor: 0,   digital: 0,    us: 0,   ai: 0 },
  DBMG: { semiconductor: 0,   digital: 0,    us: 0,   ai: 0 },
  IBIT: { semiconductor: 0,   digital: 0,    us: 0,   ai: 0 },
  // VFEM: FTSE Emerging index — technology ~24% (TSMC-heavy), semis ~11%, zero US.
  // MMLP: energy infrastructure — contributes ZERO to IT/semiconductor buckets (Art. IV);
  // its US weight reflects the fund's US/Canada midstream split (~85% US).
  // V: GICS Financials (Transaction & Payment Processing) — NOT information technology,
  // despite the payments-technology narrative (Art. IV, v11).
  VFEM: { semiconductor: 11,  digital: 24,   us: 0,   ai: 8 },
  VFEA: { semiconductor: 11,  digital: 24,   us: 0,   ai: 8 },
  MMLP: { semiconductor: 0,   digital: 0,    us: 85,  ai: 0 },
  V:    { semiconductor: 0,   digital: 0,    us: 100, ai: 0 },
}

// Geographic make-up of each ETF (% of the ETF): US / Intl-Developed / Emerging / Crypto.
export const FUND_GEO_WEIGHTS: Record<string, { us: number; intlDev: number; emerging: number; crypto: number }> = {
  VWRA: { us: 63,  intlDev: 28, emerging: 9,   crypto: 0 },
  FWRA: { us: 63,  intlDev: 28, emerging: 9,   crypto: 0 },
  EQAC: { us: 97,  intlDev: 3,  emerging: 0,   crypto: 0 },
  EQQQ: { us: 97,  intlDev: 3,  emerging: 0,   crypto: 0 },
  SMH:  { us: 66,  intlDev: 20, emerging: 14,  crypto: 0 },
  SMHLN: { us: 66, intlDev: 20, emerging: 14,  crypto: 0 },
  SMGB: { us: 66,  intlDev: 20, emerging: 14,  crypto: 0 },
  BTC:  { us: 0,   intlDev: 0,  emerging: 0,   crypto: 100 },
  DBMFE:{ us: 0,   intlDev: 0,  emerging: 0,   crypto: 0 },
  DBMF: { us: 0,   intlDev: 0,  emerging: 0,   crypto: 0 },
  DBMG: { us: 0,   intlDev: 0,  emerging: 0,   crypto: 0 },
  IBIT: { us: 0,   intlDev: 0,  emerging: 0,   crypto: 100 },
  VFEM: { us: 0,   intlDev: 0,  emerging: 100, crypto: 0 },
  VFEA: { us: 0,   intlDev: 0,  emerging: 100, crypto: 0 },
  MMLP: { us: 85,  intlDev: 15, emerging: 0,   crypto: 0 },
  V:    { us: 100, intlDev: 0,  emerging: 0,   crypto: 0 },
}
