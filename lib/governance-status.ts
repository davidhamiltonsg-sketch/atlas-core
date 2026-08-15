import { TICKER_TARGETS, POSITION_PROFILE, OPERATING_ASSUMPTIONS, US_SITUS_PORTFOLIO_TRIGGERS } from "@/lib/constants"
import { isInScope } from "@/lib/approved-alternatives"
import { ATLAS_CORE } from "@/lib/constitutions"
import { evaluateFundLimits, evaluateCombinedSleeve, sleeveActuals, summarize, withDynamicBitcoinCap, type Align, type GovCheck } from "@/lib/governance-engine"
import { getBitcoinSleeveHardCap } from "@/lib/bitcoin-cycle"
import type { LookThroughResult } from "@/lib/look-through"
export interface DigestItem { severity:"breach"|"watch"|"info"; title:string; detail:string }
export type { Align, GovCheck }
export interface GovAlignment{checks:GovCheck[];breaches:number;watches:number;overall:Align}
interface Pos{ticker:string;actualPct:number;targetPct:number;toleranceBand?:number|null}
export function evaluateGovernance({positions,lookThrough,usSitedValueUsd,totalValueUsd,externalReserveSgd}:{positions:Pos[];bufferPct:number;lookThrough:LookThroughResult;usSitedValueUsd?:number;totalValueUsd?:number;externalReserveSgd?:number|null}):GovAlignment{
 const checks:GovCheck[]=[]
 // Per-fund hard cap / floor / soft-band and the combined SMH+VFEM ceiling are the shared
 // engine (lib/governance-engine.ts) — same implementation SBR's evaluateSbrGovernance uses,
 // reading limits straight off ATLAS_CORE.funds instead of a parallel hand-copied threshold
 // map, so a boundary/threshold fix can never need a second edit in sbr-governance.ts.
 checks.push(evaluateFundLimits(withDynamicBitcoinCap(ATLAS_CORE.funds), positions))
 if (ATLAS_CORE.combined) checks.push({ ...evaluateCombinedSleeve(ATLAS_CORE.combined, positions), id: "tech", label: ATLAS_CORE.combined.tickers.join(" + ") })
 const sleeveActual=sleeveActuals(positions)
 const btc=sleeveActual.get("BTC")??0
 const btcTarget=TICKER_TARGETS.BTC??5,btcBand=POSITION_PROFILE.BTC?.band??1.25,btcHardCap=getBitcoinSleeveHardCap()
 checks.push({id:"bitcoin",label:"Bitcoin sleeve",status:btc>=btcHardCap?"breach":btc>btcTarget+btcBand?"watch":"ok",detail:`${btc.toFixed(1)}% of NAV; target ${btcTarget}%, hard cap ${btcHardCap}%`})
 const companies=lookThrough.companies,sectors=lookThrough.sectors
 checks.push({id:"company",label:"Single-company look-through",status:companies.some(x=>x.status==="breach")?"breach":companies.some(x=>x.status==="watch")?"watch":"ok",detail:companies[0]?`${companies[0].label} is largest at ${companies[0].pct.toFixed(1)}%`:"No exposure data"})
 checks.push({id:"sector",label:"Sector/country look-through",status:sectors.some(x=>x.status==="breach")?"breach":sectors.some(x=>x.status==="watch")?"watch":"ok",detail:sectors[0]?`${sectors[0].label} is largest at ${sectors[0].pct.toFixed(1)}%`:"No exposure data"})
 // Article VII (Legacy migration) two-tier trigger: warn past usEstateTaxTriggerUsd (45k = 75%
 // of the fixed 60k nonresident-alien exemption), escalate to the stronger "mandatory review"
 // tier once ucitsMandatoryTriggerUsd (54k = 90% of the exemption) is crossed.
 if(usSitedValueUsd!==undefined&&usSitedValueUsd>0){
   const warnAt=OPERATING_ASSUMPTIONS.usEstateTaxTriggerUsd,breachAt=OPERATING_ASSUMPTIONS.ucitsMandatoryTriggerUsd
   checks.push({id:"estate",label:"US-sited exposure (legacy + permanent)",status:usSitedValueUsd>=breachAt?"breach":usSitedValueUsd>=warnAt?"watch":"ok",detail:`USD ${Math.round(usSitedValueUsd).toLocaleString()} sits in US-sited instruments${usSitedValueUsd>=breachAt?` — mandatory estate-tax review required above $${breachAt.toLocaleString()}`:""}`})
 }
 // v11 Art. X.2 — forward-looking estate-tax alert: at the target's PERMANENT US-situs
 // weight (Bitcoin sleeve + Visa, no UCITS wrapper exists), the $45k/$54k value triggers
 // convert to total-portfolio-value lines. This fires on portfolio growth alone, before
 // the actual-value check above does, so the review happens ahead of the exemption.
 if(totalValueUsd!==undefined&&totalValueUsd>0){
   const {watchPortfolioValueUsd:watchAt,reviewPortfolioValueUsd:reviewAt}=US_SITUS_PORTFOLIO_TRIGGERS
   checks.push({id:"estate-forward",label:"Estate-tax runway (permanent US-situs weight)",status:totalValueUsd>=reviewAt?"breach":totalValueUsd>=watchAt?"watch":"ok",detail:`Portfolio USD ${Math.round(totalValueUsd).toLocaleString()} vs $${watchAt.toLocaleString()} watch / $${reviewAt.toLocaleString()} review — lines at which the permanent ${OPERATING_ASSUMPTIONS.permanentUsSitusWeightPct}% US-situs slice (Bitcoin sleeve + Visa) meets the Article VII estate-tax triggers`})
 }
 // v11 Art. V/X.5 — the fixed SGD 10,000 external-reserve floor. Below it the liquidity
 // state is Amber regardless of income; unrecorded is a watch of its own (the floor is
 // re-verified at every Quarterly Review, which needs a recorded figure to verify).
 if(externalReserveSgd!==undefined){
   const floor=OPERATING_ASSUMPTIONS.externalReserveSgdMinimum
   checks.push(externalReserveSgd===null
     ?{id:"reserve",label:"External SGD reserve",status:"watch",detail:`No reserve figure recorded — record the external reserve (Settings) so the SGD ${floor.toLocaleString()} floor can be verified at the Quarterly Review`}
     :{id:"reserve",label:"External SGD reserve",status:externalReserveSgd<floor?"watch":"ok",detail:`SGD ${Math.round(externalReserveSgd).toLocaleString()} recorded vs the fixed SGD ${floor.toLocaleString()} floor${externalReserveSgd<floor?" — Amber state: pause optional increases and rebuild liquidity (Article V)":""}`})
 }
 const off=positions.filter(p=>p.actualPct>0&&!isInScope(p.ticker)).map(p=>p.ticker)
 checks.push({id:"scope",label:"Approved or transition holdings",status:off.length?"watch":"ok",detail:off.length?`${off.join(", ")} requires a documented transition or amendment`:"All holdings are governed"})
 return{checks,...summarize(checks)}
}
