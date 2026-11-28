import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {readdir,readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {XMLParser} from 'fast-xml-parser';
import {RESEARCH_SOURCES} from './research-config.ts';

const baseline=process.env.HKIS_STATUS_BASELINE;
let outbound=0;
const mf=new Miniflare(convertV4MiniflareOptions({outboundService:async()=>{outbound++;return new Response('no egress',{status:599})},modules:true,scriptPath:baseline||'dist/server/index.js',compatibilityDate:'2026-09-01',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],bindings:{HKIS_OWNER_EMAIL:'fixture-owner@example.org'}}));
const origin='https://local.test',owner={'oai-authenticated-user-id':'fixture-owner','oai-authenticated-user-email':'fixture-owner@example.org'};
const call=(args,headers=owner)=>mf.dispatchFetch(origin+'/mcp',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'hkis_read',arguments:args}})});
const read=async args=>{
 const started=performance.now(),response=await call(args),raw=await response.text(),elapsed=Math.round(performance.now()-started);
 const reply=JSON.parse(raw);assert.equal(response.status,200,raw.slice(0,500));assert.equal(reply.result?.isError,false,raw.slice(0,500));
 return {data:reply.result.structuredContent,bytes:Buffer.byteLength(raw),elapsed};
};
try{
 const db=await mf.getD1Database('DB');
 for(const file of(await readdir('drizzle')).filter(f=>f.endsWith('.sql')).sort())for(const sql of(await readFile('drizzle/'+file,'utf8')).split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.prepare(sql).run();
 const day='2026-11-27',key=day+'/20',started='2026-11-27T12:00:00.000Z',finished='2026-11-27T12:04:00.000Z',nextDay='2026-11-28',nextStarted=nextDay+'T00:00:00.000Z';
 const sourceIds=RESEARCH_SOURCES.map(s=>s.id),n=3400,fixtureText='The fabricated MOSFET devices exhibited switching. We measured current-voltage curves and used TCAD simulations to evaluate the field. ';
 await db.prepare(`WITH RECURSIVE fixture(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM fixture WHERE i<?)
   INSERT INTO research_papers(id,doi,title,normalized_title,url,publisher,journal,source_id,issn,published_at,date_precision,authors_json,affiliations_json,abstract,keywords_json,topics_json,provenance_json,relevance,priority,reasons_json,rule_version,first_seen,last_seen,updated_at,content_hash)
   SELECT 'fixture-'||i,'10.9999/status-'||i,'Fabricated MOSFET '||i,'fabricated mosfet '||i,'https://doi.org/10.9999/status-'||i,'IEEE','Synthetic source','ieee-ted','0018-9383',?,'day',
    json_array(json_object('name','Synthetic Author','affiliations',json_array('Lab '||i||', Synthetic University'))),json_array('Lab '||i||', Synthetic University'),
    CASE WHEN i%4<>0 THEN ? END,'["MOSFET","TCAD"]','[]','{}',80,80,'[]','fixture',?,?,?,'fixture-hash-'||i FROM fixture`).bind(n,day,fixtureText.repeat(8),started,finished,finished).run();
 await db.prepare(`INSERT INTO research_analyses(id,paper_id,content_hash,config_hash,config_json,schema_version,status,gate_json,result_json,created_at,updated_at)
  SELECT 'analysis-'||id,id,content_hash,'tool-config','{}','fixture','completed','{}',?,first_seen,updated_at FROM research_papers`).bind(JSON.stringify({summary:fixtureText.repeat(4)})).run();
 for(const s of RESEARCH_SOURCES.slice(0,29))await db.prepare('INSERT INTO research_sources(id,publisher,name,issn,rss_url,last_checked,last_success,rss_status,count) VALUES(?,?,?,?,?,?,?,?,?)').bind(s.id,s.publisher,s.name,'0000-0000','https://example.invalid/fixture',finished,finished,'not_configured',12).run();
 await db.prepare("INSERT INTO research_batches(key,date,slot,status,sources_json,started_at,finished_at,closed_at,close_reason) VALUES(?,?,20,'finished',?,?,?,?,'fixture_page_budget'),(?,?,8,'running',?,?,NULL,NULL,NULL)").bind(key,day,JSON.stringify(sourceIds),started,finished,finished,nextDay+'/08',nextDay,JSON.stringify(sourceIds),nextStarted).run();
 const hasManual=(await db.prepare("PRAGMA table_info('research_batches')").all()).results.some(c=>c.name==='mode');
 if(hasManual)await db.prepare("INSERT INTO research_batches(key,date,slot,mode,status,sources_json,started_at) VALUES('fixture-manual',?,20,'manual','running',?,?)").bind(nextDay,JSON.stringify(sourceIds),nextDay+'T00:00:01.000Z').run();
 const citations=[{paperId:'fixture-1',field:'title',quote:'Fabricated MOSFET',title:'Fabricated MOSFET 1',journal:'Synthetic source',url:'https://doi.org/10.9999/status-1'}];
 const evidence={newPapers:24,withAbstract:18,missingAbstract:6,citations,frozenAt:finished,coverage:{status:'partial',configuredSourceCount:sourceIds.length,configurationBasis:'frozen_at_start',expectedSources:sourceIds.length,attemptedSources:28,checkedSources:27,completeSources:13,runs:sourceIds.map(sourceId=>({sourceId,history:Array.from({length:80},(_,i)=>({at:finished,start:i*5,end:i*5+5,state:'durable',receipt:'frozen archive marker'}))}))}};
 const hash='b'.repeat(64),summary='隔离验证：只记录部分采集覆盖。';
 await db.prepare("INSERT INTO research_briefs(batch_key,date,slot,status,summary,evidence_json,content_hash,revision,method,created_at,updated_at) VALUES(?,?,20,'published',?,?,?,2,'assistant-reviewed-v1',?,?)").bind(key,day,summary,JSON.stringify(evidence),hash,finished,finished).run();
 const original=await db.prepare('SELECT evidence_json,content_hash FROM research_briefs WHERE batch_key=?').bind(key).first();
 if(baseline){
  try{const r=await read({section:'status'});console.log(JSON.stringify({baseline:true,bytes:r.bytes,localMs:r.elapsed,rawBriefBytes:Buffer.byteLength(original.evidence_json),themeCount:r.data.items[0]?.data?.researchThemes?.length}));}
  catch(e){console.log('Baseline could not deliver the seeded large status: '+String(e).slice(0,650));process.exitCode=2;}
 }else{
  const r=await read({section:'status'}),data=r.data.items[0].data;
  assert.ok(r.bytes<50000,'Status transport must not grow with stored paper rows or run histories: '+r.bytes);
  assert.deepEqual(data.counts,{papers:n,abstracts:n-n/4});
  assert.equal(data.configuredSources,sourceIds.length);
  assert.deepEqual(data.sources.map(s=>s.id),sourceIds);
  assert.equal(data.sources.filter(s=>s.stored).length,29);
  assert.equal(data.sources.find(s=>s.stored).last_success,finished);
  assert.equal(data.latestBatch.key,nextDay+'/08');assert.equal(data.latestBatch.batchStatus,'running');
  assert.equal(data.latestBatch.executionState,'awaiting_reconciliation');assert.equal(data.latestBatch.closeReason,null);
  if(hasManual)assert.equal(data.latestManualBatch.key,'fixture-manual');
  assert.equal(data.latestBrief.batchKey,key);assert.equal(data.latestBrief.status,'published');
  assert.equal(data.latestBrief.contentHash,hash);assert.equal(data.latestBrief.summary,summary);
  assert.equal(data.latestBrief.evidence.coverage.status,'partial');assert.equal(data.latestBrief.evidence.coverage.expectedSources,sourceIds.length);
  assert.equal(data.latestBrief.evidence.coverage.checkedSources,27);assert.equal(data.latestBrief.evidence.coverage.completeSources,13);
  assert.deepEqual(data.latestBrief.evidence.citations,citations);
  assert.equal(data.latestBrief.evidenceScope,'compact_frozen_summary');assert.equal(data.latestBrief.evidence.coverage.runs,undefined);
  assert.deepEqual(data.interfaces.capabilitiesQuery,{section:'capabilities'});
  assert.equal(data.researchThemes,undefined);assert.equal(data.researchThemeCounts.path,'/api/site/research/themes');
  const archive=(await read(data.latestBrief.archiveQuery)).data.items[0].data;
  assert.equal(archive.contentHash,hash);assert.deepEqual(archive.evidence,evidence);
  const themes=await mf.dispatchFetch(origin+data.researchThemeCounts.path,{headers:owner});
  assert.equal(themes.status,200);const theme=await themes.json();
  assert.equal(theme.total,n);assert.equal(theme.topics.find(t=>t.id==='logic').total,n);
  assert.equal(theme.topics.find(t=>t.id==='method-experiment').total,n);
  const filtered=(await read({section:'papers',id:'10.9999/status-1',topic:'method-experiment',limit:1})).data.items;
  assert.equal(filtered.length,1);assert.equal(filtered[0].data.id,'fixture-1');
  const rss=await mf.dispatchFetch(origin+'/feeds/research.xml?section=status',{headers:owner});assert.equal(rss.status,200);
  assert.deepEqual(JSON.parse(new XMLParser().parse(await rss.text()).rss.channel.item['hkis:data']),data);
  assert.equal((await call({section:'status'},{})).status,401);
  assert.equal((await call({section:'status'},{...owner,'oai-authenticated-user-email':'other@example.org'})).status,403);
  assert.deepEqual(await db.prepare('SELECT evidence_json,content_hash FROM research_briefs WHERE batch_key=?').bind(key).first(),original);
  assert.equal((await db.prepare('SELECT count(*) n FROM ai_receipts').first()).n,0);
  assert.equal(outbound,0);
  console.log(JSON.stringify({statusWorker:'ok',papers:n,analyses:n,configuredSources:sourceIds.length,rawBriefBytes:Buffer.byteLength(original.evidence_json),bytes:r.bytes,localMs:r.elapsed}));
 }
}finally{await mf.dispose()}
