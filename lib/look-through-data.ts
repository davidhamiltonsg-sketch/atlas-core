import { db } from "@/lib/db"
import type { FundLookThroughWeights } from "@/lib/look-through"

function record(value:string):Record<string,number>|null{try{const parsed=JSON.parse(value);if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return null;const entries=Object.entries(parsed);if(entries.some(([,v])=>typeof v!=="number"||!Number.isFinite(v)||v<0||v>100))return null;return Object.fromEntries(entries) as Record<string,number>}catch{return null}}
function hasKeys(row:Record<string,number>,keys:string[]){return keys.every(key=>Object.hasOwn(row,key))}

/** One recorded refresh attempt per ticker (see LookThroughRefreshAttempt). */
export interface LookThroughAttemptView {
  lastAttemptAt: Date
  lastOutcome: "success" | "failure"
  lastError: string | null
  lastSuccessAt: Date | null
  dataAsOf: string | null
}

export async function refreshedLookThroughData(){
  const rows=await db.etfLookThrough.findMany()
  const weights:Record<string,FundLookThroughWeights>={},updatedAt:Record<string,Date>={},sources:Record<string,string>={}
  for(const row of rows){const company=record(row.companyWeights),sector=record(row.sectorWeights),geo=record(row.geoWeights);if(!company||!sector||!geo||!hasKeys(sector,["semiconductor","digital","us","ai"])||!hasKeys(geo,["us","intlDev","emerging","crypto"]))continue;const ticker=row.ticker.toUpperCase();weights[ticker]={companyWeights:company,sectorWeights:sector,geoWeights:geo};updatedAt[ticker]=row.updatedAt;sources[ticker]=row.source}
  // Attempt history, for the banner/digest split between "never attempted"
  // and "attempted and failed". A missing table (migration not yet applied by
  // hand and the schema guard not yet run) degrades to "no attempts known",
  // never to a failed render — the banner then reads as before.
  const attempts: Record<string, LookThroughAttemptView> = {}
  try {
    const attemptRows = await db.lookThroughRefreshAttempt.findMany()
    for (const row of attemptRows) {
      attempts[row.ticker.toUpperCase()] = {
        lastAttemptAt: row.lastAttemptAt,
        lastOutcome: row.lastOutcome === "failure" ? "failure" : "success",
        lastError: row.lastError,
        lastSuccessAt: row.lastSuccessAt,
        dataAsOf: row.dataAsOf,
      }
    }
  } catch {
    // See comment above.
  }
  return {weights,updatedAt,sources,attempts}
}
