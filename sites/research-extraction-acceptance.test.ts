import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fromCrossref,fromOpenAlex,enrichPaper,parsePublisherRSS} from './research-domain.ts';
import {RESEARCH_SOURCES} from './research-config.ts';
import {combine} from './research.ts';
import {mergeCandidate} from './research-enrichment.ts';
import {normalizeRecord} from './scholarly/domain.ts';
import {paperMethodEvidence,paperPublicationEvidence,sourceMetadata} from './paper-metadata.ts';
import {paperCategories} from './paper-keywords.ts';
import {matchesResearchTheme} from './research-topics.ts';
import {publicationDay} from './weekly.ts';
const wiley=RESEARCH_SOURCES.find(s=>s.id==='wiley-aem')!;
const cross=(extra:Record<string,unknown>={})=>fromCrossref({DOI:'10.9999/assembly',type:'journal-article',title:['Device process characterization'],...extra},wiley)!;
const dp=(...a:number[])=>({'date-parts':[a]});
const rss=(body:string,link='https://advanced.onlinelibrary.wiley.com/doi/10.9999/assembly')=>parsePublisherRSS('<rss><channel><item><title>Device process characterization</title><link>'+link+'</link>'+body+'</item></channel></rss>',wiley)[0]!;

test('publication dates use their source calendar, skip malformed dates and keep online evidence across sparse refresh',()=>{
 const p=cross({'published-online':dp(2026,2,30),published:dp(2026,3,1)});
 assert.equal(p.publishedAt,'2026-03-01');assert.equal(p.provenance.publishedDateField,'published');
 assert.equal(cross({'published-print':dp(2026,3,2)}).publishedAt,'2026-03-02');
 const online=cross({'published-online':dp(2026,2)});const next=combine(online,p);
 assert.equal(next.publishedAt,'2026-02');assert.equal(next.datePrecision,'month');assert.equal(next.provenance.publicationDates.online,'2026-02');assert.equal(publicationDay(next).date,null);
 const local=rss('<pubDate>2026-12-02T00:05:00+09:00</pubDate>');assert.equal(local.publishedAt,'2026-12-02');
 const fallback=rss('<pubDate>May</pubDate><dc:date>2026-09</dc:date>');assert.equal(fallback.publishedAt,'2026-09');assert.equal(fallback.datePrecision,'month');
 assert.equal(rss('<pubDate>2026-02-30T00:05:00+09:00</pubDate>').publishedAt,null);
 const s2=normalizeRecord('semanticscholar',{paperId:'a'.repeat(40),title:'A paper',publicationDate:'2026-02-30',year:2026});
 assert.equal(s2.publishedAt,'2026');assert.equal(s2.fields.publishedAt!.rawFieldPath,'year');
});

test('article identifiers exclude query-string DOI mentions and keep explicit contradictions unresolved',()=>{
 assert.equal(rss('','https://advanced.onlinelibrary.wiley.com/search?query=10.9999/wrong').doi,null);
 assert.equal(rss('','https://irrelevant.example/doi/10.9999/wrong').doi,null);
 assert.equal(rss('','https://doi.org/10.9999%2Fassembly').doi,'10.9999/assembly');
 const conflict=rss('<prism:doi>10.9999/other</prism:doi>');
 assert.equal(conflict.doi,null);assert.deepEqual(conflict.provenance.feedDoiConflict,['10.9999/other','10.9999/assembly']);
 assert.equal(rss('<prism:doi>Unusable</prism:doi>').doi,'10.9999/assembly');
 assert.equal(fromCrossref({DOI:'10.9999/blank',type:'journal-article',title:['<p></p>']},wiley),null);
});

