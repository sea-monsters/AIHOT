// Native workerd + real D1. Only the incident's storage RPC latency and the
// scheduled clock are simulated; no provider access or production writes.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {initResearch} from './research.ts';
import {admitRun,fencedRunDatabase} from './research-lifecycle.ts';
import {captureIngestion} from './research-ingestion.ts';
import {RESEARCH_SOURCES} from './research-config.ts';
import {freezeRuntime,frozenRuntimeHeaders,RUNTIME_MANIFEST_PATH,RUNTIME_ROOT} from './research-runtime-contract.ts';
import {slotOutcome} from './run-research-slot.mjs';

const old=process.argv.includes('--baseline'),pin='6d64fc0cacb422fa2e82e710c4f9848864a272a1';
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const day=new Date(Date.now()+86400000).toISOString().slice(0,10),key=day+'/20';
const finishAt=Date.parse(day+'T12:05:06.749Z'),startedAt=new Date(Date.parse(day+'T11:58:26.822Z')).toISOString();
const dir=await mkdtemp(join(tmpdir(),'hkis-finish-latency-')),outfile=join(dir,'worker.mjs');
await build({stdin:{contents:`
import {researchRuntimeApi} from ${JSON.stringify(resolve('sites/research-runtime.ts'))};
const Date0=Date;let now=${finishAt},latency=0;
globalThis.Date=class extends Date0{constructor(...args){super(...(args.length?args:[now]))}static now(){return now}};
function withLatency(db){
 const statements=new WeakMap();
 return {prepare(q){let s=db.prepare(q);const tick=()=>{now+=latency;};
  const p={bind(...args){s=s.bind(...args);statements.set(p,s);return p},
   first(...args){tick();return s.first(...args)},all(){tick();return s.all()},run(){tick();return s.run()}};
  statements.set(p,s);return p;},
  batch(ss){now+=latency;return db.batch(ss.map(s=>statements.get(s)||s));}};
}
export default {async fetch(req,env){
 const url=new URL(req.url);
 if(url.pathname==='/fixture'){const p=await req.json();latency=p.latency;now=p.now;return Response.json({now})}
 const response=await researchRuntimeApi(req,{...env,DB:withLatency(env.DB)});
 const headers=new Headers(response.headers);headers.set('x-fixture-clock',String(now));
 return new Response(response.body,{status:response.status,headers});
}};
`,resolveDir:process.cwd(),sourcefile:'finish-latency-worker.ts'},outfile,bundle:true,format:'esm',platform:'neutral',conditions:['workerd','browser','module'],mainFields:['module','main'],external:['node:*','cloudflare:*'],define:{'process.env.HKIS_BUILD_SHA':JSON.stringify(revision)}});
const owner={'oai-authenticated-user-id':'fixture-owner','oai-authenticated-user-email':'fixture@example.org'};
const base='https://fixture.chatgpt.site';
const mf=new Miniflare(convertV4MiniflareOptions({rootPath:dir,scriptPath:outfile,modules:true,compatibilityDate:'2026-09-01',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],bindings:{HKIS_OWNER_EMAIL:'fixture@example.org'},outboundService:async()=>{throw Error('Fixture must not call a supplier/model')}}));
try{
 const db=await mf.getD1Database('DB');
 for(const f of (await readdir('drizzle')).filter(f=>f.endsWith('.sql')).sort())for(const sql of (await readFile('drizzle/'+f,'utf8')).split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.prepare(sql).run();
 await initResearch(db);
 const sourceIds=['nature-communications','nature'];
 await db.prepare("INSERT INTO research_batches(key,date,slot,status,sources_json,started_at) VALUES(?,?,20,'running',?,?)").bind(key,day,JSON.stringify(sourceIds),day+'T12:00:12.885Z').run();
 const origins=[];
 for(const [index,id] of sourceIds.entries()){
  const source=RESEARCH_SOURCES.find(s=>s.id===id),at=day+'T12:01:00.000Z';
  const run=await admitRun(db,id,key,'fixture',at);assert.ok(run);origins.push(run.id);
  const stateKey='crossref:'+id,checkpoint={stateKey,before:'{}',after:JSON.stringify({fixture:'advanced once',sourceId:id})};
  await db.prepare("INSERT INTO research_settings(key,value) VALUES(?,'{}')").bind(stateKey).run();
  const entries=Array.from({length:22},(_,i)=>{const doi='10.9999/latency-'+index+'-'+i;return {store:true,scope:false,paper:{doi,url:'https://doi.org/'+doi,title:'Synthetic TCAD interface measured '+index+'-'+i,authors:[],affiliations:[],abstract:null,sourceIndexedAt:null,publishedAt:day,datePrecision:'day',keywords:[],sourceId:id,issn:source.issn,publisher:source.publisher,journal:source.name,discovery:'crossref',provenance:{}}}});
  await captureIngestion(fencedRunDatabase(db,run.id),id,'crossref',entries,run.id,key,checkpoint);
  await db.prepare("UPDATE research_runs SET status='persist_pending',close_reason='work_pending',closed_at=? WHERE id=?").bind(at,run.id).run();
  await db.prepare('DELETE FROM research_settings WHERE key=?').bind(run.key).run();
 }
 await db.prepare("INSERT INTO research_settings(key,value) VALUES(?,'12')").bind('collection-budget:'+key).run();
 const count=async(sql)=>Number((await db.prepare(sql).first()).n);
 const dispatch=(path,body,headers=owner)=>mf.dispatchFetch(base+path,body===undefined?{headers}:{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body)});
 const description=await (await dispatch(RUNTIME_MANIFEST_PATH)).json(),frozen=await freezeRuntime(description,pin,startedAt,20);
 const automationId=crypto.randomUUID(),slotDeadline=Date.parse(startedAt)+538000;
 let now=finishAt;
 const statuses=[];
 const runFinish=async({at=now,latency=275,deadlineAt=Math.min(slotDeadline,at+50000)}={})=>{
  await dispatch('/fixture',{now:at,latency});
  const requestId=crypto.randomUUID(),headers={...owner,...frozenRuntimeHeaders(frozen),'x-hkis-operation-id':requestId,'x-hkis-automation-id':automationId};
  const res=await dispatch(RUNTIME_ROOT+'/finish',{batchKey:key,maxMs:6000,deadlineAt:new Date(deadlineAt).toISOString()},headers);
  now=Number(res.headers.get('x-fixture-clock'));
  const payload=await res.clone().json(),decoded=await slotOutcome(res);
  assert.equal(payload.requestId,requestId);
  return {http:res.status,payload,decoded,elapsed:now-at};
 };
 const cutoff=await runFinish({latency:0,deadlineAt:finishAt+900});
 assert.equal(cutoff.http,409);assert.equal(cutoff.payload.recovery.processed,0);assert.equal(await count('SELECT count(*) n FROM research_papers'),0);
 const first=await runFinish();statuses.push(first);
 if(first.http>=500) console.log("FAILURE TRACE",(await db.prepare("SELECT phase,state,reason,remaining_ms FROM research_operations ORDER BY started_at").all()).results,(await db.prepare("SELECT source_id,status,close_reason,details_json FROM research_runs WHERE source_id='__finalize__'").all()).results);
 if(old){
  assert.equal(first.http,409,JSON.stringify(first));
  assert.equal(first.payload.code,'ingestion_pending');
  assert.equal(first.decoded.recovery.processedItems,0,JSON.stringify(first));
  assert.equal(await count('SELECT count(*) n FROM research_papers'),0);
 }else{
  assert.equal(first.http,409,JSON.stringify(first));
  assert.equal(first.decoded.recovery.confirmed,true,JSON.stringify(first));
  assert.ok(first.decoded.recovery.processedItems>0,JSON.stringify(first));
  assert.equal((await db.prepare('SELECT status FROM research_batches WHERE key=?').bind(key).first()).status,'running');
  for(let i=0;statuses.at(-1).http===409&&i<5;i++){
   const prev=statuses.at(-1);
   assert.ok(prev.decoded.recovery?.confirmed&&prev.decoded.recovery.processedItems>0,JSON.stringify(prev));
   statuses.push(await runFinish());
  }
  assert.equal(statuses.at(-1).http,200,JSON.stringify(statuses));
  assert.equal(statuses.at(-1).payload.batchStatus,'finished');
  assert.equal(await count("SELECT count(*) n FROM research_ingestion_work WHERE status='pending'"),0);
  assert.equal(await count('SELECT count(DISTINCT doi) n FROM research_papers'),44);
  assert.equal(await count('SELECT count(*) n FROM research_batch_members'),44);
  assert.equal(await count("SELECT count(*) n FROM research_settings WHERE key LIKE 'crossref:%' AND value LIKE '%advanced once%'"),2);
  const duplicate=await runFinish();assert.equal(duplicate.http,200);assert.equal(await count('SELECT count(*) n FROM research_papers'),44);
 }
 assert.ok(statuses.every(s=>s.elapsed<15000),JSON.stringify(statuses.map(s=>s.elapsed)));
 assert.equal((await db.prepare('SELECT value FROM research_settings WHERE key=?').bind('collection-budget:'+key).first()).value,'12');
 assert.equal(await count('SELECT count(*) n FROM ai_receipts'),0);
 for(const id of origins)assert.equal((await db.prepare('SELECT finished_at FROM research_runs WHERE id=?').bind(id).first()).finished_at,null);
 console.log('SCHEDULED FINISH LATENCY '+(old?'BASELINE REPRODUCED':'RECOVERY VERIFIED'),JSON.stringify(statuses.map(s=>({http:s.http,status:s.payload.batchStatus||s.payload.code,processed:s.decoded.recovery?.processedItems,remaining:s.decoded.recovery?.remainingItems,elapsed:s.elapsed}))));
}finally{await mf.dispose();await rm(dir,{recursive:true,force:true});}
