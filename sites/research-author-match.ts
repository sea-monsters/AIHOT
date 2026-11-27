/** Match corroborating bylines, never guess initials, handle homonyms in both lists. */
export function orcidKey(value:unknown){
 if(typeof value!=='string')return '';
 return value.trim().match(/^(?:https?:\/\/orcid\.org\/)?(\d{4}-\d{4}-\d{4}-\d{3}[\dX])\/?$/i)?.[1]?.toUpperCase()||'';
}
type Bylined={name:string;orcid?:string|null};
const nameKey=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
export function corroboratingAuthor<T extends Bylined>(author:Bylined,byline:readonly Bylined[],other:readonly T[]):T|undefined{
 const id=orcidKey(author.orcid),name=nameKey(author.name);
 if(id){const exact=other.filter(a=>orcidKey(a.orcid)===id);if(exact.length)return exact.length===1&&byline.filter(a=>orcidKey(a.orcid)===id).length===1?exact[0]:undefined;}
 if(!name||byline.filter(a=>nameKey(a.name)===name).length!==1)return;
 const exact=other.filter(a=>nameKey(a.name)===name);
 if(exact.length!==1)return;
 const oid=orcidKey(exact[0]!.orcid);
 return id&&oid&&id!==oid?undefined:exact[0];
}
