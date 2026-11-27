import {Miniflare,convertV4MiniflareOptions} from 'miniflare';import {readFile,readdir} from 'node:fs/promises';import {strict as assert} from 'node:assert';
import {savePaper,rowPaper} from './research.ts';import {metadataStep,metadataProtectedSnapshot,metadataAudit} from './metadata-maintenance.ts';import {paperMetadata,metadataId} from './paper-metadata.ts';import {reserveRequest} from './scholarly/provider.ts';import {readHkis} from './hkis-publication.ts';
const mf=new Miniflare(convertV4MiniflareOptions({outboundService:async()=>{throw Error('No live network permitted')},modules:true,scriptPath:'dist/server/index.js',compatibilityDate:'2026-09-01',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],bindings:{HKIS_OWNER_EMAIL:'owner@example.test'},assets:{directory:'dist/client',binding:'ASSETS',run_worker_first:true,routerConfig:{has_user_worker:true}}}));
try{const db=await mf.getD1Database('DB');for(const f of(await readdir('drizzle')).filter(f=>f.endsWith('.sql')).sort())for(const q of(await readFile('drizzle/'+f,'utf8')).split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.prepare(q).run();
for(let i=0;i<5;i++)await savePaper(db,{doi:'10.9999/test-'+i,title:'TCAD transistor test '+i,url:'https://doi.org/10.9999/test-'+i,publisher:'IEEE',journal:'Test',sourceId:'ieee-ted',issn:'',publishedAt:'2026-10-01',datePrecision:'day',authors:[],affiliations:[],abstract:null,keywords:[],provenance:{recordType:'journal-article'},sourceIndexedAt:null,discovery:'crossref'},'2026-10-01T00:00:00Z');await db.prepare("UPDATE research_papers SET provenance_json='{}'").run();
assert.equal((await metadataAudit(db)).counts.sourceTypesRecoverable,5);const before=await metadataProtectedSnapshot(db);const local=await metadataStep(db,{},'owner','local',true);assert.equal(local.protectedUnchanged,true);assert.equal((await metadataAudit(db)).counts.formUnknown,0);assert.equal(await metadataProtectedSnapshot(db),before);
let calls=0;const mock=async url=>{calls++;const u=new URL(url);assert.equal(u.hostname,'api.openalex.org');assert.ok(u.searchParams.get('select').includes('type'));return Response.json({results:Array.from({length:5},(_,i)=>({id:'https://openalex.org/W'+(100+i),doi:'https://doi.org/10.9999/test-'+i,type:'review',authorships:[{author:{display_name:'Researcher'},author_position:'first',is_corresponding:true,institutions:[{id:'https://openalex.org/I1',ror:'https://ror.org/012345678',display_name:'University A'}]}]}))})};
const added=await metadataStep(db,{},'owner','openalex',true,mock);assert.equal(calls,1);assert.equal(added.requests,1);assert.equal(added.protectedUnchanged,true);assert.equal((await metadataAudit(db)).counts.normalizedInstitution,5);assert.equal(await metadataProtectedSnapshot(db),before);const p=rowPaper(await db.prepare('SELECT * FROM research_papers LIMIT 1').first());const id=paperMetadata(p).institutions[0].id;
const themes=await(await mf.dispatchFetch('https://local.test/api/site/research/themes')).json();assert.equal(themes.topics.find(t=>t.id===id).total,5);const filtered=await(await mf.dispatchFetch('https://local.test/api/site/research/papers?min=0&theme='+encodeURIComponent(id))).json();assert.equal(filtered.total,5);const mcp=await readHkis(db,'owner',{section:'papers',topic:id,limit:10});assert.equal(mcp.items.length,5);assert.equal(mcp.items[0].data.metadata.publication.forms[0],'form-review');
const headers={'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test'};assert.equal((await mf.dispatchFetch('https://local.test/api/site/research/metadata-maintenance')).status,403);assert.equal((await mf.dispatchFetch('https://local.test/api/site/research/metadata-maintenance',{headers})).status,200);assert.equal((await mf.dispatchFetch('https://local.test/api/site/research/metadata-maintenance',{method:'POST',headers:{...headers,origin:'https://evil.test','content-type':'application/x-www-form-urlencoded'},body:'action=local-next'})).status,403);
const paper=JSON.parse(await readFile('sites/fixtures/acs-affiliations-6c04040.json','utf8'));
const saved=await savePaper(db,paper,'2026-11-27T00:00:00Z');
const preserved=await metadataProtectedSnapshot(db);
const rpc=async args=>{const response=await mf.dispatchFetch('https://local.test/mcp',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'hkis_read',arguments:args}})});assert.equal(response.status,200);return (await response.json()).result.structuredContent;};
const detail=(await rpc({section:'papers',id:paper.doi})).items[0].data;
assert.equal(detail.metadata.institutionStatus,'partial');
assert.equal(detail.metadata.institutions.length,6);
assert.equal(detail.metadata.institutions.flatMap(i=>i.evidence).length,14);
assert.deepEqual(detail.affiliations,paper.affiliations);
for(const id of [metadataId('University of Science and Technology of China'),metadataId('https://ror.org/04c4dkn09')]){
 const paperList=await mf.dispatchFetch('https://local.test/api/site/research/papers?min=0&theme='+encodeURIComponent(id),{headers});assert.equal(paperList.status,200);
 assert.equal((await paperList.json()).papers[0].id,saved.id);
 assert.equal((await rpc({section:'papers',topic:id})).items[0].data.id,saved.id);
}
const detailPage=await mf.dispatchFetch('https://local.test/research/'+saved.id,{headers});assert.equal(detailPage.status,200);
const html=await detailPage.text();
assert.match(html,/首位作者单位：<!-- -->Suzhou National Laboratory<\/p>/);
assert.match(html,/按完整署名核验机构名/);
assert.match(html,/ChangXin Memory Technologies, Inc.<\/a>/);
assert.equal(await metadataProtectedSnapshot(db),preserved);
const simultaneous=await Promise.allSettled(['one','two'].map(id=>reserveRequest(db,id,'semanticscholar',true,Date.now(),true)));assert.equal(simultaneous.filter(x=>x.status==='fulfilled').length,1);assert.equal((await db.prepare('SELECT count(*) n FROM ai_receipts').first()).n,0);console.log('METADATA D1 OK: source recovery, precise DOI, affiliation SSR and legacy/canonical filters/MCP, owner native maintenance, global concurrent reservation, unchanged protected snapshot, zero models/live network');
}finally{await mf.dispose()}
