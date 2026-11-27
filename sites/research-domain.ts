import {feedPublicationDate,registryAbstract,availableAbstract} from './research-text-evidence.ts';
import {corroboratingAuthor} from './research-author-match.ts';
import {doiId} from './doi.ts';
import {reconstructAbstract} from './scholarly/abstract.ts';
import {sourceMetadata,mergeMetadata} from './paper-metadata.ts';
import {atomLink} from './atom-link.ts';
import {atomPlainText} from './atom-text.ts';
import {XMLParser} from 'fast-xml-parser';
import {rssPrimaryAbstract} from './rss-primary-abstract.ts';
import {clean} from './rss.ts';
import {TOPICS,RULE_VERSION,type JournalSource} from './research-config.ts';
const arr=(x:any):any[]=>x==null?[]:Array.isArray(x)?x:[x];
const val=(x:any):string=>x==null?'':typeof x==='object'?val(x['#text']??x['#cdata']??''):String(x);
export const canonicalURL=(url:string)=>{try{const u=new URL(url);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)return '';u.hash='';if(u.hostname==='ieeexplore.ieee.org')u.protocol='https:';for(const k of [...u.searchParams.keys()])if(k.startsWith('utm_')||k==='dgcid')u.searchParams.delete(k);const pii=u.pathname.match(/(?:pii\/|retrieve\/pii\/)([A-Z0-9]+)/i)?.[1];if(pii&&['linkinghub.elsevier.com','www.sciencedirect.com'].includes(u.hostname))return 'https://www.sciencedirect.com/science/article/pii/'+pii;return u.href.replace(/\/$/,'');}catch{return '';}};
export const normalizedTitle=(s:string)=>clean(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
export const normalizeDoi=(s:any)=>doiId(s)||'';
export interface Author {name:string;orcid:string|null;first:boolean;corresponding:boolean|null;affiliations:string[];source:string;affiliationSource?:string}
export interface Paper {doi:string|null;title:string;url:string;publisher:string;journal:string;sourceId:string;issn:string;publishedAt:string|null;datePrecision:string|null;authors:Author[];affiliations:string[];abstract:string|null;keywords:string[];provenance:Record<string,any>;sourceIndexedAt:string|null;discovery:string;topics?:string[];relevance?:number;priority?:number;reasons?:string[];ruleVersion?:string}
function dateParts(v:any):{date:string|null;precision:string|null}{
 const a=v?.['date-parts']?.[0];if(!Array.isArray(a)||!Number.isInteger(a[0])||a[0]<1000||a[0]>9999)return {date:null,precision:null};
 if(a.length>1&&(!Number.isInteger(a[1])||a[1]<1||a[1]>12))return {date:null,precision:null};
 const date=`${a[0]}${a.length>1?'-'+String(a[1]).padStart(2,'0'):''}${a.length>2?'-'+String(a[2]).padStart(2,'0'):''}`;
 if(a.length>2&&(!Number.isInteger(a[2])||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date))return {date:null,precision:null};
 return {date,precision:['year','month','day'][Math.min(a.length,3)-1]!};
}
export function fromCrossref(w:any,s:JournalSource):Paper|null{
 if(!w||typeof w!=='object'||Array.isArray(w)||w.type!=='journal-article'||!normalizeDoi(w.DOI)||!Array.isArray(w.title)||typeof w.title[0]!=='string'||!w.title[0])return null;
 w={...w,author:arr(w.author).filter(a=>a&&typeof a==='object').map(a=>({...a,affiliation:arr(a.affiliation).filter(x=>x&&typeof x==='object')}))};
 // New journal manifests verify print/online ISSNs; never relabel a cross-journal record.
 if(s.issns&&!arr(w.ISSN).some(value=>s.issns!.includes(String(value).toUpperCase())))return null;
 const title=clean(w.title[0]);
 if(s.issns&&/^(?:erratum|corrigendum|editorial|retraction|withdrawn)\b|^(?:(?:publisher|author)\s+)?correction(?:\s+to\b|:)|^(?:publication guidelines|meeting report|(?:front |back |inside )?cover (?:picture|image|artwork))\b/i.test(title))return null;
 if(/(?:table of contents|publication information|editorial board|list of reviewers|information for authors)/i.test(title))return null;if(/^(?:cover|front (?:matter|cover)|back (?:matter|cover)|table of contents|editorial board|issue information|author index|list of reviewers)$/i.test(title))return null;
 const fieldsByDate=['published-online','published','issued','published-print'] as const;const dateField=fieldsByDate.find(field=>dateParts(w[field]).date);const d=dateParts(dateField?w[dateField]:null);const source='crossref';const authors:Author[]=arr(w.author).map((a,i)=>({name:clean(a.name||[a.given,a.family].filter(Boolean).join(' ')),orcid:a.ORCID||null,first:a.sequence==='first'||(i===0&&!a.sequence),corresponding:null,affiliations:arr(a.affiliation).map(x=>clean(x.name)).filter(Boolean),source})).filter(a=>a.name);
 if(!title)return null;const abstract=registryAbstract(w.abstract);const fields:any={metadataEvidence:mergeMetadata(null,[sourceMetadata('crossref',w,`https://api.crossref.org/works/${encodeURIComponent(normalizeDoi(w.DOI))}`,new Date().toISOString())],new Date().toISOString()),recordTypeSource:'crossref',title:source,authors:authors.length?source:null,affiliations:authors.some(a=>a.affiliations.length)?source:null,abstract:abstract?source:null,keywords:null,publishedAt:d.date?source:null,...dateField&&{publishedDateField:dateField},recordType:w.type,publisherName:clean(w.publisher)||s.publisherName||s.publisher,publisherMember:String(w.member||''),licenses:arr(w.license).map(l=>({url:l.URL,version:l['content-version']})),publicationDates:{online:dateParts(w['published-online']).date,print:dateParts(w['published-print']).date,issued:dateParts(w.issued).date}};
 return {doi:normalizeDoi(w.DOI),title,url:canonicalURL(w.resource?.primary?.URL)||`https://doi.org/${normalizeDoi(w.DOI)}`,publisher:s.publisher,journal:clean(w['container-title']?.[0])||s.name,sourceId:s.id,issn:s.issn,publishedAt:d.date,datePrecision:d.precision,authors,affiliations:[...new Set(authors.flatMap(a=>a.affiliations))],abstract,keywords:[],provenance:fields,sourceIndexedAt:w.indexed?.['date-time']||null,discovery:'crossref'};
}
function doiFromArticleLink(url:string,s:JournalSource){
 try{
  const u=new URL(url),path=decodeURIComponent(u.pathname);
  if(['doi.org','dx.doi.org'].includes(u.hostname))return normalizeDoi(path.slice(1));
  const publisherHost=new URL(s.homepage).hostname,feedHost=s.rss?new URL(s.rss).hostname:publisherHost;
  const siblingHosts=s.publisher==='Wiley'?['onlinelibrary.wiley.com','advanced.onlinelibrary.wiley.com']:[];
  if(![publisherHost,feedHost,...siblingHosts].includes(u.hostname))return '';
  const match=path.match(/^\/doi\/(?:(?:abs|full|pdf|epdf)\/)?(10\.\d{4,9}\/.+)$/i);
  return match?normalizeDoi(match[1]):'';
 }catch{return '';}
}
export function parsePublisherRSS(xml:string,s:JournalSource,documentUrl=s.rss||s.homepage):Paper[]{
 if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('RSS entity declarations rejected');
 const d=new XMLParser({ignoreAttributes:false,attributeNamePrefix:'@',textNodeName:'#text',processEntities:true,htmlEntities:true}).parse(xml);
 if(!d.rss&&!d.feed&&!d['rdf:RDF'])throw Error('RSS endpoint returned non-feed content');
 return arr(d.rss?.channel?.item??d.feed?.entry??d['rdf:RDF']?.item).flatMap(e=>{
  if(!e||typeof e!=='object')return [];
  const title=d.feed?(atomPlainText(e.title??e['dc:title'])??clean(e.title??e['dc:title'])):clean(e.title??e['dc:title']),url=canonicalURL(d.feed?(atomLink(d.feed,e,documentUrl)||''):(val(e.link)||val(e['prism:url'])));if(!title||!url)return [];
  if(/(?:table of contents|front cover|back cover|editorial board|list of reviewers|information for authors|publication information|^issue information$)/i.test(title))return [];
  const content=e['content:encoded']??e.content??e.description??e.summary;
  const plain=d.feed&&e['content:encoded']==null&&(e.content!=null||e.description==null)?atomPlainText(content):null;
  const raw=val(content);const cleanBody=(value:string)=>plain===null?clean(value):value.replace(/\s+/g,' ').trim();let abstract=cleanBody(raw)||null;
  const authorName=(a:any)=>{const n=clean(a?.name??a);const email=n.match(/^\S+@\S+(?:\s+\(([^()]+)\))?$/);return email?email[1]||'':n;};
  const creatorValues=arr(e['dc:creator']??e.author??e.authors).map(authorName).filter(Boolean);
  const match=raw.match(/Authors?\s*:\s*([\s\S]*?)(?:<br\s*\/?>|<\/p>|\n|$)/i);
  const descriptionAuthors=s.publisher==='Elsevier'?clean(raw).match(/Author\(s\):\s*(.+)$/i)?.[1]:null;
  const candidates=creatorValues.length>1?creatorValues:(creatorValues[0]||(match?clean(match[1]):'')||descriptionAuthors||'').split(/\s*;\s*/);
  const names=candidates.flatMap(n=>{if(!(descriptionAuthors||s.publisher==='Wiley')||creatorValues.length>1)return [n];const parts=n.split(/\s*,\s*/);return parts.every(part=>part.split(/\s+/).length>1)?parts:[n];}).map(authorName).filter(Boolean);
  const primary=rssPrimaryAbstract(raw,plain);
  let publisherSummary:string|null=null;
  if(s.publisher==='Nature'){const bibliography=plain===null&&raw.match(/^\s*<p\b[^>]*>[\s\S]*?<\/p>/i)?.[0];publisherSummary=cleanBody(bibliography&&/Published online:|doi:/i.test(bibliography)?raw.slice(bibliography.length):raw)||null;abstract=null;}
  else if(s.publisher==='Science'){abstract=primary.section;publisherSummary=(d.feed&&e.description==null?(atomPlainText(e.summary)??clean(e.summary)):clean(e.description??e.summary))||null;}
  else if(primary.labelled)abstract=primary.labelled;else if(s.publisher==='Wiley')abstract=null;
  else if(primary.rejectImplicit||!abstract||abstract.toLowerCase()==='null'||s.publisher==='Elsevier'||/^Publication date:/i.test(abstract))abstract=null;
  const dates=[e.pubDate,e.published,e['dc:date'],e['prism:publicationDate'],s.publisher==='Elsevier'?clean(raw).match(/Publication date:\s*(.*?)\s+Source:/i)?.[1]:null];
  const date=dates.map(v=>feedPublicationDate(val(v))).find(v=>v.date)??{date:null,precision:null};
  abstract=availableAbstract(abstract);
  const keywords=arr(e['author-keywords']).map(clean).filter(Boolean),indexTerms=arr(e['prism:keyword']).map(clean).filter(Boolean);
  const identifier=val(e['dc:identifier']),doiValues=[val(e['prism:doi']),val(e.doi),/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)10\./i.test(identifier)?identifier:'',doiFromArticleLink(url,s)].map(normalizeDoi).filter(Boolean);
  const distinct=[...new Set(doiValues)],doi=distinct.length===1?distinct[0]:null;
  return [{doi:doi&&/^10\.\d{4,9}\//.test(doi)?doi:null,title,url,publisher:s.publisher,journal:s.name,sourceId:s.id,issn:s.issn,publishedAt:date.date,datePrecision:date.precision,authors:names.map((name,i)=>({name,orcid:null,first:i===0,corresponding:null,affiliations:[],source:'publisher-rss'})),affiliations:[],abstract,keywords,provenance:{title:'publisher-rss',authors:names.length?'publisher-rss':null,abstract:abstract?'publisher-rss':null,affiliations:null,keywords:keywords.length?'publisher-rss':null,...indexTerms.length&&{keywordEvidence:{recordUrl:url,policy:'first-three-v2',status:'found',records:[{kind:'publisher-index',method:'publisher-feed-index',terms:indexTerms.map(label=>({label}))}]}},...distinct.length>1&&{feedDoiConflict:distinct},publishedAt:date.date?'publisher-rss':null,publisherSummary,publisherSummarySource:publisherSummary?'publisher-rss':null,feedUpdatedAt:val(e.updated)||null,recordType:val(e['dc:type'])||null,recordTypeSource:val(e['dc:type'])?'publisher-rss':null,publisherName:s.publisherName||s.publisher},sourceIndexedAt:null,discovery:'publisher-rss'}];
 });
}
/** Scope screening uses only deposited title/abstract/author keywords, never fabricated fields. */
export function sourceAccepts(p:Paper,s:JournalSource){return !s.topicFilter||evaluate(p).topics.length>0;}

export function evaluate(p:Paper,at=Date.now()){
 const text=p.title+' '+(p.abstract||'')+' '+p.keywords.join(' ');const hits=TOPICS.filter(t=>t.pattern.test(text));const weighted=hits.map(t=>({t,n:Math.round(t.weight*(t.pattern.test(p.title)?1:.75))})).sort((a,b)=>b.n-a.n);
 const relevance=weighted.length?Math.min(100,weighted[0].n+Math.min(30,(weighted.length-1)*12)+15):0;
 const mechanism=/\b(?:mechanism|characterization|experiment|measurement|reliability|retention|endurance|transport|interface|trap|simulation|scaling)\b/i.test(text)?10:0;
 const date=Date.parse(p.publishedAt||'');const age=(at-date)/86400000;const recent=Number.isFinite(age)&&age>=0&&age<=30?10:0;
 const review=/\b(?:review|perspective|roadmap)\b/i.test(p.title)?5:0;
 const priority=hits.length?Math.min(100,Math.round(relevance*.75)+mechanism+recent+review):0;
 const reasons=weighted.map(({t,n})=>`${t.label}：匹配权重 ${n}`);if(mechanism)reasons.push('出现机理 / 实验 / 可靠性 / 仿真证据词 +10');if(recent)reasons.push('来源日期在近 30 天 +10');if(review)reasons.push('综述 / 路线图信号 +5');
 return {...p,topics:hits.map(t=>t.id),relevance,priority,reasons,ruleVersion:RULE_VERSION};
}
export function fromOpenAlex(w:any){
 if(!w||typeof w!=='object'||Array.isArray(w))throw Error('Invalid OpenAlex record');
 const source='openalex',list=(x:any)=>Array.isArray(x)?x.slice(0,100):[];
 const authors:Author[]=list(w.authorships).filter(a=>a&&typeof a==='object').map(a=>({name:clean(a.raw_author_name||a.author?.display_name),orcid:a.author?.orcid||null,first:a.author_position==='first',corresponding:a.is_corresponding===true?true:null,affiliations:(list(a.raw_affiliation_strings).length?list(a.raw_affiliation_strings):list(a.institutions).map(i=>i?.display_name)).map(clean).filter(Boolean),source})).filter(a=>a.name);
 const {abstract,truncated}=reconstructAbstract(w.abstract_inverted_index);
 return {doi:normalizeDoi(w.doi),title:clean(w.title||w.display_name),abstractTruncated:truncated,metadataSource:sourceMetadata('openalex',w,w.id,new Date().toISOString()),keywordEvidence:Array.isArray(w.keywords)?{recordUrl:w.id,policy:'first-three-v2',status:w.keywords.length?'found':list(w.topics).length?'topics_only':'no_keywords',records:[{kind:'openalex-keyword',method:'model-generated-index',terms:list(w.keywords).filter(k=>k&&typeof k.display_name==='string').map(k=>({label:k.display_name,score:k.score,id:k.id}))},{kind:'openalex-topic',method:'model-generated-topic',terms:list(w.topics).filter(k=>k&&typeof k.display_name==='string').map(k=>({label:k.display_name,score:k.score,id:k.id}))}]}:null,abstract,authors,affiliations:[...new Set(authors.flatMap(a=>a.affiliations))],url:w.id};
}
export function enrichPaper(p:Paper,w:ReturnType<typeof fromOpenAlex>):Paper{if(!p.doi||w.doi!==p.doi||w.title&&normalizedTitle(w.title)!==normalizedTitle(p.title))return p;const q:Paper={...p,authors:p.authors.map(a=>({...a})),provenance:{...p.provenance,metadataEvidence:mergeMetadata(p.provenance.metadataEvidence,[w.metadataSource],new Date().toISOString())}};
 q.provenance.openalexAbstractTruncated=w.abstractTruncated;
 if(!q.abstract&&w.abstract){q.abstract=w.abstract;q.provenance.abstract='openalex';}
 if(!q.authors.length&&w.authors.length){q.authors=w.authors;q.provenance.authors='openalex';}
 for(const a of q.authors){const match=corroboratingAuthor(a,q.authors,w.authors);if(match&&!a.affiliations.length&&match.affiliations.length){a.affiliations=match.affiliations;a.affiliationSource='openalex';}if(match?.corresponding===true){a.corresponding=true;q.provenance.corresponding='openalex';}}
 if(!q.affiliations.length&&w.affiliations.length){q.affiliations=w.affiliations;q.provenance.affiliations='openalex';}q.affiliations=[...new Set([...q.affiliations,...q.authors.flatMap(a=>a.affiliations)])];
 if(w.keywordEvidence){const prior=q.provenance.keywordEvidence,at=new Date().toISOString(),stable=(v:any)=>JSON.stringify(v,(k,x)=>['checkedAt','updatedAt','revision'].includes(k)?undefined:x),changed=stable(prior)!==stable(w.keywordEvidence);q.provenance.keywordEvidence={...w.keywordEvidence,checkedAt:at,updatedAt:changed?at:prior?.updatedAt||at,revision:(prior?.revision||0)+(changed?1:0)};}if(['abstract','authors','affiliations'].some(k=>JSON.stringify((q as any)[k])!==JSON.stringify((p as any)[k])))q.provenance.openalexRecord=w.url;return q;
}
