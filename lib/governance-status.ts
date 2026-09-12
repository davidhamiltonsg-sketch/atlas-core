import { TICKER_TARGETS, OPERATING_ASSUMPTIONS, US_SITUS_PORTFOLIO_TRIGGERS } from "@/lib/constants"
import { ATLAS_SPEC } from "@/lib/portfolio-spec"
import { RATIFIED_ATLAS } from "@/lib/ratified/atlas-v1-3"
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
 checks.push(evaluateFundLimits(withDynamicBitcoinCap(ATLAS_CORE.funds, "atlas-core"), positions, "atlas-core"))
 if (ATLAS_CORE.combined) checks.push({ ...evaluateCombinedSleeve(ATLAS_CORE.combined, positions, "atlas-core"), id: "tech", label: ATLAS_CORE.combined.tickers.join(" + ") })
 const sleeveActual=sleeveActuals(positions, "atlas-core")
 // v1.2 §5.3–§5.4: the sleeve is keyed on IBIT, and the soft top is the ratified band's own
 // high — not target + a symmetric band. IBIT's band is asymmetric (−3/+2), so a ± reading
 // would have put the watch line at 11% against a ratified 10%.
 const btc=sleeveActual.get("IBIT")??0
 const ibitFund=ATLAS_SPEC.funds.find(f=>f.ticker==="IBIT")
 const btcTarget=TICKER_TARGETS.IBIT??8
 const btcHardCap=getBitcoinSleeveHardCap("atlas-core")
 // Clamped: §5.3 fixes the soft band while flexing the cap, so in a bear phase the unclamped
 // soft top sits above the hard cap and would read as "watch" territory past a hard breach.
 const btcSoftHigh=ibitFund?Math.min(ibitFund.soft.high,btcHardCap):btcHardCap
 const btcSoftLow=ibitFund?ibitFund.soft.low:0
 const btcFloor=ibitFund?.hardFloor??null
 // Judged on BOTH edges. v11 treated bitcoin underweight as a soft alert only, because the
 // sleeve had no hard floor worth the name; v1.2 §5.2 gives it a ratified floor of 3%, so
 // sitting under it is a hard breach in the same sense as sitting over the cap. Between the
 // floor and the soft low is the watch zone.
 const btcStatus=btc>=btcHardCap||(btcFloor!==null&&btc<btcFloor)?"breach":btc>btcSoftHigh||btc<btcSoftLow?"watch":"ok"
 checks.push({id:"bitcoin",label:"Bitcoin sleeve",status:btcStatus,detail:`${btc.toFixed(1)}% of NAV; target ${btcTarget}%, soft band ${btcSoftLow}–${btcSoftHigh}%, hard ${btcFloor??0}–${btcHardCap}%`})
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
 // §11 / A-ESTATE-1 — the forward-looking estate-tax runway. At a non-zero permanent
 // US-situs weight the $45k/$54k value triggers convert into total-portfolio-value lines that
 // fire on growth alone, ahead of the actual-value check above.
 //
 // Under v1.2 that weight is ZERO: every mandated vehicle is Irish UCITS except IBIT, and
 // A-ESTATE-1 holds IBIT to be non-US-situs. So there is no portfolio value at which the
 // trigger is reached, the check has nothing to measure, and it reports the ASSUMPTION it
 // depends on instead of a number. That is the honest output — a runway computed from a zero
 // weight is division by zero, and rendering the contingent figure as though it were live
 // would assert an exposure the standing reading says does not exist.
 if(totalValueUsd!==undefined&&totalValueUsd>0){
   const {watchPortfolioValueUsd:watchAt,reviewPortfolioValueUsd:reviewAt,ifRevokedReviewPortfolioValueUsd:ifRevokedAt}=US_SITUS_PORTFOLIO_TRIGGERS
   if(watchAt===null||reviewAt===null){
     checks.push({id:"estate-forward",label:"Estate-tax runway (standing US-situs weight)",status:"ok",detail:`No standing US-sited weight under ${RATIFIED_ATLAS.estate.assumptionId}, so no portfolio value reaches the §11 triggers. That rests on owner policy, not IRS guidance: if the assumption were revoked, the ${OPERATING_ASSUMPTIONS.contingentUsSitusWeightPct}% IBIT sleeve would meet the mandatory-review line at a portfolio of about USD ${ifRevokedAt===null?"—":ifRevokedAt.toLocaleString()}`})
   } else {
     checks.push({id:"estate-forward",label:"Estate-tax runway (standing US-situs weight)",status:totalValueUsd>=reviewAt?"breach":totalValueUsd>=watchAt?"watch":"ok",detail:`Portfolio USD ${Math.round(totalValueUsd).toLocaleString()} vs $${watchAt.toLocaleString()} watch / $${reviewAt.toLocaleString()} review — lines at which the standing ${OPERATING_ASSUMPTIONS.permanentUsSitusWeightPct}% US-situs slice meets the §11 estate-tax triggers`})
   }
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
