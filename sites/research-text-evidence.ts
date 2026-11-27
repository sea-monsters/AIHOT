import {clean} from './rss.ts';
const missingAbstract=/^(?:abstract\s*:?\s*)?(?:no abstract(?: (?:available|provided))?|abstract unavailable|not available|not provided|none|null|n\/a|\[?abstract not available\]?)[.!]?$/i;
export function availableAbstract(body:string|null){
 return !body||missingAbstract.test(body)||/^abstract\s*:?$/i.test(body)?null:body;
}
export const sourceAbstract=(value:unknown)=>availableAbstract(clean(value));
export function registryAbstract(value:unknown){
 // Strip only the explicit leading JATS heading, not meaningful words in plain text.
 const raw=typeof value==='string'?value.replace(/^(\s*<(?:jats:)?abstract\b[^>]*>\s*)?<(?:jats:)?title\b[^>]*>\s*Abstract\s*<\/(?:jats:)?title>/i,'$1'):value;
 return sourceAbstract(raw);
}
export function exactCalendarDate(value:unknown){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||+value.slice(0,4)<1000)return null;
 const at=Date.parse(value+'T00:00:00Z');
 return Number.isFinite(at)&&new Date(at).toISOString().slice(0,10)===value?value:null;
}
const MONTHS=['january','february','march','april','may','june','july','august','september','october','november','december'];
export function feedPublicationDate(value:string):{date:string|null;precision:string|null}{
 const raw=value.trim(),empty={date:null,precision:null};
 if(/^\d{4}$/.test(raw)&&+raw>=1000)return {date:raw,precision:'year'};
 if(/^\d{4}-(?:0[1-9]|1[0-2])$/.test(raw)&&+raw.slice(0,4)>=1000)return {date:raw,precision:'month'};
 const iso=raw.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/i);
 if(iso){const date=exactCalendarDate(iso[1]);return date?{date,precision:'day'}:empty;}
 const rdf=raw.match(/^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:\s+(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\s*(?:[A-Za-z]{1,5}|[+-]\d{4})?)?$/);
 if(!rdf)return empty;
 const token=rdf[2]!.toLowerCase(),month=MONTHS.findIndex(m=>m===token||m.slice(0,3)===token)+1;
 const date=exactCalendarDate(rdf[3]+'-'+String(month).padStart(2,'0')+'-'+rdf[1]!.padStart(2,'0'));
 return date?{date,precision:'day'}:empty;
}
