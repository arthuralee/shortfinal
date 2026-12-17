import type { TrafficSeed } from './types.ts';

interface RosterFlight {
  from: string;
  to: string;
  type: string;
  airframe: string;
  color: string;
  arrival?: boolean;
  scheduledLocal?: string;
}
// Wed 2026-12-16 published SFO local timetable snapshot. Runways and
// compressed scenario spawn timing are game inputs, not historical observations.
export const sfoScheduleDate='2026-12-16';
export const sfoRoster=Object.freeze({
 'SINGAPORE 32':{from:'SIN',to:'SFO',type:'A359',airframe:'widebody',color:'#ebbd68',arrival:true,scheduledLocal:'07:50'},
 'UNITED 876':{from:'HND',to:'SFO',type:'B772',airframe:'widebody',color:'#76a5f7',arrival:true,scheduledLocal:'11:15'},
 'UNITED 234':{from:'SFO',to:'CTS',type:'B789',airframe:'widebody',color:'#76a5f7',scheduledLocal:'10:30'},
 'JETBLUE 2634':{from:'SFO',to:'BOS',type:'A21N',airframe:'narrow',color:'#9fc1f0',scheduledLocal:'10:30'},
 'SINGAPORE 34':{from:'SIN',to:'SFO',type:'A359 ULR',airframe:'widebody',color:'#ebbd68',arrival:true,scheduledLocal:'18:35'},
 'DELTA 517':{from:'ATL',to:'SFO',type:'B739',airframe:'narrow',color:'#d4a5aa',arrival:true,scheduledLocal:'19:01'},
 'JETBLUE 378':{from:'SFO',to:'FLL',type:'A21N',airframe:'narrow',color:'#9fc1f0',scheduledLocal:'21:00'},
 'DELTA 635':{from:'SFO',to:'ATL',type:'B739',airframe:'narrow',color:'#d4a5aa',scheduledLocal:'21:59'}
});

// Curated simulated traffic for the selectable practice hour. This is not a
// published schedule. The finite roster is also the server's voice allowlist.
const practiceRows: Record<string, [flight: number, airport: string, wide?: number, departure?: number][]>= {
 UNITED:[
  [413,'DEN'],[587,'ORD'],[742,'EWR'],[956,'LAX'],[1136,'SEA'],[1248,'HNL',1],
  [1372,'PDX'],[1529,'SAN'],[1794,'AUS'],[1946,'IAD'],[2143,'BOS'],[2317,'IAH'],
  [482,'ORD',0,1],[563,'SEA',0,1],[699,'DEN',0,1],[822,'LAX',0,1],[1014,'BOS',0,1],
  [1226,'IAH',0,1],[1487,'PDX',0,1],[1625,'LAS',0,1],[1859,'HNL',1,1],[2174,'EWR',0,1],[2386,'PHX',0,1],[2549,'SAN',0,1]],
 JETBLUE:[
  [154,'JFK'],[306,'BOS'],[649,'FLL'],[1124,'JFK'],[1521,'BOS'],
  [285,'BOS',0,1],[542,'JFK',0,1],[734,'FLL',0,1],[1368,'BOS',0,1],[2147,'JFK',0,1]],
 SINGAPORE:[[36,'SIN',1],[29,'SIN',1,1]]
};
const training: Record<string, RosterFlight> = Object.fromEntries(Object.entries(practiceRows).flatMap(([carrier,rows])=>
 rows.map(([n,remote,wide,departure])=>[carrier+' '+n,{
  from:departure?'SFO':remote,to:departure?remote:'SFO',
  type:carrier==='SINGAPORE'?'A359':carrier==='JETBLUE'?'A21N':wide?'B789':'B738',
  airframe:wide?'widebody':'narrow',
  color:carrier==='SINGAPORE'?'#ebbd68':carrier==='JETBLUE'?'#9fc1f0':'#76a5f7',arrival:!departure
 }])
));
export const sfoFleet: Readonly<Record<string, RosterFlight>> = Object.freeze({...sfoRoster,...training});
export const SFO_PRACTICE_SECONDS=3600;
export function sfoLocalStart(mode){
 return mode==='sfoPacific'?'07:49':'18:34';
}
export function sfoClockStart(mode: string, requested?: string){
 const text=typeof requested==='string'&&/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(requested)?requested:sfoLocalStart(mode);
 const [h,m]=text.split(':').map(Number);
 return h*3600+m*60;
}
export function sfoClockLabel(seconds){
 const min=Math.floor(seconds/60)%1440;
 return String(Math.floor(min/60)).padStart(2,'0')+':'+String(min%60).padStart(2,'0');
}
export function sfoPracticeTraffic(mode: string, start: number, original: TrafficSeed[]): TrafficSeed[]{
 const bank=mode==='sfoBay',out=original.map((row): TrafficSeed=>[...row]);
 const remaining=Object.keys(training);
 let seed=(Math.floor(start/60)+1)^(bank?0x71a1:0xf334);
 const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
 for(const arrival of [true,false]){
  const ids=remaining.filter(id=>training[id].arrival===arrival);
  for(let i=ids.length-1;i>0;i--){const j=Math.floor(next()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];}
  ids.slice(0,16).forEach((id,i)=>{
   const due=(arrival?166:232)+i*203+Math.floor(next()*41);
   const runway=bank?(i%5===4?'28R':'28L'):arrival?'28R':'28L';
   out.push([id,runway,due]);
  });
 }
 return out.sort((a,b)=>a[2]-b[2]);
}