test('source placeholders, inferred index terms and email contacts are not presented as author evidence',()=>{
 const p=rss('<prism:keyword>Memory devices</prism:keyword><author-keywords>Switching endurance</author-keywords><author>news@example.com</author><description>Abstract: No abstract available.</description>');
 assert.equal(p.abstract,null);assert.deepEqual(p.authors,[]);assert.deepEqual(p.keywords,['Switching endurance']);
 assert.equal(paperCategories(p).find(x=>x.label==='Memory devices')?.sources[0],'publisher-index');
 assert.equal(rss('<dc:creator>Lee, Alice</dc:creator>').authors[0]!.name,'Lee, Alice');
 assert.equal(rss('<author>contact@example.net (Alice Lee)</author>').authors[0]!.name,'Alice Lee');
 assert.equal(cross({abstract:'<jats:title>Abstract</jats:title><jats:p>No abstract available.</jats:p>'}).abstract,null);
 assert.equal(cross({abstract:'<jats:title>Abstract</jats:title><jats:p>We deposited a device film.</jats:p>'}).abstract,'We deposited a device film.');
 const s2=normalizeRecord('semanticscholar',{paperId:'a'.repeat(40),title:'A paper',authors:[null,{name:'A'}],abstract:'A valid abstract. '.repeat(1800)});
 assert.equal(s2.abstract,null);assert.equal(s2.truncated,true);assert.equal(s2.authors.length,1);
});

test('author roles need one unique, non-contradictory match; original source arrays stay unchanged',()=>{
 const a=(id:string|null,affiliations:string[]=[],corresponding:null|boolean=null)=>({name:'Wei Wang',orcid:id,first:false,corresponding,affiliations,source:'crossref'});
 const base={...cross(),authors:[a(null)],affiliations:[]};
 const ambiguous={...base,authors:[a(null,['Lab A'],true),a(null,['Lab B'])]};
 const before=JSON.stringify(base);assert.equal(combine(ambiguous,base).authors[0]!.corresponding,null);assert.equal(JSON.stringify(base),before);
 const r1='0000-0001-1111-1111',r2='0000-0002-2222-2222',keyed={...base,authors:[a(r1),a(r2)]};
 const q=combine({...base,authors:[a('https://orcid.org/'+r2,['Lab B'],true),a(r1,['Lab A'])]},keyed);
 assert.deepEqual(q.authors.map(x=>[x.affiliations[0],x.corresponding]),[['Lab A',null],['Lab B',true]]);
 assert.equal(combine({...base,authors:[a(r2,[],true)]},{...base,authors:[a(r1)]}).authors[0]!.corresponding,null);
 const extra=fromOpenAlex({id:'https://openalex.org/W1',doi:base.doi,title:'Another article'});
 assert.equal(enrichPaper(base,extra),base);
 assert.doesNotThrow(()=>sourceMetadata('openalex',{authorships:[null,{institutions:[null],affiliations:[null]}]},'record','now'));
});

test('method flags identify current work independently, without DOI or prior-work and negation leakage',()=>{
 const inputs:[string,string,string[]][]=[
  ['Thin-film optoelectronic crossbar','The fabricated ITO/Cu2O/ITO memristors exhibited bipolar switching. COMSOL Multiphysics simulations attributed switching to vacancy motion.',['method-experiment','method-simulation']],
  ['Nanoscale disorders','In AlGaN, we directly visualize compositional variations within individual V-pits.',['method-experiment']],
  ['BFO–BTO thin films','Auger electron spectroscopy depth profiling confirmed homogeneous elemental distribution.',['method-experiment']],
  ['Strain-balanced SWIR photodiodes','The fabricated device exhibited a peak responsivity of 0.9 A/W.',['method-experiment']],
  ['Ferroelectric synapse','Using the measured device characteristics, we performed hardware-aware inference simulations.',['method-experiment','method-simulation']],
  ['Device overview','Previous work fabricated devices and used TCAD simulation. No measurements were performed. Simulations were not conducted.',['']],
  ['Device overview','We will measure the devices in future work. This flow can be used for simulation.',['']],
  ['Transistor transport','We measured noise, whereas prior work used TCAD.',['method-experiment']],
 ];
 for(const [title,abstract,expected] of inputs){const p={...cross(),title,abstract,doi:null};const evidence=paperMethodEvidence(p);assert.deepEqual(evidence.map(e=>e.id).sort(),expected.filter(Boolean).sort(),title+': '+abstract);for(const m of evidence){assert.ok((p as any)[m.field].includes(m.quote));assert.equal(matchesResearchTheme(p,m.id),true)}}
 const p={...cross(),provenance:{recordType:'constructor'}};assert.deepEqual(paperPublicationEvidence(p).forms,['form-unknown']);
});

