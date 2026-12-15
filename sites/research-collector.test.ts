import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {collectBatchSlice,validateCollectorOptions} from './research-collector.ts';
import {finishBatch} from './research-batches.ts';
import {collectionCycle} from './research-crossref.ts';
function database(){const sql=new DatabaseSync(':memory:');for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+f,'utf8'));return {sql,db:{prepare(q:string){const s=sql.prepare(q);return {args:[] as any[],bind(...args:any[]){this.args=args;return this},async first(){return s.get(...this.args)||null},async all(){return {results:s.all(...this.args)}},runSync(){return {meta:{changes:Number(s.run(...this.args).changes)}}},async run(){return this.runSync()}}},async batch(statements:any[]){sql.exec('BEGIN');try{const result=[];for(const s of statements)result.push(s.runSync());sql.exec('COMMIT');return result}catch(e){sql.exec('ROLLBACK');throw e}}}};}

function setup(){const f=database(),at=new Date(),key=collectionCycle(at.toISOString(),null),ids=['ieee-ted','ieee-edl','ieee-jeds','ieee-sensors'];f.sql.prepare("INSERT INTO research_batches(key,date,slot,status,sources_json,started_at) VALUES(?,?,?,'running',?,?)").run(key,key.slice(0,10),Number(key.slice(-2)),JSON.stringify(ids),at.toISOString());return {...f,key,ids};}
function settle(f:any,id:string,status='ok'){f.sql.prepare("INSERT INTO research_runs(id,source_id,batch_key,started_at,finished_at,status,details_json) VALUES(?,?,?,?,?,?,?)").run(crypto.randomUUID(),id,f.key,new Date().toISOString(),new Date().toISOString(),status,JSON.stringify({headOutcome:'completed',crossrefPages:[{head:true,status:'complete'}]}));}
test('known provider HTTP failure records truthful phase, status and source stage without response text',async()=>{
 const {initResearch,syncSource}=await import('./research.ts'),{RESEARCH_SOURCES}=await import('./research-config.ts'),{OperationTrace}=await import('./research-operations.ts'),{logReference}=await import('./runtime-logs.ts'),f=setup(),original=globalThis.fetch;let calls=0;
 try{await initResearch(f.db);globalThis.fetch=async()=>{calls++;return new Response('SYNTHETIC_PRIVATE_PROVIDER_BODY',{status:503})};
  const source={...RESEARCH_SOURCES.find(s=>s.id===f.ids[0])!,rss:null},trace=new OperationTrace(f.db,f.key,source.id,Date.now()+20000);trace.requestId=crypto.randomUUID();trace.automationId=crypto.randomUUID();const result=await syncSource(f.db,source,1,f.key,'internal',new Date().toISOString(),{},20000,undefined,trace,true);
  assert.equal(calls,1);assert.equal(result.status,'error');assert.equal(result.stages.crossref,'failed');
  const ops=f.sql.prepare("SELECT phase,state,known,reason FROM research_operations WHERE run_id=? AND phase='crossref_connect'").all(result.runId);assert.equal(ops.length,1);assert.deepEqual({...ops[0]},{phase:'crossref_connect',state:'failed',known:1,reason:'provider_http_5xx'});
  const startLog=f.sql.prepare("SELECT request_id,correlation_id FROM runtime_logs WHERE event='collection_started' ORDER BY id DESC LIMIT 1").get()!;assert.equal(startLog.request_id,await logReference(trace.requestId));assert.equal(startLog.correlation_id,await logReference(trace.automationId));
  const log=f.sql.prepare("SELECT error_code,http_status,metadata_json,request_id,correlation_id FROM runtime_logs WHERE event='collection_finished' ORDER BY id DESC LIMIT 1").get()!;assert.equal(log.error_code,'provider_http_5xx');assert.equal(log.http_status,503);assert.equal(log.request_id,await logReference(trace.requestId));assert.equal(log.correlation_id,await logReference(trace.automationId));assert.equal(JSON.parse(String(log.metadata_json)).failurePhase,'crossref_connect');assert.ok(!JSON.stringify({ops,log,result}).includes('SYNTHETIC_PRIVATE_PROVIDER_BODY'));
 }finally{globalThis.fetch=original;f.sql.close()}
});
test('failed collection summary insert leaves business outcome unknown and blocks replay',async()=>{
 const {initResearch,syncSource}=await import('./research.ts'),{RESEARCH_SOURCES}=await import('./research-config.ts'),f=setup(),old=globalThis.fetch;let providerCalls=0,replays=0;try{
  await initResearch(f.db);f.sql.exec("CREATE TRIGGER summary_fail BEFORE INSERT ON runtime_logs WHEN NEW.event='collection_finished' BEGIN SELECT RAISE(ABORT,'synthetic diagnostic failure'); END");globalThis.fetch=async()=>{providerCalls++;return new Response('',{status:503})};const source={...RESEARCH_SOURCES.find(s=>s.id===f.ids[0])!,rss:null};
  const result=await syncSource(f.db,source,1,f.key,'internal',new Date().toISOString(),{},20000,undefined,undefined,true);assert.equal(providerCalls,1);assert.equal(result.status,'unknown');assert.equal(result.collectionControl.nextAction,'readback_reconcile');const row=f.sql.prepare('SELECT status,finished_at FROM research_runs WHERE id=?').get(result.runId)!;assert.equal(row.status,'unknown');assert.equal(row.finished_at,null);assert.equal(f.sql.prepare("SELECT count(*) n FROM runtime_logs WHERE event='collection_finished'").get()!.n,0);
  const again=await collectBatchSlice(f.db,f.key,async()=>{replays++;throw Error('must not dispatch')},{maxMs:75000,maxCalls:60,concurrency:3});assert.equal(again.calls,0);assert.equal(replays,0);assert.equal(providerCalls,1);
 }finally{globalThis.fetch=old;f.sql.close()}
});
test('confirmed 429 and unknown network failures retain distinct source operation states without extra attempts',async()=>{
 const {initResearch,syncSource}=await import('./research.ts'),{RESEARCH_SOURCES}=await import('./research-config.ts');
 for(const mode of ['rate','network']){const f=setup(),original=globalThis.fetch;let calls=0;try{
  await initResearch(f.db);globalThis.fetch=async()=>{calls++;if(mode==='rate')return new Response('SYNTHETIC_PRIVATE_BODY',{status:429,headers:{'retry-after':'60'}});throw new Error('SYNTHETIC_PRIVATE_NETWORK')};
  const source={...RESEARCH_SOURCES.find(s=>s.id===f.ids[0])!,rss:null},result=await syncSource(f.db,source,1,f.key,'internal',new Date().toISOString(),{},20000,undefined,undefined,true);
  const row=f.sql.prepare("SELECT state,known,reason FROM research_operations WHERE run_id=? AND phase='crossref_connect'").get(result.runId)!;
  assert.equal(calls,1);assert.equal(result.stages.crossref,'failed');assert.deepEqual({...row},mode==='rate'?{state:'failed',known:1,reason:'provider_cooldown'}:{state:'unknown',known:0,reason:'network_failed'});assert.ok(!JSON.stringify(result).includes('SYNTHETIC_PRIVATE'));
 }finally{globalThis.fetch=original;f.sql.close()}}
});
test('bounded waves overlap independent sources, settle all heads, and never finish a live coordinator',async()=>{const f=setup();let active=0,peak=0;try{const r=await collectBatchSlice(f.db,f.key,async id=>{active++;peak=Math.max(peak,active);await assert.rejects(finishBatch(f.db,f.key),{code:'batch_in_flight'});await new Promise(r=>setTimeout(r,5));settle(f,id);active--;return {sourceId:id,status:'ok'}},{maxMs:75000,maxCalls:35,concurrency:3});assert.equal(peak,3);assert.equal(active,0);assert.equal(r.calls,4);assert.equal(r.stopReason,'sources_exhausted');assert.equal(r.diagnostics?.missingSources.length,0);assert.equal(r.status,'partial');assert.equal(f.sql.prepare("SELECT count(*) n FROM research_settings WHERE key LIKE 'batch-collector:%'").get()!.n,0);}finally{f.sql.close()}});
test('ambiguous worker settles peers then stops without retry',async()=>{const f=setup();let done=0;try{const r=await collectBatchSlice(f.db,f.key,async id=>{await new Promise(r=>setTimeout(r,2));done++;return {sourceId:id,status:done===1?'unknown':'ok'}},{maxMs:75000,maxCalls:35,concurrency:3});assert.equal(done,3);assert.equal(r.calls,3);assert.equal(r.status,'unknown');assert.equal(r.stopReason,'collection_unknown');}finally{f.sql.close()}});
test('explicit call cap and active coordinator prevent duplicate dispatch',async()=>{const f=setup();try{let nested:any;const r=await collectBatchSlice(f.db,f.key,async id=>{nested=await collectBatchSlice(f.db,f.key,async()=>{throw Error('must not dispatch')},{maxMs:75000,maxCalls:35,concurrency:3});settle(f,id);return {sourceId:id,status:'ok'}},{maxMs:75000,maxCalls:1,concurrency:3});assert.equal(r.calls,1);assert.equal(r.stopReason,'slice_call_limit');assert.equal(nested.calls,0);assert.equal(nested.reason,'lock_busy');assert.equal(r.diagnostics?.missingSources.length,3);}finally{f.sql.close()}});
test('expired slice dispatches nothing and validates finite bounds',async()=>{const f=setup();try{const r=await collectBatchSlice(f.db,f.key,async()=>{throw Error('must not dispatch')},{maxMs:1,maxCalls:35,concurrency:3});assert.equal(r.calls,0);assert.equal(r.stopReason,'slice_deadline');for(const body of [{maxCalls:61},{concurrency:4},{maxMs:75001},{maxMs:NaN},{token:'secret'}])assert.throws(()=>validateCollectorOptions(body));assert.deepEqual(validateCollectorOptions({batchKey:f.key}),{maxMs:75000,maxCalls:60,concurrency:3});}finally{f.sql.close()}});

