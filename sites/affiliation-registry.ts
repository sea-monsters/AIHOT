/** Exact complete labels only. These references identify the institution, not new authorship evidence. */
const registry=[
 ['Chinese Academy of Sciences','034t30j35','I19820366'],
 ['University of Science and Technology of China','04c4dkn09','I126520041'],
 ['University of Chinese Academy of Sciences','05qbk4x57','I4210165038'],
] as const;
export const verifiedAffiliationNames=new Map<string,{name:string;ror:string;openalex:string}>(registry.map(([name,ror,openalex])=>[name.toLowerCase(),{name,ror:'https://ror.org/'+ror,openalex:'https://openalex.org/'+openalex}]));
