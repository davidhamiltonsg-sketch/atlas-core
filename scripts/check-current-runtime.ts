import fs from "node:fs"
import { ATLAS_SPEC, SBR_SPEC } from "../lib/portfolio-spec"
import { ATLAS_CORE, SILICON_BRICK_ROAD } from "../lib/constitutions"

const failures:string[]=[]
const read=(f:string)=>fs.readFileSync(f,"utf8")
const expect=(ok:boolean,msg:string)=>{if(!ok)failures.push(msg)}
// Version tripwires stay HARDCODED on purpose: they are what stops a constitution version
// moving silently. The weight strings below are derived from the spec instead, because the
// failure they actually guard against is "spec changed, served documents not regenerated" —
// pinning both sides by hand only guarantees they were edited together, not that the HTML
// on disk was rebuilt.
expect(ATLAS_CORE.version==="11.2","Atlas runtime version is not 11.2")
expect(SILICON_BRICK_ROAD.version==="10.6","SBR runtime version is not 10.6")
expect(ATLAS_SPEC.funds.map(f=>`${f.ticker}:${f.target}`).join("|")==="VWRA:57.4|SMH:10|VFEM:12|BTC:5.6|V:5|DBMF:10|MMLP:0","Atlas canonical weights drifted")
expect(SBR_SPEC.funds.map(f=>`${f.ticker}:${f.target}`).join("|")==="VWRA:65|EQAC:10|SMH:5|BTC:5|DBMFE:10|A35:5","SBR canonical weights drifted")
// Download filenames are derived from the runtime version, matching generate-constitutions.ts.
const atlasDownload=`public/downloads/atlas-core-constitution-v${ATLAS_CORE.version}.html`
const sbrDownload=`public/downloads/silicon-brick-road-constitution-v${SILICON_BRICK_ROAD.version}.html`
const atlasWeights=ATLAS_SPEC.funds.map(f=>`${f.ticker} ${f.target}`).join(" · ")
for(const [file,version,weights] of [["public/atlas-core-constitution.html",`v${ATLAS_CORE.version}`,atlasWeights],[atlasDownload,`v${ATLAS_CORE.version}`,atlasWeights],["public/silicon-brick-road.html",`v${SILICON_BRICK_ROAD.version}`,"VWRA 65 · EQAC 10 · SMH 5 · BTC 5 · DBMFE 10 · A35 5"],[sbrDownload,`v${SILICON_BRICK_ROAD.version}`,"VWRA 65 · EQAC 10 · SMH 5 · BTC 5 · DBMFE 10 · A35 5"]] as const){const t=read(file);expect(t.includes(version),`${file}: wrong version`);expect(t.includes(weights),`${file}: wrong target`);if(file.includes("silicon-brick-road")){expect(t.includes("LU2951555403")&&t.includes("iMGP DBi Managed Futures"),`${file}: DBMFE identity missing`)}else{expect(t.includes("IE00B3VVMM84")&&t.includes("IE00BKPTXQ89")&&t.includes("92826C839"),`${file}: v11 identities missing`)}}
expect(read("public/atlas-core-constitution.html")===read(atlasDownload),"Atlas served/download constitutions differ")
expect(read("public/silicon-brick-road.html")===read(sbrDownload),"SBR served/download constitutions differ")
for(const file of ["lib/next-best-move.ts","lib/ladder.ts","lib/sbr-governance.ts","components/sbr/sbr-dashboard.tsx","components/reports/sbr-report-page.tsx","app/api/cron/monthly/route.ts"]){const t=read(file);for(const p of [/Start with IMID/i,/IMID 80%/i,/IB01 5%/i,/Constitution v3\.[12]/i])expect(!p.test(t),`${file}: stale active instruction ${p}`)}
const init=read("scripts/init-db.mjs");expect(!/IMID 52%|IWQU 29%/.test(init),"init-db still seeds retired Atlas mandate")
const engine=read("lib/portfolio-engine-v2.ts");expect(engine.includes('"SMH.US"')&&engine.includes('"GBTC"'),"migration engine lacks legacy identities")
const identity=read("lib/instrument-identity.ts");expect(identity.includes('symbol === "IBIT" || symbol === "GBTC"'),"Bitcoin economic-sleeve aggregation missing")
// GovernanceSeal is not legacy — PR #52 deliberately wired it in as the current ring-gauge
// design, replacing the old plain-text "GOVERNANCE STATUS" band.
const page=read("app/page.tsx");for(const old of ["<DecisionLadderCard","<ComplianceBoard","<HealthMethodology"])expect(!page.includes(old),`Atlas first page still renders legacy ${old}`)
expect(page.includes("<GovernanceSeal"),"Atlas first page is missing the current GovernanceSeal ring")
for(const file of ["app/portfolio/page.tsx","app/reports/page.tsx","app/risk/page.tsx","app/forecast/page.tsx"])expect(read(file).includes("activePortfolioContext"),`${file}: route is not active-owner scoped`)
if(failures.length)throw new Error(`Current-runtime guard failed:\n${failures.join("\n")}`)
console.log("Current-runtime guard passed: canonical documents, engines and app agree ✓")
