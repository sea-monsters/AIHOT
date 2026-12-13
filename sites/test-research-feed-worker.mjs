import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

const n=3700,origin='https://local.test',scriptPath=process.env.HKIS_FEED_WORKER??'dist/server/index.js';
let outbound=0;
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath,compatibilityDate:'2026-09-01',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],bindings:{HKIS_OWNER_EMAIL:'owner@example.test'},outboundService:async()=>{outbound++;return new Response(null,{status:599})}}));
const owner={'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test'};
const fetchPage=path=>mf.dispatchFetch(origin+path,{headers:owner});
const feed=async(search='')=>{const r=await fetchPage('/api/site/research/feed'+search);assert.equal(r.status,200,(await r.clone().text()).slice(0,250));return r.json();};
try{
 const db=await mf.getD1Database('DB');
 for(const f of(await readdir('drizzle')).filter(f=>f.endsWith('.sql')).sort())for(const q of(await readFile('drizzle/'+f,'utf8')).split('--> statement-breakpoint').map(q=>q.trim()).filter(Boolean))await db.prepare(q).run();
 const stamp='2026-11-29T15:59:59.000Z',next='2026-11-29T16:00:00.000Z';
 await db.prepare(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<?)
 INSERT INTO research_papers(id,doi,title,normalized_title,url,publisher,journal,source_id,issn,published_at,date_precision,authors_json,affiliations_json,abstract,keywords_json,topics_json,provenance_json,relevance,priority,reasons_json,rule_version,first_seen,last_seen,updated_at,content_hash,metadata_status)
 SELECT printf('feed-%05d',i),'10.9999/feed-'||i,CASE WHEN i=7 THEN 'Photosynthesis in plants' ELSE 'TCAD MOSFET device '||i END,'fixture-'||i,'https://doi.org/10.9999/feed-'||i,
 CASE WHEN i=3333 THEN 'Wiley' ELSE 'IEEE' END,'Fixture Journal','ieee-ted','0018-9383','2026-11-01',CASE WHEN i=3333 THEN 'month' ELSE 'day' END,
 CASE WHEN i=3333 THEN '[{"name":"Fixture Unique Author","affiliations":["Unique Institute"]}]' ELSE '[]' END,'[]',
 CASE WHEN i NOT IN (7,17) THEN 'TCAD demonstrates reduced interface trap generation in the proposed MOSFET.' END,'[]','[]',
 json_object('abstract','crossref','publicationDates',json_object('online',CASE WHEN i=3333 THEN '2026-11-27' END),'retainedFixture',?),
 80,CASE WHEN i=22 THEN -1 WHEN i=3333 THEN 91 ELSE 80 END,'[]','fixture',CASE WHEN i IN (3333,3334) THEN ? ELSE ? END,?,?,'fixture-'||i,'pending' FROM seq`).bind(n,'x'.repeat(12500),next,stamp,next,next).run();
 if(process.env.HKIS_FEED_OBSERVE==='1'){
  for(const path of ['/api/site/research/feed','/all','/all.data']){
   const r=await fetchPage(path),raw=await r.text();console.log(JSON.stringify({baseline:path,status:r.status,bytes:Buffer.byteLength(raw)}));
  }
 }else{
  const f=await feed();
  assert.equal(f.coverage.stored,n-1);assert.equal(f.total,n-2);assert.equal(f.coverage.withAbstract,n-3);
  assert.equal(f.papers.length,24);assert.equal(f.papers[0].id,'feed-03333');assert.equal(f.papers[1].id,'feed-03334');
  assert.equal(f.papers[0].publicationDate,'2026-11-27');assert.equal(f.papers[0].provenance.retainedFixture.length,12500);
  assert.ok(f.papers[0].abstract.includes(f.papers[0].evidence.text));
  const second=await feed('?page=2');assert.equal(second.total,f.total);assert.equal(second.page,2);
  assert.equal(second.papers.some(p=>f.papers.some(y=>p.id===y.id)),false);
  assert.equal((await feed('?scope=all')).total,n-1);
  assert.equal((await feed('?date=2026-11-30')).total,2);
  assert.equal((await feed('?basis=publication&date=2026-11-27')).papers[0].id,'feed-03333');
  const searched=await feed('?q=unique+institute&min=90&publisher=Wiley');assert.equal(searched.total,1);assert.equal(searched.papers[0].id,'feed-03333');
  assert.equal((await feed('?q=10.9999%2Ffeed-3333')).papers[0].id,'feed-03333');
  assert.equal((await feed('?date=2026-02-30')).invalidDate,true);
  const h=await fetchPage('/all');assert.equal(h.status,200);assert.match(await h.text(),/研究进展动态/);
  const data=await fetchPage('/all.data?page=2');assert.equal(data.status,200);assert.match(await data.text(),/feed-000/);
  assert.equal(await db.prepare("SELECT value FROM research_settings WHERE key='reading_initialization'").first(),null);
 }
 assert.equal(outbound,0);
 console.log(JSON.stringify({feedWorker:'ok',papers:n,baselineObservation:process.env.HKIS_FEED_OBSERVE==='1'}));
}finally{await mf.dispose()}
