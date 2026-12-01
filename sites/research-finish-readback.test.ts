import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {researchRuntimeApi} from './research-runtime.ts';
import {initResearch} from './research.ts';
import {admitRun,fencedRunDatabase} from './research-lifecycle.ts';
import {captureIngestion} from './research-ingestion.ts';
import {fromCrossref} from './research-domain.ts';
import {RESEARCH_SOURCES} from './research-config.ts';
import {createResearchClient} from './run-research-slot.mjs';
import {runResearchSlot} from './research-slot.ts';
import {freezeRuntime,runtimeDescription,DEFAULT_RUNTIME_MANIFEST,RUNTIME_READBACK_PATH,RUNTIME_ROOT,frozenRuntimeHeaders} from './research-runtime-contract.ts';
const now=Date.parse('2026-12-01T00:07:00Z'),at=new Date(now).toISOString(),key='2026-12-01/08',sourceRevision='a'.repeat(40),bootstrap='b'.repeat(40),origin='https://fixture.chatgpt.site';
function fixture(){
 const sql=new DatabaseSync(':memory:');sql.function('fixture_now',()=>new Date().toISOString());const clock=(q:string)=>q.replaceAll("strftime('%Y-%m-%dT%H:%M:%fZ','now')",'fixture_now()');
 for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sql.exec(clock(readFileSync('drizzle/'+f,'utf8')));
 const hooks:{before?: (qs:string[])=>void;after?: (qs:string[])=>void}={};let writes=0;
 const db={prepare(q:string){const p=sql.prepare(clock(q));let args:any[]=[];return {q,bind(...v:any[]){args=v;return this},async first(){return p.get(...args)??null},async all(){return {results:p.all(...args)}},runSync(){writes++;return {meta:{changes:Number(p.run(...args).changes)}}},async run(){hooks.before?.([q]);const r=this.runSync();hooks.after?.([q]);return r}}},async batch(ss:any[]){const qs=ss.map(s=>s.q);hooks.before?.(qs);sql.exec('BEGIN');let out;try{out=ss.map(s=>s.runSync());sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}hooks.after?.(qs);return out;}};
 return {sql,db,hooks,writes:()=>writes,env:{DB:db,HKIS_OWNER_EMAIL:'fixture@example.invalid'},papers:()=>Number(sql.prepare('SELECT count(*) n FROM research_papers').get()?.n),pending:()=>Number(sql.prepare("SELECT coalesce(sum(records),0) n FROM research_ingestion_work WHERE status='pending'").get()?.n)};
}
async function seed(f:ReturnType<typeof fixture>,count:number){
 await initResearch(f.db);
 f.sql.prepare("INSERT INTO research_batches(key,date,slot,status,mode,sources_json,started_at) VALUES(?,'2026-12-01',8,'running','scheduled','[\"ieee-ted\"]',?)").run(key,at);
 if(!count)return;
 const source=RESEARCH_SOURCES.find(s=>s.id==='ieee-ted')!,lease=await admitRun(f.db,source.id,key,'service',at,now+20000);assert.ok(lease);
 const guarded=fencedRunDatabase(f.db,lease.id);
 const papers=Array.from({length:count},(_,i)=>({paper:fromCrossref({DOI:'10.9999/finish-ack-'+i,title:['Synthetic TCAD transistor test '+i],type:'journal-article',published:{'date-parts':[[2026,12,1]]}},source)!,store:true,scope:false}));
 await captureIngestion(guarded,source.id,'rss',papers,lease.id,key);
 f.sql.prepare("UPDATE research_runs SET status='persist_pending',close_reason='work_pending',closed_at=? WHERE id=?").run(at,lease.id);
 f.sql.prepare('DELETE FROM research_settings WHERE key=? AND value=?').run(lease.key,lease.lockValue);
}
for(const mode of ['before-drain','after-partial-commit','after-terminal-commit','after-http-success','known-pending','live-lease'] as const)test('exact runtime readback after '+mode,async(t)=>{
 t.mock.timers.enable({apis:['Date'],now});
 const f=fixture(), previous=process.env.HKIS_BUILD_SHA, oldFetch=globalThis.fetch;let egress=0;
 try{
  process.env.HKIS_BUILD_SHA=sourceRevision;globalThis.fetch=async()=>{egress++;throw Error('no external calls in fixture')};
  const frozen=await freezeRuntime(await runtimeDescription(sourceRevision),bootstrap,at,8),automation=crypto.randomUUID(),op=crypto.randomUUID(),header={...frozenRuntimeHeaders(frozen),'x-hkis-automation-id':automation,'content-type':'application/json'};
  const request=(path:string,id:string,body?:any,signal?:AbortSignal,headers:Record<string,string>={})=>new Request(origin+path,{method:body?'POST':'GET',headers:{...header,'x-hkis-operation-id':id,...headers},...(body?{body:JSON.stringify(body)}:{}),signal});
  const post=(id:string,signal?:AbortSignal)=>researchRuntimeApi(request(RUNTIME_ROOT+'/finish',id,{batchKey:key,maxMs:6000,deadlineAt:new Date(now+50000).toISOString()},signal),f.env);
  const read=(id=op,headers:Record<string,string>={},batch=key)=>researchRuntimeApi(request(RUNTIME_READBACK_PATH+'?'+new URLSearchParams({batchKey:batch,operationId:id,phase:'finish'}),crypto.randomUUID(),undefined,undefined,headers),f.env);
  const withWork=['before-drain','after-partial-commit','known-pending','live-lease'].includes(mode);
  await seed(f,withWork?200:0);
  if(mode==='after-partial-commit'){
   for(let i=0;i<3;i++){const r=await post(crypto.randomUUID());assert.equal(r.status,409);const p=await r.json();assert.equal(p.code,'ingestion_pending');assert.ok(p.recovery.processed>0&&p.recovery.remaining>0);}
  }
  const before=f.papers(),pending=f.pending(),controller=new AbortController();let hit=false;
  if(mode==='live-lease'){
   // Suspend a real terminal actor at its first write boundary, take readback,
   // then release it without making the transport history look terminal.
   const orig=f.db.batch;let entered!:()=>void,release!:()=>void;
   const paused=new Promise<void>(r=>entered=r), resume=new Promise<void>(r=>release=r);
   f.db.batch=async(ss:any[])=>{if(!hit&&ss.some(s=>s.q.startsWith('INSERT INTO research_ingestion_guards'))){hit=true;entered();await resume;}return orig(ss);};
   const running=post(op,controller.signal);
   await Promise.race([paused,running.then(()=>assert.fail('did not reach real persist boundary'))]);
   try{const count=f.writes(),r=await read(),v=await r.json();assert.equal(r.status,200);assert.equal(v.conclusion,'in_flight');assert.equal(v.operationKnown,false);assert.equal(v.work.active,true);assert.equal(f.writes(),count);}
   finally{controller.abort();release();await running;}
   return;
  }
  const guard=(q:string)=>q.startsWith('INSERT INTO research_ingestion_guards');
  if(mode==='before-drain')f.hooks.before=qs=>{if(!hit&&qs.some(guard)){hit=true;controller.abort();throw new DOMException('injected transport cancellation','AbortError');}};
  if(mode==='after-partial-commit')f.hooks.after=qs=>{if(!hit&&qs.some(guard)){hit=true;controller.abort();throw new DOMException('injected after SQL COMMIT','AbortError');}};
  if(mode==='after-terminal-commit')f.hooks.after=qs=>{if(!hit&&qs.some(q=>q.startsWith("UPDATE research_batches SET status='finished'"))){hit=true;controller.abort();throw new DOMException('injected lost terminal CAS ACK','AbortError');}};
  const response=await post(op,controller.signal);assert.equal(response.status,mode==='after-http-success'?200:mode==='known-pending'?409:503);
  if(!['after-http-success','known-pending'].includes(mode))assert.equal(hit,true);
  const count=f.writes(),r=await read(),v=await r.json();
  assert.equal(r.status,200);assert.equal(v.readbackContract,'finish-readback-v1');assert.equal(v.attributed,true);assert.equal(v.operationId,op);
  if(withWork){assert.equal(v.conclusion,mode==='known-pending'?'pending':'needs_review');assert.equal(v.operationKnown,mode==='known-pending');assert.equal(v.batch.batchStatus,'running');
   if(mode==='before-drain'){assert.equal(f.papers(),before);assert.equal(f.pending(),pending);}
   else {assert.ok(f.papers()>before);assert.ok(f.pending()>0&&f.pending()<pending);}
   assert.equal(v.work.pendingRecords,f.pending());
  }else{
   assert.equal(v.conclusion,'batch_finished');assert.equal(v.batch.batchStatus,'finished');assert.equal(v.operationKnown,mode==='after-http-success');assert.equal(v.work.pendingItems,0);
  }
  const wrong=await(await read(op,{'x-hkis-automation-id':crypto.randomUUID()})).json();assert.equal(wrong.attributed,false);assert.equal(wrong.batch,null);
  assert.equal((await read(op,{},'2026-11-30/20')).status,409);
  assert.equal((await(await read(crypto.randomUUID())).json()).conclusion,'not_confirmed');
  assert.equal(f.writes(),count);assert.equal(egress,0);assert.equal(Number(f.sql.prepare('SELECT count(*) n FROM research_briefs').get()?.n),0);
 }finally{globalThis.fetch=oldFetch;if(previous===undefined)delete process.env.HKIS_BUILD_SHA;else process.env.HKIS_BUILD_SHA=previous;f.sql.close()}
});
test('real client and runner reconcile lost finish HTTP response by one GET, with no replay or maintenance',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now});const f=fixture(),oldFetch=globalThis.fetch,previous=process.env.HKIS_BUILD_SHA;const calls:string[]=[];
 try{
  process.env.HKIS_BUILD_SHA=sourceRevision;await seed(f,0);
  const frozen=await freezeRuntime(await runtimeDescription(sourceRevision),bootstrap,at,8);
  globalThis.fetch=async (input,opts)=>{
   const req=new Request(input,opts);const path=new URL(req.url).pathname;calls.push(req.method+' '+path);
   if(path===RUNTIME_ROOT+'/start')return synth(req,{status:'running',batchKey:key,collectionContract:'bounded-v1',collectionControl:{stop:true,reason:'sources_exhausted'}});
   if(path===RUNTIME_ROOT+'/recover')return synth(req,{status:'ok',recovery:{known:true,processedItems:0,remainingItems:0}});
   if(path===RUNTIME_ROOT+'/plan')return synth(req,{status:'ok',dailyWorkRecorded:true,maintenance:{sourceDay:'2026-11-30',reportDate:'2026-12-01'}});
   const response=await researchRuntimeApi(req,f.env);
   if(path===RUNTIME_ROOT+'/finish'){assert.equal(response.status,200);throw new DOMException('injected lost client response after commit','AbortError');}
   return response;
  };
  function synth(req:Request,body:any){return Response.json(body,{headers:{'x-hkis-runtime-contract':'hkis-runtime-v1','x-hkis-execution-contract':'hkis-execution-v1','x-hkis-operation-id':req.headers.get('x-hkis-operation-id')!,'x-hkis-automation-id':req.headers.get('x-hkis-automation-id')!,'x-hkis-source-revision':sourceRevision,'x-hkis-config-hash':frozen.configHash}});}
  const r=await runResearchSlot(createResearchClient(origin,'isolated-fixture-only',{runtime:frozen}),8,Date.now,now,DEFAULT_RUNTIME_MANIFEST);
  assert.equal(r.reason,'finish_batch_reconciled');assert.equal(r.coverageStatus,'unknown');assert.equal(r.finishReadback.operationKnown,true);
  assert.deepEqual(calls,['POST '+RUNTIME_ROOT+'/recover','POST '+RUNTIME_ROOT+'/plan','POST '+RUNTIME_ROOT+'/start','POST '+RUNTIME_ROOT+'/finish','GET '+RUNTIME_READBACK_PATH]);
 }finally{globalThis.fetch=oldFetch;if(previous===undefined)delete process.env.HKIS_BUILD_SHA;else process.env.HKIS_BUILD_SHA=previous;f.sql.close()}
});
