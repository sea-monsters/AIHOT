import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {build} from 'esbuild';
import {readFile,readdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createResearchClient} from './run-research-slot.mjs';
import {runtimeDescription,freezeRuntime,frozenRuntimeHeaders,RUNTIME_ROOT,RUNTIME_READBACK_PATH} from './research-runtime-contract.ts';

const source='a'.repeat(40),bootstrap='b'.repeat(40),automation=crypto.randomUUID(),operation=crypto.randomUUID(),origin='https://fixture.chatgpt.site';
const at=new Date(Date.now()+86400000);at.setUTCHours(12,1,0,0);
const start=at.toISOString(),key=start.slice(0,10)+'/20',frozen=await freezeRuntime(await runtimeDescription(source),bootstrap,start,20);
const tmp=await mkdtemp(join(process.cwd(),'.hkis-finish-d1-'));let mf,relay,egress=0;
try{
 const file=join(tmp,'worker.mjs');
 const entry=`import {researchRuntimeApi} from './sites/research-runtime.ts';
 const RealDate=Date, now=${at.getTime()}; globalThis.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
 let inject=true;function wrap(db){return {prepare(q){const raw=db.prepare(q);if(!q.startsWith("UPDATE research_batches SET status='finished'"))return raw;return {bind(...args){const s=raw.bind(...args);return {async run(){const out=await s.run();if(inject&&out.meta.changes===1){inject=false; throw new DOMException('injected lost CAS acknowledgement','AbortError');}return out;}};}};},batch(stmts){return db.batch(stmts);}};}
 export default {fetch(request,env){return researchRuntimeApi(request,{...env,DB:wrap(env.DB)});}};`;
 await build({stdin:{contents:entry,resolveDir:process.cwd(),sourcefile:'finish-readback-fixture.ts',loader:'ts'},outfile:file,bundle:true,platform:'neutral',format:'esm',mainFields:['module','main'],conditions:['workerd','browser','module'],external:['node:*'],define:{'process.env.HKIS_BUILD_SHA':JSON.stringify(source)}});
 mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:file,compatibilityDate:'2026-09-01',compatibilityFlags:['nodejs_compat','enable_request_signal'],d1Databases:['DB'],bindings:{HKIS_OWNER_EMAIL:'fixture@example.invalid'},outboundService:()=>{egress++;throw Error('no fixture egress');}}));
 const db=await mf.getD1Database('DB');
 for(const f of(await readdir('drizzle')).filter(x=>x.endsWith('.sql')).sort())for(const q of(await readFile('drizzle/'+f,'utf8')).split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.prepare(q).run();
 await db.prepare("INSERT INTO research_batches(key,date,slot,status,mode,sources_json,started_at) VALUES(?,?,20,'running','scheduled','[]',?)").bind(key,key.slice(0,10),start).run();
 const headers={...frozenRuntimeHeaders(frozen),'x-hkis-automation-id':automation,'content-type':'application/json'};
 const post=await mf.dispatchFetch(origin+RUNTIME_ROOT+'/finish',{method:'POST',headers:{...headers,'x-hkis-operation-id':operation},body:JSON.stringify({batchKey:key,maxMs:6000,deadlineAt:new Date(at.getTime()+20000).toISOString()})});
 assert.equal(post.status,503);
 const snapshot=async()=>Promise.all(['research_batches','research_operations','research_runs','research_briefs','research_ingestion_work','runtime_logs','ai_receipts'].map(async t=>(await db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()).results));
 const before=await snapshot();
 const read=await mf.dispatchFetch(origin+RUNTIME_READBACK_PATH+'?'+new URLSearchParams({batchKey:key,operationId:operation,phase:'finish'}),{headers:{...headers,'x-hkis-operation-id':crypto.randomUUID()}});
 assert.equal(read.status,200);const value=await read.json();
 assert.equal(value.readbackContract,'finish-readback-v1');assert.equal(value.operationId,operation);assert.equal(value.attributed,true);assert.equal(value.operationKnown,false);assert.equal(value.conclusion,'batch_finished');assert.equal(value.batch.batchStatus,'finished');assert.equal(value.work.pendingItems,0);assert.deepEqual(await snapshot(),before);assert.equal(egress,0);
 // Lose an actual TCP response after the Worker handles the finish. The
 // isolated proxy never forwards to any origin other than its own Miniflare.
 await db.prepare("UPDATE research_batches SET status='running',finished_at=NULL WHERE key=?").bind(key).run(); // reset the isolated fixture, not a runtime action
 const calls=[];
 relay=createServer(async(req,res)=>{
  try{const chunks=[];for await(const data of req)chunks.push(data);
   const method=req.method,copied=new Headers();
   for(const [k,v] of Object.entries(req.headers))if((k.startsWith('x-hkis-')||k==='content-type')&&typeof v==='string')copied.set(k,v);
   calls.push(method+' '+req.url.split('?')[0]);
   const r=await mf.dispatchFetch(origin+req.url,{method,headers:copied,...(method==='POST'?{body:Buffer.concat(chunks)}:{})});
   if(method==='POST'){assert.equal(r.status,200);await r.arrayBuffer();res.destroy();return;}
   res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
  }catch(e){res.destroy(e);}
 });
 relay.listen(0,'127.0.0.1');await once(relay,'listening');
 const client=createResearchClient('http://127.0.0.1:'+relay.address().port,'isolated-fixture-only',{runtime:frozen,automationId:automation,now:()=>at.getTime()});
 const lost=await client('/api/site/research/batch/finish',{batchKey:key,maxMs:6000,deadlineAt:new Date(at.getTime()+20000).toISOString()},5000);
 assert.equal(lost.status,'unknown');assert.ok(lost.sentRequestId);
 assert.equal((await db.prepare('SELECT status FROM research_batches WHERE key=?').bind(key).first()).status,'finished');
 const back=await client(RUNTIME_READBACK_PATH+'?'+new URLSearchParams({batchKey:key,operationId:lost.sentRequestId,phase:'finish'}),undefined,5000);
 assert.equal(back.conclusion,'batch_finished');assert.equal(back.operationKnown,true);
 assert.deepEqual(calls,['POST '+RUNTIME_ROOT+'/finish','GET '+RUNTIME_READBACK_PATH]);assert.equal(egress,0);
 console.log('FINISH READBACK D1: durable terminal CAS survives lost acknowledgement and a real localhost TCP disconnect; exact GET only, zero egress');
}finally{if(relay){relay.closeAllConnections();await new Promise(r=>relay.close(r));}await mf?.dispose();await rm(tmp,{recursive:true,force:true});}
