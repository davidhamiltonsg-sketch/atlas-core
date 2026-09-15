import fs from "node:fs"
import { ATLAS_SPEC, SBR_SPEC } from "../lib/portfolio-spec"
import { ATLAS_CORE, SILICON_BRICK_ROAD } from "../lib/constitutions"
import { economicSleeveTicker } from "../lib/instrument-identity"

const failures:string[]=[]
const read=(f:string)=>fs.readFileSync(f,"utf8")
const expect=(ok:boolean,msg:string)=>{if(!ok)failures.push(msg)}
// Version tripwires stay HARDCODED on purpose: they are what stops a constitution version
// moving silently. The weight strings below are derived from the spec instead, because the
// failure they actually guard against is "spec changed, served documents not regenerated" —
// pinning both sides by hand only guarantees they were edited together, not that the HTML
// on disk was rebuilt.
expect(ATLAS_CORE.version==="1.3","Atlas runtime version is not 1.3")
expect(SILICON_BRICK_ROAD.version==="1.3","SBR runtime version is not 1.3")
expect(ATLAS_SPEC.funds.map(f=>`${f.ticker}:${f.target}`).join("|")==="VWRA:66|SMHLN:8|VFEA:14|MMLP:4|IBIT:8","Atlas canonical weights drifted")
expect(SBR_SPEC.funds.map(f=>`${f.ticker}:${f.target}`).join("|")==="VWRA:61.89|EQAC:9.67|SMH:4.83|BTC:4.83|DBMFE:14.25|IBKR:0.95|A35:3.58","SBR canonical weights drifted")
// Download filenames are derived from the runtime version, matching generate-constitutions.ts.
const atlasDownload=`public/downloads/atlas-core-constitution-v${ATLAS_CORE.version}.html`
const sbrDownload=`public/downloads/silicon-brick-road-constitution-v${SILICON_BRICK_ROAD.version}.html`

// ATLAS IS NOT GENERATED. v1.2 ships its own ratified HTML carrying the #atlas-core-state
// block and a SHA-256 hash over it (§10.5), and generating a second document from the spec
// would produce an unhashed rival to the one the Principal signed. So the guard here is a
// different and stronger one: the block embedded in the served document must be BYTE-
// IDENTICAL to constitution/atlas-core-v1.3.json, which is what scripts/check-integrity.ts
// hashes. If they ever diverge, the app is deriving its rules from a file nobody is serving.
{
  const served=read("public/atlas-core-constitution.html")
  expect(served===read(atlasDownload),"Atlas served/download constitutions differ")
  const block=/<script[^>]*id="atlas-core-state"[^>]*>([\s\S]*?)<\/script>/.exec(served)
  expect(block!==null,"served Atlas constitution has no #atlas-core-state block")
  if(block){
    expect(block[1].trim()===read("constitution/atlas-core-v1.3.json").trim(),
      "the served Atlas constitution's state block is not the one the app derives its rules from")
  }
  expect(served.includes(ATLAS_SPEC.contentHash),"served Atlas constitution does not carry the ratified content hash")
  for(const isin of ["IE00BK5BQT80","IE00BMC38736","IE00BK5BR733","IE00BKPTXQ89"]){
    expect(served.includes(isin),`served Atlas constitution is missing identity ${isin}`)
  }
}

// SBR still IS generated, so the served document must carry the spec's own numbers.
for(const [file,version,weights] of [["public/silicon-brick-road.html",`v${SILICON_BRICK_ROAD.version}`,"VWRA 61.89 · EQAC 9.67 · SMH 4.83 · BTC 4.83 · DBMFE 14.25 · IBKR 0.95 · A35 3.58"],[sbrDownload,`v${SILICON_BRICK_ROAD.version}`,"VWRA 61.89 · EQAC 9.67 · SMH 4.83 · BTC 4.83 · DBMFE 14.25 · IBKR 0.95 · A35 3.58"]] as const){const t=read(file);expect(t.includes(version),`${file}: wrong version`);expect(t.includes(weights),`${file}: wrong target`);expect(t.includes("LU2951555403")&&t.includes("iMGP DBi Managed Futures"),`${file}: DBMFE identity missing`)}
expect(read("public/silicon-brick-road.html")===read(sbrDownload),"SBR served/download constitutions differ")
for(const file of ["lib/next-best-move.ts","lib/ladder.ts","lib/sbr-governance.ts","components/sbr/sbr-dashboard.tsx","components/reports/sbr-report-page.tsx","app/api/cron/monthly/route.ts"]){const t=read(file);for(const p of [/Start with IMID/i,/IMID 80%/i,/IB01 5%/i,/Constitution v3\.[12]/i])expect(!p.test(t),`${file}: stale active instruction ${p}`)}
const init=read("scripts/init-db.mjs");expect(!/IMID 52%|IWQU 29%/.test(init),"init-db still seeds retired Atlas mandate")
// The §5.6 stand-ins must NOT be in the migration engine's legacy set any more — that branch
// returns with no contribution destination, so classifying a held sleeve there freezes
// routing. Asserted as an absence, because the v11 version of this line asserted their
// PRESENCE and would have kept the freeze in place.
const engine=read("lib/portfolio-engine-v2.ts");expect(!/LEGACY_ATLAS = new Set\(\[[^\]]*"(VWO|GBTC|SMH\.US)"/.test(engine),"migration engine still treats a §5.6 stand-in as legacy")
expect(engine.includes("mandatedSleeveFor"),"migration engine does not consult the §5.6 vehicle map before classifying a row as legacy")
// Behavioural, not textual. The v11 version pinned a literal source line — which said nothing
// about whether the aggregation worked, and would have passed unchanged while v1.2 inverted
// the sleeve's direction (BTC was the sleeve and IBIT folded in; now IBIT is the sleeve).
for(const vehicle of ["BTC","GBTC","IBIT"]){
  expect(economicSleeveTicker(vehicle,"atlas-core")==="IBIT",`Atlas bitcoin aggregation: ${vehicle} does not resolve to the IBIT sleeve`)
  expect(economicSleeveTicker(vehicle,"silicon-brick-road")==="BTC",`SBR bitcoin aggregation: ${vehicle} does not resolve to the BTC sleeve`)
}
// GovernanceSeal is not legacy — PR #52 deliberately wired it in as the current ring-gauge
// design, replacing the old plain-text "GOVERNANCE STATUS" band.
const page=read("app/page.tsx");for(const old of ["<DecisionLadderCard","<ComplianceBoard","<HealthMethodology"])expect(!page.includes(old),`Atlas first page still renders legacy ${old}`)
expect(page.includes("<GovernanceSeal"),"Atlas first page is missing the current GovernanceSeal ring")
for(const file of ["app/portfolio/page.tsx","app/reports/page.tsx","app/risk/page.tsx","app/forecast/page.tsx"])expect(read(file).includes("activePortfolioContext"),`${file}: route is not active-owner scoped`)
if(failures.length)throw new Error(`Current-runtime guard failed:\n${failures.join("\n")}`)
console.log("Current-runtime guard passed: canonical documents, engines and app agree ✓")