test('concurrent collector provider reads queue behind the shared gate without overlapping HTTP',async()=>{const {readURL}=await import('./research.ts'),f=database(),original=globalThis.fetch;let active=0,peak=0,calls=0,debits=0;const starts:number[]=[],ends:number[]=[];try{globalThis.fetch=async()=>{starts.push(Date.now());calls++;active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));active--;ends.push(Date.now());return Response.json({message:{items:[]}})};await Promise.all([0,1,2].map(()=>readURL('https://api.crossref.org/journals/0000-0000/works','json',Date.now()+10000,f.db,async()=>{debits++},undefined,undefined,undefined,true)));assert.equal(calls,3);assert.equal(debits,3);assert.equal(peak,1);for(let i=1;i<starts.length;i++)assert.ok(starts[i]-ends[i-1]>=1100);assert.equal(f.sql.prepare("SELECT count(*) n FROM research_settings WHERE key='crossref_http_lock'").get()!.n,0);}finally{globalThis.fetch=original;f.sql.close()}});

test('source reconciliation barrier survives fresh control read and stops later waves',async()=>{const f=setup();let calls=0;try{const r=await collectBatchSlice(f.db,f.key,async id=>{calls++;return {sourceId:id,status:'deferred',collectionControl:{stop:true,nextAction:'readback_reconcile',reason:'ingestion_origin_review_required'}}},{maxMs:75000,maxCalls:35,concurrency:3});assert.equal(calls,3);assert.equal(r.status,'deferred');assert.equal(r.stopReason,'ingestion_origin_review_required');assert.equal(r.collectionControl.nextAction,'readback_reconcile');assert.equal(f.sql.prepare('SELECT count(*) n FROM research_runs').get()!.n,0);}finally{f.sql.close()}});

