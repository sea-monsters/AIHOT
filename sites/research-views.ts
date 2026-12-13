import {PUBLISHERS,RESEARCH_SOURCES,TOPICS} from './research-config.ts';
import type {Paper} from './research-domain.ts';
import {evidenceExcerpt,extractedKeywords,publicationDay,weekWindow} from './weekly.ts';
import {matchesPaperQuery} from './paper-keywords.ts';
type StoredPaper=Paper&{id:string;firstSeen?:string;lastSeen?:string};
export function collectedDay(value?:string):string|null {if(!value)return null;const n=Date.parse(value);return Number.isFinite(n)?new Date(n+8*3600000).toISOString().slice(0,10):null;}
export function validDay(value:string):boolean {return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;}
type PaperViewFields={
 topics:string[];publicationDate:string|null;publicationBasis:string;collectionDate:string|null;
 evidence:ReturnType<typeof evidenceExcerpt>;extractedKeywords:string[];sourceUrl:string;
};
type ViewMatch=PaperViewFields & {id:string;title:string;priority:number;firstSeen?:string;sourceId:string;abstractSource:string|null};
const viewFields=({topics,publicationDate,publicationBasis,collectionDate,evidence,extractedKeywords,sourceUrl}:ViewMatch):PaperViewFields=>({topics,publicationDate,publicationBasis,collectionDate,evidence,extractedKeywords,sourceUrl});

/** An exact view over stored records; do not retain full paper metadata during the scan. */
export function researchViewAccumulator(params:URLSearchParams,mode:'daily'|'feed',at=new Date()){
 const today=weekWindow(at).endDate;
 const filters={q:(params.get('q')||'').trim().slice(0,200),topic:TOPICS.some(t=>t.id===params.get('topic'))?params.get('topic')!:'',publisher:PUBLISHERS.includes(params.get('publisher')||'')?params.get('publisher')!:'',min:Math.min(100,Math.max(0,Number(params.get('min'))||0)),scope:params.get('scope')==='all'?'all':'related',basis:params.get('basis')==='publication'?'publication':'collection',sort:params.get('sort')==='priority'?'priority':'latest',date:params.get('date')||''};
 const invalidDate=!!filters.date&&!validDay(filters.date);
 const matches:ViewMatch[]=[],counts=new Map<string,number>();
 let stored=0,matching=0,missingDate=0,futurePublication=0;
 const dayOf=(p:Pick<ViewMatch,'publicationDate'|'collectionDate'>)=>filters.basis==='publication'?(p.publicationDate&&p.publicationDate<=today?p.publicationDate:null):p.collectionDate;
 function add(p:StoredPaper){
  const priority=p.priority??0;if(priority<0)return;
  stored++;
  if(priority<filters.min||filters.publisher&&p.publisher!==filters.publisher)return;
  const text=[p.title,p.abstract||'',...p.keywords].join(' '),topics=TOPICS.filter(t=>t.pattern.test(text)).map(t=>t.id);
  if(filters.scope!=='all'&&!topics.length||filters.topic&&!topics.includes(filters.topic)||!matchesPaperQuery(p,filters.q))return;
  const publication=publicationDay(p),collectionDate=collectedDay(p.firstSeen);
  matching++;if(filters.basis==='publication'?!publication.date:!collectionDate)missingDate++;
  if(publication.date&&publication.date>today)futurePublication++;
  const day=dayOf({publicationDate:publication.date,collectionDate});
  if(day&&day<=today)counts.set(day,(counts.get(day)||0)+1);
  if(!invalidDate&&(!filters.date||day===filters.date))matches.push({id:p.id,title:p.title,priority,firstSeen:p.firstSeen,sourceId:p.sourceId,abstractSource:p.provenance.abstract||null,topics,publicationDate:publication.date,publicationBasis:publication.basis,collectionDate,evidence:evidenceExcerpt(p),extractedKeywords:extractedKeywords(p),sourceUrl:p.doi?'https://doi.org/'+encodeURI(p.doi):p.url});
 }
 function finish(){
  const days=[...counts.entries()].sort((a,b)=>b[0].localeCompare(a[0])).map(([date,count])=>({date,count}));
  if(mode==='daily'&&!filters.date)filters.date=days[0]?.date||today;
  const selected=filters.date?matches.filter(p=>dayOf(p)===filters.date):matches;
  selected.sort((a,b)=>(filters.sort==='priority'?b.priority-a.priority:0)||(dayOf(b)||'').localeCompare(dayOf(a)||'')||(b.firstSeen||'').localeCompare(a.firstSeen||'')||b.priority-a.priority||a.id.localeCompare(b.id));
  const groups=TOPICS.map(t=>{const members=selected.filter(p=>p.topics.includes(t.id));const counts=new Map<string,number>();for(const p of members)for(const word of p.extractedKeywords)counts.set(word,(counts.get(word)||0)+1);return {id:t.id,label:t.label,total:members.length,withAbstract:members.filter(p=>p.evidence).length,keywords:[...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,4).map(([label,count])=>({label,count})),evidence:members.filter(p=>p.evidence).slice(0,2).map(p=>({id:p.id,title:p.title,url:p.sourceUrl,source:p.abstractSource,...p.evidence!}))};}).filter(g=>g.total).sort((a,b)=>b.total-a.total);
  const pageCount=Math.max(1,Math.ceil(selected.length/24)),page=Math.max(1,Math.min(pageCount,parseInt(params.get('page')||'1')||1));
  return {mode,today,timezone:'Asia/Shanghai',offset:'UTC+08:00',generatedAt:at.toISOString(),filters,invalidDate,days,groups,papers:selected.slice((page-1)*24,page*24).map(p=>({id:p.id,...viewFields(p)})),page,pageCount,total:selected.length,coverage:{stored,matching,withAbstract:selected.filter(p=>p.evidence).length,journals:new Set(selected.map(p=>p.sourceId)).size,missingDate,futurePublication},topics:TOPICS.map(({id,label})=>({id,label})),method:'extractive-rules' as const};
 }
 return {add,finish};
}
export function buildResearchView(input:StoredPaper[],params:URLSearchParams,mode:'daily'|'feed',at=new Date()){
 const view=researchViewAccumulator(params,mode,at),byId=new Map(input.map(p=>[p.id,p]));
 for(const p of input)view.add(p);
 const result=view.finish();return {...result,papers:result.papers.map(p=>({...byId.get(p.id)!,...p}))};
}
