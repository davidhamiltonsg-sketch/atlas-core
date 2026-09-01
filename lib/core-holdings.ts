// Atlas Core — governed-ticker seed metadata.
//
// The per-holding defaults used to create any missing governed ticker in the live DB. The
// RULE NUMBERS (target, hard cap, tolerance band) are DERIVED from the single source in
// lib/portfolio-spec.ts — this file only adds the presentation (name, colour). So the seed
// that populates production caps can never drift from the spec / engine / doc.

import { ATLAS_SPEC, atlasStoredHardCapPct, atlasStoredToleranceBand } from "@/lib/portfolio-spec"
import { sleeveMandateTicker } from "@/lib/atlas-sleeves"

export interface CoreHoldingDefault {
  name: string
  targetPct: number
  hardCapPct: number | null
  toleranceBand: number
  color: string
}

// Presentation only — names and colours. Rule numbers come from ATLAS_SPEC below.
// Colours are the Atlas "mixed purples" brand ramp — a lightness ladder within the
// violet→purple→fuchsia family (CVD-validated vs dark + light surfaces; every mark in the
// app is also direct-labelled by ticker). BTC/IBIT keep semantic amber, SGOV green.
const PRESENTATION: Record<string, { name: string; color: string }> = {
  DBMFE: { name: "iMGP DBi Managed Futures Fund R EUR UCITS ETF", color: "#10b981" },
  EQAC: { name: "Invesco EQQQ Nasdaq-100 UCITS ETF Acc", color: "#a78bfa" },
  SMH: { name: "VanEck Semiconductor UCITS ETF", color: "#c026d3" },
  VFEM: { name: "Vanguard FTSE Emerging Markets UCITS ETF (USD Dist)", color: "#8b5cf6" },
  MMLP: { name: "HANetf Alerian Midstream Energy Dividend UCITS ETF", color: "#0d9488" },
  V: { name: "Visa Inc. Class A", color: "#db2777" },
  DTLA: { name: "iShares $ Treasury Bond 20+yr UCITS ETF USD (Acc)", color: "#10b981" },
  VWRA: { name: "Vanguard FTSE All-World UCITS ETF (held)",   color: "#7c3aed" },
  FWRA: { name: "Invesco FTSE All-World UCITS ETF Acc",       color: "#7c3aed" },
  DBMF: { name: "iMGP DBi Managed Futures UCITS ETF (USD)",   color: "#10b981" },
  DBMG: { name: "iMGP DBi Managed Futures UCITS ETF (LSE line)", color: "#10b981" },
  VFEA: { name: "Vanguard FTSE Emerging Markets UCITS ETF",   color: "#8b5cf6" },
  EQQQ: { name: "Invesco NASDAQ-100 UCITS ETF",               color: "#a78bfa" },
  SMGB: { name: "VanEck Semiconductor UCITS ETF (GBP line)",             color: "#c026d3" },
  BTC:  { name: "Bitcoin (run-off)",                          color: "#f59e0b" },
  IBIT: { name: "iShares Bitcoin Trust ETF",                  color: "#f59e0b" },
  SGOV: { name: "iShares 0-3 Month Treasury Bond ETF",        color: "#10b981" },
}

export const CORE_DEFAULTS: Record<string, CoreHoldingDefault> = Object.fromEntries(
  ATLAS_SPEC.funds.map((f) => {
    // Keyed by the INSTRUMENT the broker reports, carrying the SLEEVE's rule numbers.
    //
    // SMHLN is a sleeve; SMH is the instrument. Keying this by f.ticker seeded a row that
    // instrumentIdentity can never produce, so no sync path could write into it — and because
    // PRESENTATION has no SMHLN entry, that row also came out named "SMHLN" in default slate
    // grey while every other surface drew the sleeve in fuchsia.
    const ticker = sleeveMandateTicker(f.ticker)
    return [ticker, {
      name: PRESENTATION[ticker]?.name ?? f.ticker,
      targetPct: f.target,
      // Stored baselines, not live verdicts: IBIT's cap is re-resolved against the halving
      // cycle at every render, and the stored ± is the tighter side of an asymmetric band.
      hardCapPct: atlasStoredHardCapPct(f),
      toleranceBand: atlasStoredToleranceBand(f),
      color: PRESENTATION[ticker]?.color ?? "#64748b",
    }]
  }),
)