test('slow preflight consumes slice time before any worker admission',async()=>{const f=setup();try{const r=await collectBatchSlice(f.db,f.key,async()=>{throw Error('must not dispatch')},{maxMs:75000,maxCalls:35,concurrency:3,startedMs:Date.now()-74000});assert.equal(r.calls,0);assert.equal(r.stopReason,'slice_deadline');assert.equal(f.sql.prepare("SELECT count(*) n FROM research_settings WHERE key LIKE 'batch-collector:%'").get()!.n,0);}finally{f.sql.close()}});

test('absolute whole-run deadline spans slices and nested concurrent admission still uses the existing atomic lease',async(t)=>{
 const start=Date.parse('2026-10-24T12:00:00Z');t.mock.timers.enable({apis:['Date'],now:start});const f=setup();let calls=0,nested:any;
 try{const runtimeBudget={deadlineAt:start+9000},options={maxMs:75000,maxCalls:1,concurrency:1,runtimeBudget};const first=await collectBatchSlice(f.db,f.key,async(id,maxMs)=>{calls++;assert.ok(maxMs<=7000);nested=await collectBatchSlice(f.db,f.key,async()=>{throw Error('No concurrent admission')},options);settle(f,id);return {sourceId:id,status:'ok'}},options);assert.equal(first.calls,1);assert.equal(nested.calls,0);assert.equal(nested.reason,'lock_busy');
  t.mock.timers.setTime(start+10000);const second=await collectBatchSlice(f.db,f.key,async()=>{calls++;throw Error('No fresh slice budget')},options);assert.equal(second.calls,0);assert.equal(calls,1);assert.equal(f.sql.prepare("SELECT count(*) n FROM research_settings WHERE key LIKE 'batch-collector:%'").get()!.n,0);
 }finally{f.sql.close()}
});

