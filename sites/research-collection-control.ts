import {collectionCycle} from './research-crossref.ts';
import {RESEARCH_PAGE_BUDGET} from './research-config.ts';
import {batchLifecycle,batchBudgetMs} from './research-lifecycle.ts';
import type {RuntimeBudget} from './research-runtime-budget.ts';
import {continuationTurn} from './research-page-fairness.ts';
const parse=(s:any,f:any)=>{try{return JSON.parse(s)}catch{return f}};
export const headAge=(s:any)=>String(s.crossref&&'lastHeadAttemptAt' in s.crossref?s.crossref.lastHeadAttemptAt||'':s.crossref?.headPlannedThrough||'');
export const headOrder=(a:any,b:any)=>headAge(a).localeCompare(headAge(b))||a.id.localeCompare(b.id);
export function collectionStopped(result:any){return !!result?.code||['unknown','interrupted'].includes(result?.status)||result?.collectionControl?.stop===true||/HTTP 429|shared cooldown/.test(result?.error||'');}
// These are source-terminal failures, not evidence that a failed page is complete.
export function cooldownSettlement(result:any,phase:string|null,reason:string|null){
 if(!result.finishedAt||result.closedAt)return null;
 const pages=result.crossrefPages,stages=result.stages;
 if(!Array.isArray(pages)||!stages)return null;
 if(result.status==='deferred'&&['deadline','lock_busy'].includes(result.deferredReason)&&!result.error&&!pages.length&&stages.crossref==='not_attempted'&&['not_attempted','not_configured'].includes(stages.publisherRss))return 'before_dispatch';
 if(result.status==='deferred'&&result.deferredReason==='deadline'&&!result.error&&pages.length===1&&pages[0]?.status==='attempted'&&pages[0]?.noDispatch===true&&stages.crossref==='not_attempted'&&['not_attempted','not_configured'].includes(stages.publisherRss))return 'reserved_no_dispatch';
 if(result.status==='error'&&result.error==='Crossref request incomplete'&&!result.deferredReason&&phase==='crossref_read'&&reason==='network_timeout'&&pages.length===1&&pages[0]?.status==='failed'&&stages.crossref==='failed'&&['stored','not_attempted','not_configured'].includes(stages.publisherRss))return 'registry_read_timeout';
 return null;
}
export async function collectionControl(db:any,batchKey:string|null,at=new Date(),resumeAfterCooldown=false,runtimeBudget?:RuntimeBudget):Promise<any>{
 const cycle=collectionCycle(at.toISOString(),batchKey);
 const rows=(await db.prepare("SELECT key,value FROM research_settings WHERE key IN ('crossref_http_cooldown',?,?)").bind('collection-stop:'+cycle,'collection-budget:'+cycle).all()).results;
 const values=new Map<string,string>(rows.map((r:any)=>[r.key,r.value]));
 const saved=parse(values.get('collection-stop:'+cycle),null),retryAt=values.get('crossref_http_cooldown')||null;
 if(resumeAfterCooldown&&!saved)return {stop:true,scope:'batch',reason:'collection_unknown',nextAction:'readback_reconcile'};
 const savedUntil=Date.parse(saved?.retryAt||''),sharedUntil=Date.parse(retryAt||'');
 const eligibleStop=!!batchKey&&saved?.reason==='crossref_rate_limit'&&Number.isFinite(savedUntil)&&Number.isFinite(sharedUntil)&&sharedUntil<=savedUntil;
 if(saved&&(!eligibleStop||!resumeAfterCooldown||at.getTime()<savedUntil))return {...saved,stop:true,scope:'slot',nextAction:eligibleStop?'wait_cooldown':'finish_batch'};
 if(retryAt&&Date.parse(retryAt)>at.getTime())return {stop:true,scope:'global',reason:'crossref_cooldown',retryAt,nextAction:'finish_batch'};
 if(Number(values.get('collection-budget:'+cycle)||0)>=RESEARCH_PAGE_BUDGET)return {stop:true,scope:'slot',reason:'page_budget',retryAt:null,nextAction:'finish_batch'};
 if(!batchKey)return {stop:false};
 const batch=await db.prepare('SELECT * FROM research_batches WHERE key=?').bind(batchKey).first();
 if(!batch||batch.status!=='running')return {stop:true,scope:'batch',reason:'batch_closed',retryAt:null,nextAction:'finish_batch'};
 const closing=await db.prepare('SELECT key FROM research_settings WHERE key=?').bind('batch-finalizing:'+batchKey).first();if(closing)return {stop:true,scope:'batch',reason:'batch_finalizing',nextAction:'finish_batch',...batchLifecycle(batch,at)};
 const maxMs=batchBudgetMs(batch);
 if(at.getTime()-Date.parse(batch.started_at)>=maxMs)return {stop:true,scope:'batch',reason:'time_budget',retryAt:null,nextAction:'finish_batch',...batchLifecycle(batch,at)};
 const expected:string[]=parse(batch.sources_json,[]),states=(await db.prepare("SELECT key,value FROM research_settings WHERE key LIKE 'crossref:%'").all()).results;
 const byId=new Map<string,any>(states.map((r:any)=>[r.key.slice(9),parse(r.value,{})]));
 const pages=(id:string)=>{const s=byId.get(id);return s?.cycle?.key===cycle?s.cycle.pages:0};
 const runs=(await db.prepare('SELECT id,source_id,status,finished_at,details_json,close_reason FROM research_runs WHERE batch_key=? ORDER BY started_at,id').bind(batchKey).all()).results;
 if(runs.some((r:any)=>r.close_reason==='client_canceled'||['unknown','interrupted'].includes(r.status)))return {stop:true,scope:'batch',reason:runs.some((r:any)=>r.close_reason==='client_canceled')?'collection_canceled':'collection_unknown',nextAction:'readback_reconcile',...batchLifecycle(batch,at)};
 if(saved&&resumeAfterCooldown){
  const known429=(r:any)=>r.status==='error'&&['Crossref HTTP 429','Crossref HTTP 429 shared cooldown'].includes(parse(r.details_json,{})?.error);
   const blocked={stop:true,scope:'batch',reason:'collection_unknown',nextAction:'readback_reconcile'};
   if(!runs.some(known429))return blocked;
   const settled=new Map<string,string>();
   for(const r of runs){
    if(r.status==='running')continue; // Existing coordinator/source leases still fence concurrent writes.
    if(!Number.isFinite(Date.parse(r.finished_at||'')))return blocked;
    if(known429(r)||['ok','backfill_pending'].includes(r.status))continue;
    const d=parse(r.details_json,{});
    if(r.close_reason||d.finishedAt!==r.finished_at||d.status!==r.status)return blocked;
    const kind=cooldownSettlement(d,d.cooldownFailurePhase??null,d.cooldownFailureReason??null);
    if(!kind||d.cooldownSettlement!==kind)return blocked;
    settled.set(r.id,kind);
   }
   if(settled.size){
    const journal=(await db.prepare("SELECT run_id,phase,state,known,ended_at,reason,provider FROM research_operations WHERE batch_key=? AND run_id IN (SELECT value FROM json_each(?)) AND (ended_at IS NULL OR known<>1 OR state IN ('unknown','started'))").bind(batchKey,JSON.stringify([...settled.keys()])).all()).results;
    if(journal.some((o:any)=>!(settled.get(o.run_id)==='registry_read_timeout'&&o.phase==='crossref_read'&&o.provider==='crossref'&&o.state==='unknown'&&o.reason==='network_timeout'&&o.ended_at)))return blocked;
   }
  // Resume only never-admitted sources. Empty page arrays alone do not prove
  // that a previous request was never dispatched; keep every prior run fenced.
  const pending=await db.prepare("SELECT 1 AS n FROM research_ingestion_work WHERE origin_batch_key=? AND status='pending' LIMIT 1").bind(batchKey).first();
  if(pending)return {stop:true,scope:'batch',reason:'ingestion_pending',nextAction:'finish_batch'};
  const uncertain=(await db.prepare("SELECT DISTINCT source_id FROM research_runs WHERE source_id IN (SELECT value FROM json_each(?)) AND (close_reason='client_canceled' OR (finished_at IS NULL AND status IN ('running','unknown','interrupted')))").bind(JSON.stringify(expected)).all()).results;
  const attempted=new Set([...runs,...uncertain].map((r:any)=>r.source_id)),dispatchableSources=expected.filter(id=>!attempted.has(id)).sort((a,b)=>headOrder({id:a,crossref:byId.get(a)},{id:b,crossref:byId.get(b)}));
  return {stop:!dispatchableSources.length,scope:'batch',reason:dispatchableSources.length?null:'sources_exhausted',nextAction:dispatchableSources.length?'sync_next':'finish_batch',nextSourceId:dispatchableSources[0]||null,dispatchableSources,deadlineAt:new Date(Date.parse(batch.started_at)+maxMs).toISOString(),pass:'resume',headSourcesRemaining:dispatchableSources,headDeferredSources:[],expectedSources:expected};
 }
 const headSettled=new Set<string>(),deferredHeads=new Set<string>();
 for(const r of runs){const d=parse(r.details_json,{});if(d.headOutcome==='staged')headSettled.add(r.source_id);if(d.crossrefPages?.some((p:any)=>p.head&&['complete','pending'].includes(p.status)))headSettled.add(r.source_id);else if(d.headOutcome==='deferred'){headSettled.add(r.source_id);deferredHeads.add(r.source_id)}}
 const deferred=(await db.prepare("SELECT key FROM research_settings WHERE key LIKE ?").bind('head-deferred:'+batchKey+':%').all()).results;
 for(const r of deferred){const id=r.key.slice(('head-deferred:'+batchKey+':').length);headSettled.add(id);deferredHeads.add(id)}
 const heads=expected.filter(id=>!headSettled.has(id)).sort((a,b)=>headOrder({id:a,crossref:byId.get(a)},{id:b,crossref:byId.get(b)}));
 const persisted=(await db.prepare("SELECT DISTINCT source_id FROM research_ingestion_work WHERE origin_batch_key=? AND status='pending' ORDER BY observed_at,ordinal").bind(batchKey).all()).results.map((r:any)=>r.source_id);
 const continuations=expected.filter(id=>headSettled.has(id)&&!deferredHeads.has(id)&&(!runtimeBudget?.collectionFirst||!persisted.includes(id))&&pages(id)===1&&(byId.get(id)?.latest?.some((j:any)=>j.status==='pending')||byId.get(id)?.history?.length)).sort((a,b)=>String(byId.get(a)?.lastContinuationAttemptAt||'').localeCompare(String(byId.get(b)?.lastContinuationAttemptAt||''))||a.localeCompare(b));
 // Reserve a bounded tail for older cursors once enough heads have settled.
 // Head age rotates the deferred first checks in the next window; no attempt
 // is fabricated, and the atomic page and per-source caps remain unchanged.
 const remainingPages=RESEARCH_PAGE_BUDGET-Number(values.get('collection-budget:'+cycle)||0);
 const deadline=Math.min(Date.parse(batch.started_at)+maxMs,runtimeBudget?.collectionDeadlineAt??Infinity);
 const fair=runtimeBudget?.collectionFirst===true&&continuationTurn({heads:expected.filter(id=>headSettled.has(id)&&pages(id)>=1).length,continued:expected.filter(id=>pages(id)>=2).length,remainingPages,startedAt:Date.parse(batch.started_at),deadlineAt:deadline,now:at.getTime()});
 const pass=persisted.length&&!heads.length?'persist':continuations.length&&(!heads.length||remainingPages<=8||fair)?'continuation':heads.length?'head':persisted.length?'persist':'continuation';
 const dispatchableSources=pass==='head'?heads:pass==='persist'?persisted:continuations;const nextSourceId=dispatchableSources[0]||null;
 return {stop:!nextSourceId,scope:'batch',reason:nextSourceId?null:'sources_exhausted',nextAction:nextSourceId?'sync_next':'finish_batch',nextSourceId,dispatchableSources,deadlineAt:new Date(Date.parse(batch.started_at)+maxMs).toISOString(),pass,headSourcesRemaining:heads,headDeferredSources:[...deferredHeads],expectedSources:expected};
}
export async function stopCrossrefSlot(db:any,at=new Date(),batchKey:string|null=null){
 const row=await db.prepare("SELECT value FROM research_settings WHERE key='crossref_http_cooldown'").first();
 const control={stop:true,scope:'slot',reason:'crossref_rate_limit',retryAt:row?.value||null,nextAction:row?.value?'wait_cooldown':'finish_batch'};
 await db.prepare('INSERT OR IGNORE INTO research_settings(key,value) VALUES(?,?)').bind('collection-stop:'+collectionCycle(at.toISOString(),batchKey),JSON.stringify(control)).run();
 return control;
}