test('a contradictory capture cannot donate a missing field to a different title or DOI',()=>{
 const older=cross({abstract:'Old source abstract',author:[{given:'Old',family:'Author'}],published:dp(2026,9,12)});
 const candidate=cross({title:['Other paper']});
 assert.equal(mergeCandidate(candidate,older),candidate);
 assert.equal(mergeCandidate({...candidate,title:older.title,doi:'10.9999/different'},older).abstract,null);
 assert.equal(mergeCandidate(cross(),older).abstract,older.abstract);
});

test('current-work passive measurements, fabricated device families and first-principles evidence are independent',()=>{
 const examples:[string,string[]][]=[
  ['DC and pulsed IV measurements were carried out to evaluate thermal resistance from saturated current.',['method-experiment']],
  ['Prior work demonstrated stability, yet the mechanism remains elusive. Here, combining first-principles calculations with experimental investigations, the mechanism was revealed. Time-resolved transient absorption measurements further confirmed faster relaxation.',['method-experiment','method-simulation']],
  ['The fabricated MIS-HEMTs exhibit a positive threshold voltage.',['method-experiment']],
  ['Earlier measurements were carried out on different devices. Prior first-principles calculations were cited. Measurements were not performed in this work.',[] ],
  ['Measurements were performed by previous teams. First-principles calculations were not carried out here.',[] ],
  ['We will conduct pulsed measurements in future work. Density-functional theory calculations are planned. First-principles calculations are needed.',[] ],
  ['Measurements were carried out in simulation on virtual devices.', ['method-simulation']],
  ['Current switching was studied by density-functional theory calculations.',['method-simulation']],
  ['A breakdown voltage of 502 V was achieved. TCAD simulations confirm equilibrium depletion.',['method-simulation']],
 ];
 for(const [abstract,expected] of examples){
  const p={...cross(),title:'Semiconductor device study',doi:null,abstract};
  const methods=paperMethodEvidence(p);
  assert.deepEqual(methods.map(m=>m.id).sort(),expected.sort(),abstract);
  for(const m of methods){assert.ok(abstract.includes(m.quote));assert.ok(matchesResearchTheme(p,m.id));}
 }
});

test('natural batch: distinguish current device characterization, simulated outputs, and previously published calibration',()=>{
 const E='method-experiment',S='method-simulation';
 const examples:[string,string[]][]=[
  ['A SiC diode was studied using pulse tests and electrothermal TCAD. The experimental results showed a 308 A surge. The simulation indicated sequential junction activation.',[E,S]],
  ['We report a wavelength-selective optosynapse. Photocurrents are observed under 455 nm illumination. The causal inference application is a proof-of-concept simulation.',[E,S]],
  ['We report TCAD simulations calibrated against published measurements of another TFT.',[S]],
  ['In this work, the barrier properties were investigated using I-V and C-V measurements.',[E]],
  ['Our KPFM results reveal a work-function shift with thickness.',[E]],
  ['Experimental characterizations and first-principles calculations reveal two competing phases.',[E,S]],
  ['Finite-element analysis predicts stress redistribution. The devices remain operational at a maximum tested tensile strain of 80%.',[E,S]],
  ['Under fixed bias, EQE values of 102% and 130% were obtained at two wavelengths.',[E]],
  ['The tested sensor generated an output voltage of 1.96 V by finger pressing.',[E]],
  ['Prior experimental results showed a voltage shift. We used TCAD.',[S]],
  ['The I-V measurements reported by Smith served as a control.',[]],
  ['No I-V or C-V measurements were performed. We performed TCAD.',[S]],
  ['The EQE values of 60% and 80% were obtained using simulations.',[S]],
  ['Photocurrents were observed under hypothetical illumination in TCAD.',[S]],
  ['A simulated strain sensor generated an output voltage of 0.9 V.',[S]],
  ['Experimental measurements were planned. The models were not evaluated.',[]],
 ];
 for(const [abstract,expected] of examples){
  const p={...cross(),title:'Device investigation',doi:null,abstract};
  const methods=paperMethodEvidence(p);
  assert.deepEqual(methods.map(m=>m.id).sort(),expected.sort(),abstract);
  for(const m of methods){assert.ok(abstract.includes(m.quote));assert.ok(matchesResearchTheme(p,m.id));}
 }
});