test('failed provider attempt consumes the permanent atomic page budget across later slices without refund or reset',async()=>{
 const {initResearch,syncSource}=await import('./research.ts'),{RESEARCH_SOURCES}=await import('./research-config.ts'),f=setup(),old=globalThis.fetch;let calls=0;
 try{await initResearch(f.db);f.sql.prepare('INSERT INTO research_settings(key,value) VALUES(?,?)').run('collection-budget:'+f.key,'49');globalThis.fetch=async()=>{calls++;throw Error('Synthetic unknown transport')};
  const callback=(id:string,maxMs:number)=>syncSource(f.db,{...RESEARCH_SOURCES.find(s=>s.id===id)!,rss:undefined},1,f.key,'internal',new Date().toISOString(),{},maxMs,undefined,undefined,true);
  await collectBatchSlice(f.db,f.key,callback,{maxMs:75000,maxCalls:35,concurrency:3});assert.equal(calls,1);assert.equal(f.sql.prepare('SELECT value FROM research_settings WHERE key=?').get('collection-budget:'+f.key)!.value,'50');
  const next=await collectBatchSlice(f.db,f.key,callback,{maxMs:75000,maxCalls:35,concurrency:3});assert.equal(next.calls,0);assert.equal(calls,1);assert.equal(f.sql.prepare('SELECT value FROM research_settings WHERE key=?').get('collection-budget:'+f.key)!.value,'50');
 }finally{globalThis.fetch=old;f.sql.close()}
});
test('slow connect diagnostic never dispatches after deadline or cancellation',async(t)=>{const {readURL}=await import('./research.ts'),original=globalThis.fetch;t.mock.timers.enable({apis:['Date'],now:Date.now()});let calls=0;try{globalThis.fetch=async()=>{calls++;return Response.json({})};const expired:any={async begin(){t.mock.timers.tick(2000)}};await assert.rejects(readURL('https://api.crossref.org/journals/0000-0000/works','json',Date.now()+1000,undefined,undefined,undefined,undefined,expired));const controller=new AbortController(),aborted:any={async begin(){controller.abort()}};await assert.rejects(readURL('https://api.crossref.org/journals/0000-0000/works','json',Date.now()+1000,undefined,undefined,undefined,controller.signal,aborted),{code:'collection_canceled'});assert.equal(calls,0);}finally{globalThis.fetch=original}});

test('three admitted sources at page budget49 consume exactly one provider attempt',async()=>{const {initResearch,syncSource}=await import('./research.ts'),{RESEARCH_SOURCES}=await import('./research-config.ts'),f=setup(),original=globalThis.fetch;let fetches=0;try{await initResearch(f.db);f.sql.prepare('INSERT INTO research_settings(key,value) VALUES(?,?)').run('collection-budget:'+f.key,'49');globalThis.fetch=async()=>{fetches++;return Response.json({message:{items:[]}})};const results=await Promise.all(f.ids.slice(0,3).map(id=>syncSource(f.db,{...RESEARCH_SOURCES.find(s=>s.id===id)!,rss:undefined},1,f.key,'internal',new Date().toISOString(),{},20000,undefined,undefined,true)));assert.equal(fetches,1);assert.equal(f.sql.prepare('SELECT value FROM research_settings WHERE key=?').get('collection-budget:'+f.key)!.value,'50');assert.equal(results.reduce((n,r)=>n+(r.crossrefPages?.length||0),0),1);}finally{globalThis.fetch=original;f.sql.close()}});

