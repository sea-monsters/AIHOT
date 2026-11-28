const RULES=[
 ['method-experiment',/\b(?:we\s+(?:(?:have|directly)\s+)?(?:fabricat(?:e[ds]?|ing)|measur(?:e[ds]?|ing)|observ(?:e[ds]?|ing)|experimentally demonstrat(?:e[ds]?|ing)|visualiz(?:e[ds]?|ing)|detect(?:ed|s)?)|experimentally demonstrated|measurements\s+(?:(?:further|also|directly)\s+)?(?:show(?:ed)?|reveal(?:ed)?|confirm(?:ed)?|were\s+(?:carried\s+out|performed|conducted|taken))|(?:was|were)\s+(?:fabricated|deposited|measured)|fabricated\b[^.!?;]{0,66}\b(?:devices?|transistors?|memristors?|sensors?|diodes?|(?:MIS[-–])?HEMTs?|MOSFETs?|TFTs?|FinFETs?)\b|measured\s+(?:device|electrical|optical|transfer|switching)\s+(?:characteristics|response|curves?|current|voltage|data)|(?:TEM|SEM|XRD|AFM)[-–]confirmed|(?:spectroscopy|spectrometry|microscopy|depth profiling)\s+(?:confirmed|revealed|showed|resolved)|experimental\s+(?:results?|characteri[sz]ations?|measurements?)(?:\s+and\s+first[-‐‑– ]principles\s+calculations?)?\s+(?:show(?:ed|s)?|reveal(?:ed|s)?|confirm(?:ed|s)?)|(?:I[-–]V|C[-–]V|current[-–]voltage|capacitance[-–]voltage)\s+(?:(?:and|or)\s+(?:I[-–]V|C[-–]V)\s+)?measurements?\b|(?:our|here)\s+(?:(?:KPFM|AFM|SEM|TEM|XRD|Raman)\s+)?(?:results|measurements)\s+(?:show(?:ed|s)?|reveal(?:ed|s)?|confirm(?:ed|s)?)|(?:photo)?currents?\s+(?:are|were)\s+observed\s+(?:under|at)\b[^.!?;]{1,85}\b(?:illumination|excitation)\b|(?:remain(?:ed|s)?|operat(?:ed|es))\s+(?:operational\s+)?at\s+(?:a\s+)?(?:maximum\s+)?tested\s+(?:tensile\s+)?strain\b|generated\s+an?\s+output\s+voltage\s+of\s+\d+(?:\.\d+)?\s*(?:mV|V)\s+by\s+(?:finger\s+pressing|manual\s+pressing)\b|EQE\s+values\s+of\b[^.!?;]{1,115}\b(?:were|are)\s+(?:obtained|measured))\b/gi],
 ['method-simulation',/\b(?:TCAD|simulations?|simulated|numerical model(?:ing|ling)?|finite[- ]element|COMSOL|first[-‐‑– ]principles\s+(?:calculations?|simulations?|computations?)|density[-‐‑– ]functional(?:\s+theory)?\s+(?:calculations?|simulations?|computations?))\b/gi],
 ['method-tool',/\b(?:dataset|benchmark|software|algorithm|method(?:ology)?)\b/gi],
] as const;
const PRIOR=/\b(?:previous|prior|earlier|historical|published|literature|in other work|other studies|reported by)\b/i;
const NEGATIVE=/\b(?:no|not|neither|without|lack(?:ed)?\s+of|cannot|could not|would|will|future|proposed to)\b/i;
const AFTER=/^\s+(?:(?:was|were|are|is)\s+)?(?:not\b|not performed\b|not conducted\b|not available\b|only planned\b|(?:are|were|is) (?:planned|proposed|needed|required)\b|(?:will|would|could) be\b)/i;
/** Independent source-grounded clues; a paper can have multiple methods. */
export function researchMethodEvidence(p:{title?:unknown;abstract?:unknown;provenance?:Record<string,any>},policy:string){
 const out:{id:string;field:string;quote:string;basis:string;policy:string}[]=[];
 for(const [field,value] of [['title',p.title],['abstract',p.abstract]] as const){
  if(typeof value!=='string'||!value||field==='abstract'&&(p.provenance?.abstract==='openalex'&&p.provenance.openalexAbstractTruncated===true))continue;
  for(const sentence of value.slice(0,30000).split(/(?<=[.!?])\s+(?=[A-Z])|[;\n]+/u)){
   const clauses=sentence.split(/,\s*(?=(?:but|however|whereas|although|instead|we|this work)\b)/i);
   for(const clause of clauses)for(const [id,re] of RULES){
    if(out.some(e=>e.id===id)||id==='method-tool'&&field!=='title')continue;
    for(const m of clause.matchAll(re)){
     const start=m.index!,prefix=clause.slice(Math.max(0,start-95),start),suffix=clause.slice(start+m[0].length);
     if(NEGATIVE.test(prefix)||AFTER.test(suffix)||PRIOR.test(prefix)||/^\s+(?:(?:from|in|of|by)\s+(?:the\s+)?(?:prior|previous|earlier|published|literature)\b|(?:were\s+)?reported\s+by\b)/i.test(suffix))continue;
     if(id==='method-simulation'&&field==='abstract'&&/(?:\breadiness\b|\bsuitable\s+for\b|\bcan\s+be\s+used\s+for\b|\bready\s+for\b)\s*$/i.test(prefix))continue;
     if(id==='method-experiment'&&(/\b(?:simulation|simulated|virtual|synthetic)\b/i.test(m[0])||/^\s+(?:in|using|by)\s+(?:(?:a|our|the)\s+)?(?:simulations?|TCAD|a model|numerical calculations?)\b/i.test(suffix)||/\b(?:virtual devices?|synthetic data|in silico)\b/i.test(clause)))continue;
     out.push({id,field,quote:m[0],basis:'text-clue',policy});break;
    }
   }
  }
 }
 return out;
}
