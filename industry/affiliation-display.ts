/** Presentation only: keep the exact evidence and stable raw identity separately. */
export function affiliationLabel(value:unknown){
 return typeof value==='string'?value.trim().replace(/(?:\s*[,，]){2,}\s*$/u,'').trim().replace(/^[\s.,;，；]+$/u,''):'';
}
export function affiliationLabels(values:readonly unknown[]|null|undefined){
 return [...new Set((values??[]).map(affiliationLabel).filter(Boolean))];
}