test('a Crossref 429 freezes concurrent queued requests and preserves the advertised cooldown',async()=>{
 const {readURL}=await import('./research.ts'),f=database(),original=globalThis.fetch;let calls=0,debits=0;
 try{globalThis.fetch=async()=>{calls++;return new Response('',{status:429,headers:{'retry-after':'120'}})};
  const started=Date.now(),results=await Promise.allSettled(Array.from({length:3},()=>readURL('https://api.crossref.org/journals/0000-0000/works','json',started+10000,f.db,async()=>{debits++},undefined,undefined,undefined,true)));
  assert.ok(results.every(r=>r.status==='rejected'));assert.equal(calls,1);assert.equal(debits,1);
  const cooldown=f.sql.prepare("SELECT value FROM research_settings WHERE key='crossref_http_cooldown'").get()!;assert.ok(Date.parse(String(cooldown.value))>=started+120000);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM research_settings WHERE key='crossref_http_lock'").get()!.n,0);
 }finally{globalThis.fetch=original;f.sql.close()}
});

test('trusted fairness survives collector slice restarts and preserves head progress',async()=>{
 const f=setup(),started=Date.now(),clock=started+60000,seen:string[]=[];
 const budget={deadlineAt:started+538000,collectionDeadlineAt:started+420000,collectionFirst:true as const};
 try{for(let i=0;i<5;i++){
  const r=await collectBatchSlice(f.db,f.key,async id=>{
   const k='crossref:'+id,row=f.sql.prepare('SELECT value FROM research_settings WHERE key=?').get(k),state=row?JSON.parse(String(row.value)):{cycle:{key:f.key,pages:0},history:[{}],latest:[],lastContinuationAttemptAt:null};
   const head=state.cycle.pages===0;state.cycle.pages++;if(!head)state.lastContinuationAttemptAt=new Date(clock+i*1000).toISOString();
   f.sql.prepare('INSERT OR REPLACE INTO research_settings(key,value) VALUES(?,?)').run(k,JSON.stringify(state));
   f.sql.prepare('INSERT OR REPLACE INTO research_settings(key,value) VALUES(?,?)').run('collection-budget:'+f.key,String(i+1));
   f.sql.prepare("INSERT INTO research_runs(id,source_id,batch_key,started_at,finished_at,status,details_json) VALUES(?,?,?,?,?,'backfill_pending',?)").run(crypto.randomUUID(),id,f.key,new Date(clock).toISOString(),new Date(clock).toISOString(),JSON.stringify({crossrefPages:[{head,status:'pending'}]}));
   seen.push(head?'head':'continuation');return {sourceId:id,status:'backfill_pending'};
  },{maxMs:35000,maxCalls:1,concurrency:1,now:()=>clock+i*1000,runtimeBudget:budget});
  assert.equal(r.calls,1);assert.equal(r.status,'partial');
 }
 assert.deepEqual(seen,['head','head','head','continuation','head']);
 assert.equal(f.sql.prepare("SELECT value FROM research_settings WHERE key=?").get('collection-budget:'+f.key)!.value,'5');
 }finally{f.sql.close()}
});

