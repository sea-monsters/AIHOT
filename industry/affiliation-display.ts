/** Stable v133 matching text. Do not change when refining presentation. */
export function affiliationMatchText(value:unknown){
 return typeof value==='string'?value.trim().replace(/(?:\s*[,，]){2,}\s*$/u,'').trim().replace(/^[\s.,;，；]+$/u,''):'';
}

/** Drop empty comma-delimited source fields without rewriting address text or evidence. */
export function affiliationLabel(value:unknown){
 return affiliationMatchText(value).replace(/^(?:[,，]\s*)+|(?:\s*[,，])+$/gu,'')
  .replace(/\s*([,，])(?:\s*[,，])+\s*/gu,(_all,comma:string)=>comma===','?', ':'，').trim();
}
export function affiliationLabels(values:readonly unknown[]|null|undefined){
 return [...new Set((values??[]).map(affiliationLabel).filter(Boolean))];
}
