// Article X.6 (v11) — thesis health score for the two positions whose theses can shift
// fastest year to year: the Bitcoin sleeve and Visa. A fixed checklist, completed at
// every Annual Review (Article VI) and runnable ad-hoc, formalising the
// "re-underwrite, not just re-price" standard. This is a governance checklist the
// owner answers and logs — the app renders it and pre-fills what it can measure;
// it never scores a thesis automatically.

import { getBitcoinCyclePhase, btcDrawdownFromCycleHighPct, BITCOIN_CYCLE_HARD_CAP } from "@/lib/bitcoin-cycle"
import { atlasFund } from "@/lib/portfolio-spec"

export interface ThesisChecklistItem {
  id: string
  question: string
  /** A live, app-measured fact that helps answer the question (never the answer itself). */
  measured?: string
}

export interface ThesisChecklist {
  position: string
  ticker: "BTC" | "V"
  standard: string
  items: ThesisChecklistItem[]
}

export function thesisHealthChecklists(now = new Date()): ThesisChecklist[] {
  const phase = getBitcoinCyclePhase(now)
  const dd = btcDrawdownFromCycleHighPct()
  const vCap = atlasFund("V")?.hardCap
  const vTarget = atlasFund("V")?.target
  return [
    {
      position: "Bitcoin sleeve (IBIT + any GBTC remainder)",
      ticker: "BTC",
      standard: "Re-underwrite the store-of-value thesis, don't just re-price it (Articles II, VI).",
      items: [
        {
          id: "btc-correlation",
          question: "Has correlation to the growth cluster (SMH, VWRA) moved meaningfully since the last review — is the \"uncorrelated asset\" thesis still true?",
          measured: "Article IX baseline (2-year synchronized weekly, Aug 2026): BTC–VWRA 0.44. Full-cycle (Appendix A.2, 2020–2026): BTC–VWRA 0.34, BTC–SMH 0.29. Already behaving as a risk-on macro asset, the standing concern this checklist exists to track.",
        },
        { id: "btc-protocol", question: "Any protocol-level vulnerability disclosed, and its remediation status?" },
        { id: "btc-regulatory", question: "Any multi-sovereign coordinated regulatory shift, versus single-jurisdiction noise?" },
        {
          id: "btc-cycle",
          question: "Halving-cycle phase confirmed correctly classified against Article II's overlay table?",
          measured: `App classification now: ${phase} (hard cap ${BITCOIN_CYCLE_HARD_CAP[phase]}%), reference drawdown ${dd.toFixed(1)}% from the post-halving cycle high.`,
        },
      ],
    },
    {
      position: "Visa (V) — single-stock exception",
      ticker: "V",
      standard: "The only individual stock ever admitted; its thesis risk is live and unresolved (Article II).",
      items: [
        { id: "v-stablecoin", question: "Any material development in stablecoin settlement-rail adoption displacing card-network volume, versus headline risk only?" },
        { id: "v-response", question: "Status of Visa's own stablecoin-infrastructure response (with Mastercard and Stripe)?" },
        {
          id: "v-weight",
          question: "Current weight versus the cap — confirm no appreciation-driven drift past target.",
          measured: `Constitutional bounds: never bought above the ${vTarget}% target; hard review at ${vCap}%.`,
        },
        { id: "v-gics", question: "GICS sector classification re-confirmed (Financial Services, not IT) for look-through accuracy?" },
      ],
    },
  ]
}