test('after a settled Crossref read timeout, deadline deferral and 429, only an untouched source resumes',async()=>{
 const {initResearch,syncSource}=await import('./research.ts'),{RESEARCH_SOURCES}=await import('./research-config.ts');
 const f=setup(),fetchBefore=globalThis.fetch;const touched:string[]=[];
 const ids=['ieee-ted','ieee-edl','iop-sst','ieee-sensors'];
 const sync=(id:string,resume=false)=>syncSource(f.db,{...RESEARCH_SOURCES.find(s=>s.id===id)!,rss:null},1,f.key,'internal',new Date().toISOString(),{},15000,undefined,undefined,true,resume);
 const setting=f.sql.prepare('INSERT INTO research_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
 const checked=(r:any)=>JSON.parse(String(f.sql.prepare('SELECT details_json FROM research_runs WHERE id=?').get(r.runId)?.details_json));
 const afterWait=()=>collectBatchSlice(f.db,f.key,async id=>{touched.push(id);return sync(id,true)},{maxMs:30000,maxCalls:3,concurrency:1,resumeAfterCooldown:true});
 try{
  await initResearch(f.db);f.sql.prepare('UPDATE research_batches SET sources_json=? WHERE key=?').run(JSON.stringify(ids),f.key);
  let get=0;
  globalThis.fetch=async input=>{
   assert.equal(new URL(String(input)).hostname,'api.crossref.org');get++;
   if(get===1)return new Response(new ReadableStream({start(c){c.error(new DOMException('fixture timeout','TimeoutError'))}}));
   if(get===2)return new Response('',{status:429,headers:{'retry-after':'60'}});
   return Response.json({message:{items:[]}});
  };
  const timeout=await sync(ids[0]!);assert.equal(checked(timeout).cooldownSettlement,'registry_read_timeout');
  setting.run('crossref_http_next',new Date(Date.now()+31000).toISOString());
  const deferred=await sync(ids[1]!);assert.equal(checked(deferred).cooldownSettlement,'before_dispatch',JSON.stringify({stages:deferred.stages,pages:deferred.crossrefPages,reason:deferred.deferredReason,closed:deferred.closedAt,error:deferred.error}));assert.equal(get,1);
  f.sql.prepare("DELETE FROM research_settings WHERE key='crossref_http_next'").run();
  const limited=await sync(ids[2]!);assert.equal(limited.error,'Crossref HTTP 429');assert.equal(get,2);
  assert.equal((await afterWait()).calls,0,'do not dispatch before cooldown');
  const expired=new Date(Date.now()-1000).toISOString();
  setting.run('crossref_http_cooldown',expired);
  setting.run('collection-stop:'+f.key,JSON.stringify({reason:'crossref_rate_limit',retryAt:expired}));
  f.sql.prepare("DELETE FROM research_settings WHERE key='crossref_http_next'").run();
  const noProof=checked(deferred);
  f.sql.prepare("UPDATE research_runs SET details_json=json_remove(details_json,'$.cooldownSettlement') WHERE id=?").run(deferred.runId);
  assert.equal((await afterWait()).reason,'collection_unknown');
  f.sql.prepare('UPDATE research_runs SET details_json=? WHERE id=?').run(JSON.stringify(noProof),deferred.runId);
  // Even a terminal row with our marker cannot silence contradictory journal evidence.
  const now=new Date().toISOString();
  f.sql.prepare("INSERT INTO research_operations(id,request_id,run_id,batch_key,phase,state,severity,known,reason,started_at,ended_at,observed_at) VALUES('unknown-write','fixture',?,?,'crossref_commit','unknown','error',0,'database_unknown',?,?,?)").run(timeout.runId,f.key,now,now,now);
  assert.equal((await afterWait()).reason,'collection_unknown');
  assert.deepEqual(touched,[]);assert.equal(get,2);
  f.sql.prepare("DELETE FROM research_operations WHERE id='unknown-write'").run();
  const r=await afterWait();assert.equal(r.calls,1);
  assert.deepEqual(touched,[ids[3]]);assert.equal(get,3);
  assert.equal(r.diagnostics.pageAttempts,3,'retain debits for the timed-out read and 429');
  const finished=await finishBatch(f.db,f.key,new Date(),{deferBrief:true});
  assert.equal(finished.batchStatus,'finished');assert.equal(finished.status,'partial');assert.equal(finished.attemptedSources,4);assert.equal(finished.completeSources,0);
 }finally{globalThis.fetch=fetchBefore;f.sql.close()}
});

test('a source deferred at the Crossref lock before dispatch has a terminal no-dispatch receipt',async()=>{
 const {initResearch,syncSource}=await import('./research.ts'),{RESEARCH_SOURCES}=await import('./research-config.ts'),f=setup(),original=globalThis.fetch;let sent=0;
 try{
  await initResearch(f.db);
  f.sql.prepare("INSERT INTO research_settings(key,value) VALUES('crossref_http_lock',?)").run(new Date(Date.now()+60000).toISOString()+'|fixture-other');
  globalThis.fetch=async()=>{sent++;throw Error('must not dispatch')};
  const r=await syncSource(f.db,{...RESEARCH_SOURCES.find(x=>x.id===f.ids[0])!,rss:null},1,f.key,'internal',new Date().toISOString(),{},15000);
  assert.deepEqual([r.status,r.deferredReason,r.cooldownSettlement,r.crossrefPages.length,sent],['deferred','lock_busy','before_dispatch',0,0]);
  assert.equal(f.sql.prepare("SELECT value FROM research_settings WHERE key='crossref_http_lock'").get()?.value.endsWith('|fixture-other'),true);
 }finally{globalThis.fetch=original;f.sql.close();}
});

test('mixed cooldown resumes only untouched sources after a reserved page misses its HTTP dispatch deadline',async t=>{
 const {initResearch,syncSource}=await import('./research.ts'),{RESEARCH_SOURCES}=await import('./research-config.ts'),{OperationTrace}=await import('./research-operations.ts'),{collectionControl}=await import('./research-collection-control.ts');
 const f=setup(),original=globalThis.fetch,setting=f.sql.prepare('INSERT INTO research_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
 const ids=['ieee-ted','iop-sst','ieee-sensors'];let sent=0;
 try{
  await initResearch(f.db);f.sql.prepare('UPDATE research_batches SET sources_json=? WHERE key=?').run(JSON.stringify(ids),f.key);
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  class LateConnect extends OperationTrace{
   override async begin(...args:Parameters<InstanceType<typeof OperationTrace>['begin']>){await super.begin(...args);if(args[0]==='crossref_connect')t.mock.timers.tick(14000);}
  }
  const run=(id:string,trace?:InstanceType<typeof OperationTrace>)=>syncSource(f.db,{...RESEARCH_SOURCES.find(s=>s.id===id)!,rss:null},1,f.key,'internal',new Date().toISOString(),{},15000,undefined,trace,true);
  globalThis.fetch=async()=>{sent++;return new Response('',{status:429,headers:{'retry-after':'60'}})};
  const d=await run(ids[0]!,new LateConnect(f.db,f.key,ids[0]!,Date.now()+15000));assert.deepEqual([d.status,d.deferredReason,d.crossrefPages.map((x:any)=>x.status),d.stages.crossref,sent],['deferred','deadline',['attempted'],'not_attempted',0]);
  f.sql.prepare("DELETE FROM research_settings WHERE key='crossref_http_next'").run();
  const limited=await run(ids[1]!);assert.equal(limited.error,'Crossref HTTP 429');assert.equal(sent,1);
  const expired=new Date(Date.now()-1000).toISOString();setting.run('crossref_http_cooldown',expired);setting.run('collection-stop:'+f.key,JSON.stringify({reason:'crossref_rate_limit',retryAt:expired}));
  assert.equal(d.cooldownSettlement,'reserved_no_dispatch');assert.equal(d.channels.crossref,'not_attempted');
  const now=new Date().toISOString(),control=()=>collectionControl(f.db,f.key,new Date(),true);
  f.sql.prepare("INSERT INTO research_operations(id,request_id,run_id,batch_key,phase,state,severity,known,reason,started_at,ended_at,observed_at) VALUES('unknown-dispatch-write','fixture',?,?,'crossref_commit','unknown','error',0,'database_unknown',?,?,?)").run(d.runId,f.key,now,now,now);
  assert.equal((await control()).reason,'collection_unknown');assert.equal(sent,1);
  f.sql.prepare("DELETE FROM research_operations WHERE id='unknown-dispatch-write'").run();
  assert.deepEqual((await control()).dispatchableSources,[ids[2]]);
  let resumed:string[]=[];globalThis.fetch=async()=>{sent++;return Response.json({message:{items:[]}})};
  const result=await collectBatchSlice(f.db,f.key,async id=>{resumed.push(id);return syncSource(f.db,{...RESEARCH_SOURCES.find(s=>s.id===id)!,rss:null},1,f.key,'internal',new Date().toISOString(),{},15000,undefined,undefined,true,true)},{maxMs:30000,maxCalls:3,concurrency:1,resumeAfterCooldown:true});
  assert.deepEqual([resumed,result.calls,sent],[[ids[2]],1,2]);
  assert.equal(result.diagnostics.pageAttempts,3,'keep the reservation debit even without issued HTTP');
  assert.equal((await finishBatch(f.db,f.key,new Date(),{deferBrief:true})).batchStatus,'finished');
 }finally{globalThis.fetch=original;f.sql.close()}
});
