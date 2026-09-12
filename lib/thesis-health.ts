// Article X.6 (v11) — thesis health score for the two positions whose theses can shift
// fastest year to year: the Bitcoin sleeve and Visa. A fixed checklist, completed at
// every Annual Review (Article VI) and runnable ad-hoc, formalising the
// "re-underwrite, not just re-price" standard. This is a governance checklist the
// owner answers and logs — the app renders it and pre-fills what it can measure;
// it never scores a thesis automatically.

import { getBitcoinCyclePhase, btcDrawdownFromCycleHighPct, ATLAS_BITCOIN_CYCLE_HARD_CAP as BITCOIN_CYCLE_HARD_CAP } from "@/lib/bitcoin-cycle"
import { RATIFIED_ATLAS } from "@/lib/ratified/atlas-v1-3"

export interface ThesisChecklistItem {
  id: string
  question: string
  /** A live, app-measured fact that helps answer the question (never the answer itself). */
  measured?: string
}

export interface ThesisChecklist {
  /** Stable key. Separate from `ticker` because two checklists can concern the same sleeve —
   *  a duplicate React key silently drops the second one from the page. */
  id: string
  position: string
  ticker: "IBIT"
  standard: string
  items: ThesisChecklistItem[]
}

export function thesisHealthChecklists(now = new Date()): ThesisChecklist[] {
  const phase = getBitcoinCyclePhase(now)
  const dd = btcDrawdownFromCycleHighPct()
  return [
    {
      id: "bitcoin",
      position: "Bitcoin sleeve (IBIT, plus any second trust held)",
      ticker: "IBIT",
      standard: "Re-underwrite the store-of-value thesis, don't just re-price it (§5.3, §10).",
      items: [
        {
          id: "btc-correlation",
          question: "Has correlation to the growth cluster (SMH LN, VWRA) moved meaningfully since the last review — is the \"uncorrelated asset\" thesis still true?",
          measured: `§9's ratified matrix (372 overlapping trading days to 28 Aug 2026): IBIT–VWRA ${RATIFIED_ATLAS.correlation.matrix[0][4]}, IBIT–SMHLN ${RATIFIED_ATLAS.correlation.matrix[1][4]}. Already behaving as a risk-on macro asset — the standing concern this checklist exists to track.`,
        },
        { id: "btc-protocol", question: "Any protocol-level vulnerability disclosed, and its remediation status?" },
        { id: "btc-regulatory", question: "Any multi-sovereign coordinated regulatory shift, versus single-jurisdiction noise?" },
        {
          id: "btc-cycle",
          question: "Halving-cycle phase confirmed correctly classified against §5.3's overlay table?",
          measured: `App classification now: ${phase} (hard cap ${BITCOIN_CYCLE_HARD_CAP[phase]}%), reference drawdown ${dd.toFixed(1)}% from the post-halving cycle high.`,
        },
      ],
    },
    {
      id: "divergence",
      position: "The §5.6 vehicle divergence",
      ticker: "IBIT",
      standard: "A verdict reached through a vehicle mapping is provisional, and the mapping expires (§5.6).",
      items: [
        { id: "d-decision", question: "Has the migrate-or-amend decision been logged? It is due 1 December 2026, and an overdue decision is a Red defect that pauses all contributions." },
        { id: "d-second-trust", question: "Second bitcoin vehicle: divested under §5.4, or a written situs analysis produced that justifies keeping it? Neither happens automatically." },
        { id: "d-estate", question: "A-ESTATE-1 re-underwritten — is IBIT still held to be non-US-situs, and has that reading been put to a qualified cross-border adviser?" },
      ],
    },
  ]
}
