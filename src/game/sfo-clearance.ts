import type {Aircraft, ParsedClearance, SurfaceAction} from './types.ts';
// Simulator language and taxi intentions; never authorizes a real clearance.
import {radioCallPattern} from '../radio/radio-performance.ts';

const direction={left:'L',l:'L',right:'R',r:'R',center:'C',c:'C'};
const runway = '(?:(?:runway|rwy) )?(28|two eight|twenty eight|01|zero one|oh one|19|one nine|27|two seven) *(left|right|center|l|r|c)?\\b';
const surfaceVerb=/\b(?:cross|hold short|exit|vacate|turn off|contact ground|switch to ground|over to ground)\b/;
const verbs: [string, RegExp, (match: RegExpMatchArray) => SurfaceAction][]=[
 ['cross',new RegExp('^cross '+runway),m=>({action:'cross',runway:runwayId(m)})],
 ['hold',new RegExp('^hold short (?:of )?'+runway),m=>({action:'hold',runway:runwayId(m)})],
 ['exit',/^(?:exit|vacate|turn off)(?: (?:the )?runway)?(?: (?:at|via|on))?(?: taxiway)? (when able|alpha|alfa|bravo|charlie|delta|echo|foxtrot|golf|quebec)\b/,m=>({action:'exit',exit:m[1]})],
 ['handoffGround',/^(?:contact|switch to|go over to|over to) ground(?: (?:on )?(?:(?:one two one|121) )?(?:point|decimal) (?:eight|8|80|800))?(?= |$)/,()=>({action:'handoffGround'})]
];
function runwayId(m){
 const n=({'two eight':'28','twenty eight':'28','zero one':'01','oh one':'01','one nine':'19','two seven':'27'})[m[1]]??m[1];
 return n+(direction[m[2]]??'');
}
// A controller can front the runway before a surface verb. Keep the
// qualifier attached to that clause; never discard a disagreeing repeat.
const preposedRunway=new RegExp('^(?=runway |rwy )'+runway+' +(?=hold short\\b|cross\\b)');
const bareRunwayVerb=/^(hold short|cross)(?=$| +(?:and|then|contact ground|switch to ground|go over to ground|over to ground)\b)/;
const join=/^(?:(?:and then|then|and) +)/;
export function parseSfoSurface(raw: string, planes: Record<string, Aircraft>): ParsedClearance | null{
 const s=raw.toLowerCase().replace(/(\d)\.(?=\d)/g,'$1 point ').replace(/(?<!\d)\.(?=\d)/g,' point ').replace(/[^a-z0-9 ]/g,' ').replace(/ +/g,' ').trim();
 if(!surfaceVerb.test(s))return null;
 // Only remove an exact addressed callsign at an endpoint. Do not use route
 // eligibility to select a callsign, or ignore other language mid-clearance.
 const hits=Object.values(planes).filter(p=>!['departed','resequence','parked'].includes(p.phase)).flatMap(p=>
  [...s.matchAll(radioCallPattern(p.id))].map(hit=>({id:p.id,at:hit.index,end:hit.index+hit[0].length})));
 const fail=(error)=>({error});
 if(!hits.length)return null; // Preserve the established callsign diagnostic.
 if(new Set(hits.map(h=>h.id)).size!==1)return fail('Say again. More than one callsign was heard.');
 const first=hits.find(h=>h.at===0),last=hits.find(h=>h.end===s.length);
 if(!first&&!last)return fail('Say again, with the full callsign.');
 let rest=s.slice(first?.end??0,last?.at??s.length).trim();
 const actions=[];
 while(rest){
  const prefix=rest.match(preposedRunway),qualified=prefix?runwayId(prefix):null;
  if(prefix)rest=rest.slice(prefix[0].length);
  let matched=false;
  for(const [,re,make] of verbs){
   const m=rest.match(re);if(!m)continue;
   const a=make(m);
   if(qualified&&a.runway!==qualified)return fail('Say again which runway: '+qualified+' or '+a.runway+'.');
   actions.push(a);rest=rest.slice(m[0].length).trim();matched=true;break;
  }
  if(!matched&&qualified){
   const m=rest.match(bareRunwayVerb);
   if(m){actions.push({action:m[1]==='cross'?'cross':'hold',runway:qualified});rest=rest.slice(m[0].length).trim();matched=true;}
  }
  if(!matched)return fail('Say again the full clearance, including the runway and any restriction.');
  if(rest)rest=rest.replace(join,'');
 }
 if(!actions.length)return fail('Say again the instruction.');
 return {id:hits[0].id,actions};
}
