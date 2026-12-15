// Isolated production collector and D1. Fixture clock and upstream; no live network.
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {build} from 'esbuild';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {initResearch} from './research.ts';
import {RESEARCH_SOURCES} from './research-config.ts';
const ids=['ieee-ted','iop-sst','ieee-sensors'];
const now=new Date();now.setUTCDate(now.getUTCDate()+1);now.setUTCHours(12,0,0,0);
const clock=+now,day=now.toISOString().slice(0,10),key=day+'/20';
const tmp=await mkdtemp(join(tmpdir(),'hkis-no-dispatch-')),bundle=join(tmp,'worker.mjs');
const local=name=>JSON.stringify(resolve('sites/'+name+'.ts'));
await build({stdin:{contents:`
import {syncSource} from ${local('research')};
import {RESEARCH_SOURCES} from ${local('research-config')};
import {collectBatchSlice} from ${local('research-collector')};
import {finishBatch} from ${local('research-batches')};
import {OperationTrace} from ${local('research-operations')};
const Date0=Date;let time=${clock};
globalThis.Date=class extends Date0{constructor(...a){super(...(a.length?a:[time]))} static now(){return time}};
class LateTrace extends OperationTrace{async begin(...args){await super.begin(...args);if(args[0]==='crossref_connect')time+=14000}}
const run=(db,id,trace,resume=false)=>syncSource(db,{...RESEARCH_SOURCES.find(s=>s.id===id),rss:null},1,${JSON.stringify(key)},'internal',new Date().toISOString(),{},15000,undefined,trace,true,resume);
export default {async fetch(req,env){
 const db=env.DB,action=new URL(req.url).pathname;
 if(action==='/late')return Response.json(await run(db,'ieee-ted',new LateTrace(db,${JSON.stringify(key)},'ieee-ted',time+15000)));
 if(action==='/429')return Response.json(await run(db,'iop-sst'));
 if(action==='/advance') {time+=62000;return Response.json({time});}
 if(action==='/resume')return Response.json(await collectBatchSlice(db,${JSON.stringify(key)},id=>run(db,id,undefined,true),{maxMs:30000,maxCalls:3,concurrency:1,resumeAfterCooldown:true}));
 if(action==='/finish')return Response.json(await finishBatch(db,${JSON.stringify(key)},new Date(),{deferBrief:true}));
 return new Response('',{status:404});
}};
`,resolveDir:process.cwd(),sourcefile:'reserved-no-dispatch-fixture.mjs'},outfile:bundle,bundle:true,format:'esm',platform:'neutral',conditions:['workerd','browser','module'],mainFields:['module','main'],target:'es2022',external:['node:*','cloudflare:*']});
let calls=0;
const mf=new Miniflare(convertV4MiniflareOptions({rootPath:tmp,modules:true,scriptPath:bundle,compatibilityDate:'2026-09-01',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],outboundService:async request=>{
 const u=new URL(request.url);assert.equal(u.hostname,'api.crossref.org');
 const expected=RESEARCH_SOURCES.find(s=>s.id===ids[calls+1]);assert.ok(expected&&u.pathname.includes(expected.issn),u.pathname);
 return ++calls===1?new Response('',{status:429,headers:{'retry-after':'60'}}):Response.json({message:{items:[]}});
}}));
try{
 const db=await mf.getD1Database('DB');
 for(const f of(await readdir('drizzle')).filter(f=>f.endsWith('.sql')).sort())for(const sql of(await readFile('drizzle/'+f,'utf8')).split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.prepare(sql).run();
 await initResearch(db);await db.prepare("INSERT INTO research_batches(key,date,slot,status,sources_json,started_at) VALUES(?,?,20,'running',?,?)").bind(key,day,JSON.stringify(ids),now.toISOString()).run();
 const call=async path=>{const a=await mf.dispatchFetch('https://fixture.invalid'+path);assert.equal(a.status,200,(await a.clone().text()).slice(0,600));return a.json();};
 const d=await call('/late');assert.deepEqual([d.status,d.cooldownSettlement,d.channels.crossref,d.crossrefPages[0]?.noDispatch,calls],['deferred','reserved_no_dispatch','not_attempted',true,0]);
 const j=await db.prepare("SELECT state,known,reason FROM research_operations WHERE run_id=? AND phase='crossref_connect'").bind(d.runId).first();assert.deepEqual(j,{state:'deferred',known:1,reason:'request_deadline'});
 await db.prepare("DELETE FROM research_settings WHERE key='crossref_http_next'").run();
 const limited=await call('/429');assert.equal(limited.error,'Crossref HTTP 429');assert.equal(calls,1);
 const wait=await call('/resume');assert.equal(wait.calls,0);assert.equal(wait.collectionControl.nextAction,'wait_cooldown');assert.equal(calls,1);await call('/advance');
 await db.prepare("INSERT INTO research_operations(id,request_id,run_id,batch_key,phase,state,severity,known,reason,started_at,ended_at,observed_at) VALUES('unknown-write','fixture',?,?,'crossref_commit','unknown','error',0,'database_unknown',?,?,?)").bind(d.runId,key,now.toISOString(),now.toISOString(),now.toISOString()).run();
 const blocked=await call('/resume');assert.deepEqual([blocked.status,blocked.reason,blocked.calls,calls],['unknown','collection_unknown',0,1]);await db.prepare("DELETE FROM research_operations WHERE id='unknown-write'").run();
 await db.prepare("INSERT INTO research_settings(key,value) VALUES(?,?)").bind('lock:'+ids[2],new Date(clock+240000).toISOString()+'|active-fixture').run();
 const busy=await call('/resume');assert.deepEqual([busy.reason,busy.calls,calls],['lock_busy',0,1]);await db.prepare('DELETE FROM research_settings WHERE key=?').bind('lock:'+ids[2]).run();
 const resume=await call('/resume');assert.deepEqual([resume.calls,resume.results.map(x=>x.sourceId),resume.diagnostics.pageAttempts,calls],[1,[ids[2]],3,2]);
 const finish=await call('/finish');assert.deepEqual([finish.status,finish.batchStatus,finish.attemptedSources],['partial','finished',3]);
 console.log(JSON.stringify({engine:'native workerd/D1',candidate:'reserved_no_dispatch',supplierCalls:calls,pageDebits:3,untouchedOnly:true,cooldownRespected:true,unknownWriteBlocked:true,activeSourceBlocked:true,batchStatus:finish.batchStatus,coverage:finish.status}));
}finally{await mf.dispose();await rm(tmp,{recursive:true,force:true})}
