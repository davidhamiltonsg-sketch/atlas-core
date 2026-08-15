import { ATLAS_SPEC } from "../lib/portfolio-spec"
export interface SeedHolding{ticker:string;name:string;targetPct:number;hardCapPct:number|null;toleranceBand:number;color:string;snapshot:{units:number;price:number;value:number}}
export interface SeedRule{title:string;description:string;category:string;active:boolean}
const meta:Record<string,{name:string;color:string}>={VWRA:{name:"Vanguard FTSE All-World UCITS ETF (USD) Accumulating",color:"#8567ff"},SMH:{name:"VanEck Semiconductor UCITS ETF",color:"#ff6685"},VFEM:{name:"Vanguard FTSE Emerging Markets UCITS ETF (USD Dist)",color:"#c25cff"},MMLP:{name:"HANetf Alerian Midstream Energy Dividend UCITS ETF",color:"#52e3bd"},BTC:{name:"Bitcoin sleeve",color:"#ffb454"},V:{name:"Visa Inc. Class A",color:"#ff6ea8"}}
export const HOLDINGS_SEED:SeedHolding[]=ATLAS_SPEC.funds.map(f=>({ticker:f.ticker,name:meta[f.ticker]?.name??f.ticker,targetPct:f.target,hardCapPct:f.hardCap,toleranceBand:f.band,color:meta[f.ticker]?.color??"#64748b",snapshot:{units:0,price:0,value:0}}))
export const GOVERNANCE_RULES:SeedRule[]=[
 {title:"Atlas Core target allocation",description:"VWRA 60.2%, SMH 13.1%, VFEM 12.1%, MMLP 4%, Bitcoin through IBIT 5.6%, Visa 5%.",category:"Portfolio",active:true},
 {title:"Contribution-first rebalancing",description:"Route settled contributions to the furthest-underweight eligible holding; use whole shares and carry residual cash.",category:"Rebalancing",active:true},
 {title:"Growth overlap",description:"SMH plus VFEM combined: watched past 22%, hard-capped at 30%. Additions to either sleeve pause above the hard cap; existing positions are never sold to force compliance.",category:"Concentration",active:true},
 {title:"Look-through governance",description:"Single company watch 7%, hard review 9%; technology 45/50%, semiconductors 25/30%, US 70/75%; source watch at 35 days and block concentration-led trades after 75 days.",category:"Concentration",active:true},
 {title:"Crash discipline",description:"A market fall alone is not a sell instruction. No margin, borrowing or panic selling.",category:"Behaviour",active:true},
 {title:"External liquidity",description:"A fixed SGD 10,000 external reserve remains outside Atlas at all times. Energy infrastructure, Bitcoin and equity ETFs are diversifiers or growth sleeves, never cash, a hedge guarantee or an emergency reserve.",category:"Liquidity",active:true},
]
