import type {Aircraft, CommandResult, ParsedClearance, Point, Shift, SurfaceAction, TrafficSeed} from './types.ts';

import {BANK_MODE,BANK_DATE,BANK_START,BANK_DURATION,bankFlights,bankFleet,CHECK_IN,APPROACH_SPEED} from './sfo-bank.ts';

interface Runway {
 start: Point;
 end: Point;
}
// A schedule-inspired game airport, not a live feed or operational chart.
// Geometry in meters east/south of the FAA diagram reference point.
import {advanceAircraft,resolveMotionTransitions} from './aircraft-dynamics.ts';
import {pilotMessage} from '../radio/pilot-radio.ts';
import {parse as brookhavenParse,resolveRadioCorrection,normalizeTowerAddress} from './phraseology.ts';
export {sfoInstruction} from '../radio/controller-radio.ts';
import {parseSfoSurface} from './sfo-clearance.ts';
import {sfoFleet,sfoScheduleDate} from './sfo-roster.ts';
export const SFO_RUNWAYS: Readonly<Record<string, Runway>>=Object.freeze({
 '28R':{start:[-1805,-1128],end:[1390,561]},'28L':{start:[-1779,-856],end:[1284,764]},
 '19L':{start:[-716,1362],end:[512,-973]},'19R':{start:[-882,1187],end:[203,-878]}
});
export const sfoScenarios={
 [BANK_MODE]:{title:'SFO · Evening Bank',short:'76 recorded movements',brief:'Sep 30, 2026 · 17:00–18:00 PDT · 76 flights · Strip times are recorded operations. Play 16:57–18:03 with warm-up and recovery. Arrivals call at 6.5 NM. Departures queue 90 seconds early on the 01s and 28s.'},
 sfoPacific:{title:'Practice',short:'Two runways · morning traffic',brief:'Four flights · Dec 16 timetable. Singapore and Haneda arrivals use 28R; departures to Sapporo and Boston use 28L. Traffic spacing is compressed.'},
};
const fleet={...sfoFleet,...bankFleet};
const seeds: Record<string, TrafficSeed[]>={
 [BANK_MODE]:bankFlights.map(f=>f.seed),
 sfoPacific:[['SINGAPORE 32','28R',0],['UNITED 234','28L',0],['UNITED 876','28R',68],['JETBLUE 2634','28L',43]],
};
const CLEAR=58, APPROACH=APPROACH_SPEED, TURN=14, HEIGHT=.052, PREFINAL=3900;
function lane(rwy){
 // Reciprocal directions share the same four strips of pavement.
 const reverse={'01L':'19R','01R':'19L'}[rwy];
 const pavement=SFO_RUNWAYS[reverse||rwy];
 const [[x,z],[ex,ez]]=reverse?[pavement.end,pavement.start]:[pavement.start,pavement.end],dx=ex-x,dz=ez-z,len=Math.hypot(dx,dz);
 return {side:rwy==='01R'?-1:1,x,z,ux:dx/len,uz:dz/len,len,threshold:len-340,entry:len-110,exit:len-1740,lateExit:len-2280};
}
const localToWorld=(r,[x,z]: Point): Point=>[r.x+r.ux*x-r.uz*z,r.z+r.uz*x+r.ux*z];
const worldToLocal=(r,[x,z]: Point): Point=>[(x-r.x)*r.ux+(z-r.z)*r.uz,-(x-r.x)*r.uz+(z-r.z)*r.ux];
function crossingRoute(exit: number): Point[]{
 // The 28R exit points toward 28L. Continue along the modeled taxi corridor,
 // over 28L and beyond its protected edge. Coordinates stay in the 28R frame.
 const from=lane('28R'),to=lane('28L'),merge: Point=[exit-51,104];
 const [,z]=worldToLocal(to,localToWorld(from,[exit-51,200]));
 const delta=from.ux*to.ux+from.uz*to.uz;
 const localZ=200-z/delta;
 return [merge,[exit-51,localZ-CLEAR],[exit-51,localZ+CLEAR+6]];
}
export function sfoTaxiPaths(){
 return ['28L','28R','01L','01R'].flatMap(id=>{
  const r=lane(id),world=point=>localToWorld(r,point);
  if(id.startsWith('01'))return [[...lineEntry(r).reverse(),[r.entry,180*r.side] as Point].map(world)];
  const paths: Point[][]=[[[r.entry-45,0],[r.entry-19,12],[r.entry,42],[r.entry,116]],
    ...[r.exit,r.lateExit].map((e): Point[]=>[[e,0],[e-22,17],[e-43,52],[e-51,104],[e-129,121],[e-241,121]]),
    ...(id==='28R'?[r.exit,r.lateExit].map(crossingRoute):[])];
  return paths.map(path=>path.map(world));
 });
}
function sync(p: Aircraft){
 const r=lane(p.rwy),q=p.motion;
 p.x=r.x+r.ux*q.x-r.uz*q.z;p.z=r.z+r.uz*q.x+r.ux*q.z;p.y=q.y;
 p.heading=q.heading+Math.atan2(r.uz,r.ux);p.spd=q.spd;p.groundSpeed=q.groundSpeed;
}
const sfoStrip=(id: string, rwy: string, due: number)=>{
 const f=fleet[id];
 return {...f,id,rwy,due,strip:f.type+' · '+(f.arrival?f.from:f.to)+' · '+rwy};
};
function plane(id: string, rwy: string, due: number): Aircraft{
 const f=fleet[id],r=lane(rwy),distance=bankFleet[id]?CHECK_IN:PREFINAL,x=f.arrival?r.threshold+distance:r.entry;
 const perf={approach:APPROACH,rotation:f.airframe==='narrow'?71:77,takeoffAccel:3.3,brake:1.9,taxi:12,climb:9};
 const p: Aircraft={id,rwy,x:0,y:0,z:0,heading:0,spd:0,groundSpeed:0,kind:f.arrival?'landing':'departure',phase:f.arrival?'final':'holding',
  ...sfoStrip(id,rwy,due),clear:null,
  motion:{x,z:f.arrival?0:r.side*100,y:f.arrival?distance*HEIGHT:0,heading:rwy.startsWith('01')?-r.side*Math.PI/2:Math.PI,spd:f.arrival?APPROACH:0,groundSpeed:0,route:[],perf}};
 sync(p);return p;
}
export function sfoFresh(mode: string): Shift{
 if(!Object.hasOwn(seeds,mode))throw new Error('Unknown SFO scenario');
 const source=seeds[mode],historical=mode===BANK_MODE;
 const clockStart=historical?BANK_START:7*3600+49*60;
 return {airport:'SFO',mode,t:0,shiftDuration:historical?BANK_DURATION:310,
  scheduleDate:historical?BANK_DATE:sfoScheduleDate,clockStart,schedule:source.map(x=>sfoStrip(...x)),
  planes:Object.fromEntries(source.filter(x=>!x[2]).map(x=>[x[0],plane(...x)])),
  queue:source.filter(x=>x[2]),events:[],score:0,moved:0,conflicts:0,activeConflict:false,finished:false,total:source.length};
}
const info=(s: Shift, text: string, id?: string, kind='info')=>s.events.push({kind,text,t:s.t,id});
export function sfoCue(s: Shift, p: Aircraft, key: string, kind='request', cause?: string, rwy=p.rwy){
 const m=pilotMessage(p.id,key,cause,rwy);
 if(m)s.events.push({...m,kind,t:s.t});
 return m;
}
export function sfoActivate(s: Shift){
 info(s,s.mode===BANK_MODE?'SFO tower. Arrivals on the 28s. Departures on the 01s and 28s. Strip times are references.':'SFO tower. Runways 28 Left and 28 Right. Use the runway on each flight strip.');
 for(const p of Object.values(s.planes))sfoCue(s,p,p.arrival?'visual':'hold');
}
export const sfoAvailable=p=>!p||p.groundHandoff?[]:({
 final:p.clear==='land'?['around']:['land','continue','around'],
 holding:['lineup','takeoff','hold'],lined:['takeoff'],
 vacated:p.rwy==='28R'&&!p.crossedRunway?['handoffGround','cross']:['handoffGround'],holdingCross:['cross','handoffGround'],airborne:p.arrival?[]:['handoff'],goaround:p.arrival&&p.motion.y>=17?['handoff']:[]
})[p.phase]||[];
// Cross-direction traffic shares only the physical intersections. Keep
// airborne traffic in the contact check until it has climbed clear.
function intersects(p: Aircraft,rwy:string){
 if(p.rwy.startsWith('01')===rwy.startsWith('01')||p.y>=14||
    !['rolling','airborne','departed','exiting','crossing','runwaystop'].includes(p.phase))return false;
 const r=lane(rwy),[x,z]=worldToLocal(r,[p.x,p.z]);
 return x>=0&&x<=r.len&&Math.abs(z)<CLEAR;
}
const reservation=(p,rwy)=>intersects(p,rwy)?true:p.phase==='crossing'?p.crossingRunway===rwy:p.rwy===rwy&&(p.phase==='turning'||p.phase==='lined'||p.phase==='rolling'||p.phase==='exiting'&&p.motion.z<CLEAR||p.phase==='runwaystop');
export const sfoOccupied=(s: Shift,rwy: string)=>Object.values(s.planes).some(p=>reservation(p,rwy));
// Treat the departure entry and each crossing as separate runway segments.
// This clearance buffer is game geometry, not a real separation minimum.
const GAME_ENTRY_GAP=125;
const lineupOnly=p=>!p.arrival&&(['lined','turning'].includes(p.phase))&&p.clear==='lineup';
const rollingDeparture=p=>!p.arrival&&p.phase==='rolling'&&p.motion.spd>0;
const clearOfEntry=(p,r)=>p.motion.x<r.entry-45-GAME_ENTRY_GAP;
const landedAhead=(p,r)=>p.arrival&&p.motion.y<=.05&&['rolling','exiting'].includes(p.phase)&&
 p.motion.x<r.threshold&&clearOfEntry(p,r);
const canFollowForLineup=(p,r)=>rollingDeparture(p)||landedAhead(p,r);
const onShortFinal=(p,rwy,distance)=>p.rwy===rwy&&p.phase==='final'&&p.clear==='land'&&p.motion.x<lane(rwy).threshold+distance;
const lineEntry=(r): Point[]=>[[r.entry,42*r.side],[r.entry-19,12*r.side],[r.entry-45,0]];
function lineupCanEnter(p,others,r){
 return !others.some(o=>o!==p&&reservation(o,p.rwy)&&!(
  o.id===p.lineupBehind&&canFollowForLineup(o,r)&&clearOfEntry(o,r)
 ));
}
function crossingBlocked(s: Shift,p,target,route: Point[]){
 const from=lane(p.rwy),to=lane(target);
 if(Object.values(s.planes).some(o=>o.rwy.startsWith('01')&&['rolling','turning'].includes(o.phase)))return true;
 const [a,,b]=route;
 const ax=worldToLocal(to,localToWorld(from,a))[0],bx=worldToLocal(to,localToWorld(from,b))[0];
 const low=Math.min(ax,bx)-GAME_ENTRY_GAP,high=Math.max(ax,bx)+GAME_ENTRY_GAP;
 return Object.values(s.planes).some(o=>o!==p&&(onShortFinal(o,target,2350)||
  reservation(o,target)&&!(lineupOnly(o)&&o.rwy===target&&
   (Math.min(o.motion.x,to.entry-45)>high||Math.max(o.motion.x,to.entry)<low))));
}

export {controllerRunway as rwySpoken} from '../radio/controller-radio.ts';
const runwayMention=/\b(?:runway|rwy)\s*((?:28|01)\s*(?:l(?:eft)?|r(?:ight)?)|(?:two\s+eight|twenty[ -]eight|(?:zero|oh)\s+one)\s+(?:left|right))\b/gi;
export function sfoParse(text: string, planes: Record<string, Aircraft>): ParsedClearance{
 const corrected=resolveRadioCorrection(normalizeTowerAddress(text,planes,'SFO'),planes);
 if(corrected.error)return corrected;
 text=normalizeTowerAddress(corrected.text,planes,'SFO');
 const surface=parseSfoSurface(text,planes);
 if(surface)return surface;
 // Use the existing callsign grammar. Only substitute an explicit, valid SFO
 // slot for grammar reuse; the actual runway is validated before motion.
 const mentions=[...text.matchAll(runwayMention)];
 const runwayError=Object.values(planes).some(p=>p.operation)?
  'Say again runway. Use zero one or two eight and specify left or right.':
  'Say again runway: two eight left or two eight right.';
 const normalized=text.replace(runwayMention,'runway 27')
  .replace(/\b(contact|switch to) +(?:nor *cal|northern california) +departure\b/gi,'$1 departure');
 const c=brookhavenParse(normalized,planes);
 if(c.error)return mentions.length===0&&/\b(?:runway|rwy)\b/i.test(text)&&/active\./.test(c.error)?{error:runwayError}:c;
 if(/\b(?:runway|rwy)\b/i.test(text.replace(runwayMention,'')))return {error:runwayError};
 const p=planes[c.id];
 if(!p)return {error:'Say again, with the full callsign.'};
 if(c.then||['cross','handoffGround','hold','exitBravo','exitDelta'].includes(c.action))return {error:'Say again the full surface clearance.'};
 if(mentions.some(([,r])=>(/^(?:01|zero|oh)/i.test(r)?'01':'28')+(/(?:left|l)$/i.test(r)?'L':'R')!==p.rwy)){
  return {error:p.id+' is assigned runway '+p.rwy+'.'};
 }
 if(['land','lineup','takeoff'].includes(c.action)&&!mentions.length)return {error:'Say again with runway '+p.rwy+'.'};
 return c;
}
function startGoAround(s,p,cause){
 p.phase='goaround';p.clear=null;
 return sfoCue(s,p,'goAround',cause==='ordered'?'clearance':'request',cause);
}
// Each action projects its destination and operational limits before any
// movement or readback. The ordered plan is not keyed on command combinations.
export function sfoClearance(s: Shift, id: string, actions: SurfaceAction[]): CommandResult{
 const p=s.planes[id];
 if(!p||s.finished||!Array.isArray(actions)||!actions.length)return {error:'Unable in our current position.'};
 const crossingLink=p.arrival&&p.rwy==='28R'&&!p.crossedRunway;
 let node=p.groundHandoff?'ground':p.phase==='holding'?'departureHold':p.phase==='rolling'&&p.arrival?'rollout':
   ['vacated','holdingCross'].includes(p.phase)?crossingLink?'near28L':'clear':'unavailable';
 let stop=null;
 for(const a of actions){
  const unable=(text)=>({error:text});
  if(stop)return unable('Unable, the hold-short limit must be resolved before continuing.');
  if(a.action==='exit'){
   if(a.exit!=='when able')return unable('Unable, that named taxiway is not modeled in this SFO scenario.');
   if(node!=='rollout')return unable('Unable to exit from our current position.');
   node=crossingLink?'near28L':'clear';
  }else if(a.action==='cross'){
   if(node!=='near28L'||a.runway!=='28L')return unable('Unable, no modeled crossing from our position to runway '+a.runway+'.');
   node='clear';
  }else if(a.action==='hold'){
   const next=node==='departureHold'?p.rwy:node==='near28L'?'28L':null;
   if(!next||a.runway!==next)return unable('Unable, no modeled hold point from our position for runway '+a.runway+'.');
   stop=next;
  }else if(a.action==='handoffGround'){
   if(!['near28L','clear'].includes(node))return unable('Wait until the arrival is clear of the runway.');
   node='ground';
  }else return unable('Unable, instruction not supported.');
 }
 return advanceSurfacePlan(s,p,actions);
}
function advanceSurfacePlan(s,p,actions,quiet=false){
 const [step,...remaining]=actions;
 if(!step)return {text:'Clearance complete.'};
 const combined=step.action==='cross'&&remaining.length===1&&remaining[0].action==='handoffGround';
 const r=sfoCommand(s,p.id,step.action,step.runway,{quiet:quiet||combined});
 if(r.error)return r;
 if(step.action==='cross'||step.action==='exit'){
  p.surfacePlan=remaining;
  if(combined){
   p.surfacePlanAcknowledged=true;
   const m=sfoCue(s,p,'crossGround','clearance',undefined,step.runway);
   return {text:m?.text||r.text};
  }
  return r;
 }
 return remaining.length?advanceSurfacePlan(s,p,remaining):r;
}
function resumeSurfacePlan(s,p){
 const plan=p.surfacePlan,quiet=p.surfacePlanAcknowledged;delete p.surfacePlan;delete p.surfacePlanAcknowledged;
 if(!plan?.length)return;
 const result=advanceSurfacePlan(s,p,plan,quiet);
 if(result.error)info(s,result.error,p.id,'advisory');
}
export function sfoCommand(s: Shift, id: string, a: string, destination?: string, {quiet=false}={}): CommandResult{
 const p=s.planes[id];
 if(!p||s.finished)return {error:'Unable in our current position.'};
 if(a==='handoffGround'&&p.groundHandoff)return {error:'Already on ground frequency.'};
 if(a==='handoffGround'&&['rolling','exiting','runwaystop'].includes(p.phase))return {error:'Wait until the arrival is clear of the runway.'};
 if(a==='exit'&&p.arrival&&p.phase==='rolling')return {text:'Exit when able; continuing rollout.'};
 if(a==='hold'&&p.arrival&&p.rwy==='28R'&&!p.crossedRunway&&['vacated','holdingCross'].includes(p.phase)){
  if(destination!=='28L')return {error:'Unable, our next hold is runway 28L.'};
  const m=sfoCue(s,p,'hold','clearance',undefined,destination);
  return {text:m?.text||'Holding short of runway 28L.'};
 }
 if(!sfoAvailable(p).includes(a))return {error:'Unable in our current position.'};
 const r=lane(p.rwy),q=p.motion;
 const others=Object.values(s.planes).filter(o=>o!==p);
 const occupying=others.filter(o=>reservation(o,p.rwy));
 const predecessor=occupying.length===1&&canFollowForLineup(occupying[0],r)?occupying[0]:null;
 if(['lineup','takeoff'].includes(a)){
  // Reserve time to pass the intersecting pair, without locking the
  // parallel departure runway. This is a game buffer in metres.
  if(a==='takeoff'&&s.mode===BANK_MODE&&others.some(o=>
    o.rwy.startsWith('01')!==p.rwy.startsWith('01')&&
    (['rolling','turning','crossing','runwaystop'].includes(o.phase)||onShortFinal(o,o.rwy,APPROACH*45))))
   return {error:'Unable takeoff, intersecting runway traffic.'};
  const bypassingHold=others.find(o=>o.rwy===p.rwy&&['holding','lineupwait'].includes(o.phase)&&Math.abs(o.motion.z)<Math.abs(q.z)-12);
  if(bypassingHold)return {error:'Unable, entry to runway '+p.rwy+' is blocked by '+bypassingHold.id+'.'};
  if(a==='takeoff'&&others.some(o=>onShortFinal(o,p.rwy,s.mode===BANK_MODE?APPROACH*45:1800)))return {error:'Unable takeoff, a cleared arrival is on short final for '+p.rwy+'.'};
  if(occupying.length&&(a!=='lineup'||!predecessor))
   return {error:'Unable, '+occupying.map(o=>o.id).join(' and ')+' still blocking runway '+p.rwy+'.'};
  // A player can issue a bad line-up on an open entry. The approaching crew
  // still goes around if the runway remains occupied; that is a scored conflict.
 }
 if(a==='cross'){
  const target=destination??'28L';
  if(target!=='28L'||p.rwy!=='28R')return {error:'Unable, no modeled crossing from our position to runway '+target+'.'};
  const route=crossingRoute(p.skipped?r.lateExit:r.exit);
  if(crossingBlocked(s,p,target,route))return {error:'Unable, runway '+target+' crossing blocked or arrival on final.'};
  // Join the existing path ahead. Never send a plane back to an exit merge
  // or back to a hold line it already reached.
  while(route.length>1&&route[0][1]<=q.z+.04)route.shift();
  q.route=route;p.phase='crossing';p.crossingRunway=target;
  const m=quiet?null:sfoCue(s,p,'cross','clearance',undefined,target);
  return {text:m?.text||'Crossing clearance applied.'};
 }
 let cue=null;
 if(a==='land'){p.clear='land';cue='land';}
 if(a==='around'){const m=startGoAround(s,p,'ordered');return {text:m?.text||'Go-around started.'};}
 if(a==='continue')info(s,'Approach continues; landing not cleared.',id);
 if(a==='hold')cue='hold';
 if(a==='lineup'||a==='takeoff'){
  p.clear=a;cue=a;
  if(p.phase==='lined'){p.phase='rolling';q.spd=q.groundSpeed=0;}
  else{
   if(a==='lineup'&&predecessor)p.lineupBehind=predecessor.id;
   else delete p.lineupBehind;
   if(a==='lineup'&&!lineupCanEnter(p,others,r))p.phase='lineupwait';
   else{p.phase='turning';q.route=lineEntry(r);}
  }
 }
 if(a==='handoff'){
  const missed=p.phase==='goaround';
  p.phase='departed';p.missedApproach=missed;
  if(missed){
   const m=sfoCue(s,p,'missedDeparture','clearance','missed-approach');
   return {text:m?.text||'Missed approach transferred to departure.'};
  }
  s.moved++;s.score+=100;cue='departure';
 }
 if(a==='handoffGround'){
  p.groundHandoff=true;p.phase='taxi';cue='ground';
  // Continue to the modeled ground-control boundary; do not simulate gate parking.
  const x=p.rwy==='28R'&&p.arrival&&!p.crossedRunway?(p.skipped?r.lateExit:r.exit)-51:q.x;
  const z=p.crossedRunway?Math.max(q.z+17,121):Math.max(q.z,121);
  q.route=[[x-78,z],[x-190,z]];
 }
 const m=cue&&!quiet?sfoCue(s,p,cue,'clearance'):null;
 return {text:m?.text||'Command applied.'};
}
function trafficAhead(planes,p){
 const q=p.motion,to=q.route[0];
 if(!to)return Infinity;
 const dx=to[0]-q.x,dz=to[1]-q.z,d=Math.hypot(dx,dz);
 if(d<.01)return Infinity;
 let distance=Infinity;
 for(const o of planes){
  if(o===p||o.rwy!==p.rwy||o.motion.y>4||['parked','departed','final'].includes(o.phase))continue;
  const u=o.motion.x-q.x,v=o.motion.z-q.z,along=(u*dx+v*dz)/d;
  if(along>0&&Math.abs(u*dz-v*dx)/d<43)distance=Math.min(distance,along);
 }
 return distance;
}
function stepPlane(s,p,dt,busy,distance){
 const r=lane(p.rwy),q=p.motion;let out;
 const advance=control=>advanceAircraft(q,control,dt);
 switch(p.phase){
  case 'final':
   advance({mode:'glideslope',threshold:r.threshold,slope:HEIGHT,speed:APPROACH,acceleration:1.2});
   if(!p.checked&&!p.clear&&q.x<r.threshold+2350){p.checked=true;sfoCue(s,p,'confirmLand');}
   if(q.x<=r.threshold+330&&(busy||p.clear!=='land')){
    startGoAround(s,p,busy?'occupied-runway':'no-landing-clearance');
    if(busy){s.conflicts++;s.score-=100;s.activeConflict=true;info(s,'Runway '+p.rwy+' still occupied on short final.',p.id,'alert');}
   }else if(q.x<=r.threshold){p.phase='rolling';info(s,'Touchdown runway '+p.rwy+'.',p.id);}
   break;
  case 'goaround':
   advance({mode:'straight',speed:78,acceleration:2,climb:9});
   if(q.x< -450){p.phase='departed';p.missedApproach=true;info(s,'Missed approach transferred to departure.',p.id);}
   break;
  case 'taxiIn':
   out=advance({mode:'ground',speed:q.perf.taxi,trafficDistance:distance});
   if(out.routeDone){p.phase='holding';sfoCue(s,p,'hold');}
   break;
  case 'turning':
   out=advance({mode:'ground',speed:9,trafficDistance:distance});
   if(out.routeDone){p.phase=p.clear==='takeoff'?'rolling':'lined';q.heading=Math.PI;q.spd=0;}
   break;
  case 'rolling':
   if(!p.arrival){
    advance({mode:'accelerate',speed:92,acceleration:q.perf.takeoffAccel,climbAbove:q.perf.rotation,climb:q.perf.climb});
    if(q.y>17)p.phase='airborne';
   }else{
    const exit=p.skipped?r.lateExit:r.exit;
    const target=Math.sqrt(TURN**2+2*q.perf.brake*Math.max(0,q.x-exit-9));
    out=advance({mode:'brake',speed:Math.min(q.spd,target),rate:q.perf.brake,waypoint:exit,waypointSpeed:TURN+.15});
    if(out.reachedWaypoint){p.phase='exiting';q.transferGroundSpeed=true;q.route=[[q.x-22,17],[q.x-43,52],[q.x-51,104]];}
    else if(q.x<=exit){
     if(!p.skipped)p.skipped=true;
     else{p.phase='runwaystop';q.stopMotion=true;info(s,'Aircraft stopped on runway '+p.rwy+'.',p.id,'alert');}
    }
   }
   break;
  case 'crossing':
   out=advance({mode:'ground',speed:q.perf.taxi,trafficDistance:distance});
   if(out.routeDone){
    p.phase='vacated';p.crossedRunway=p.crossingRunway;
    info(s,'Runway '+p.crossedRunway+' crossed and clear.',p.id);
    delete p.crossingRunway;
    resumeSurfacePlan(s,p);
   }
   break;
  case 'exiting':case 'vacated':case 'taxi':
   out=advance({mode:'ground',speed:q.perf.taxi,trafficDistance:distance});
   if(p.phase==='exiting'&&q.z>=CLEAR){
    p.phase='vacated';info(s,'Runway '+p.rwy+' vacated.',p.id);
    if(p.rwy==='28R')q.route=crossingRoute(p.skipped?r.lateExit:r.exit).slice(0,2);
    resumeSurfacePlan(s,p);
   }
   if(p.phase==='vacated'&&p.rwy==='28R'&&!p.crossedRunway&&out.routeDone){
    p.phase='holdingCross';info(s,'Holding short of runway 28L.',p.id);
   }
   if(p.phase==='taxi'&&out.routeDone){p.phase='parked';s.moved++;s.score+=100;info(s,'Ground has the aircraft.',p.id);}
   break;
  case 'airborne':case 'departed':
   if(p.missedApproach)advance({mode:'straight',speed:78,acceleration:2,climb:9});
   else if(!p.arrival)advance({mode:'straight',speed:q.spd,acceleration:0,climb:q.perf.climb});
   break;
 }
 resolveMotionTransitions(q);sync(p);
}
// Terminal outcome only for modeled low-altitude contact, not for a shared
// runway reservation. Approximate each airframe's near-fuselage footprint.
function runwayContact(planes,rwy){
 const r=lane(rwy),near=planes.filter(p=>reservation(p,rwy)&&p.motion.y<14);
 for(let i=0;i<near.length;i++)for(let j=i+1;j<near.length;j++){
  const a=near[i],b=near[j];
  if(Math.abs(a.y-b.y)>=8)continue;
  const [ax,az]=worldToLocal(r,[a.x,a.z]),[bx,bz]=worldToLocal(r,[b.x,b.z]);
  const along=Math.abs(ax-bx),across=Math.abs(az-bz);
  const length=(a.airframe==='widebody'?26:17)+(b.airframe==='widebody'?26:17);
  if(along/length*along/length+across/10*across/10<1)return [a.id,b.id];
 }
 return null;
}
export function sfoStep(s: Shift, dt: number){
 if(s.finished)return;
 s.t=Math.min(s.shiftDuration,s.t+dt);s.activeConflict=false;
 for(const seed of s.queue.filter(seed=>seed[2]<=s.t)){
  const p=plane(...seed);
  if(!p.arrival){
   const q=Object.values(s.planes).filter(o=>o.rwy===p.rwy&&['holding','lineupwait','taxiIn'].includes(o.phase));
   if(p.rwy.startsWith('01')){
    const r=lane(p.rwy);
    p.phase='taxiIn';
    p.motion.z=r.side*Math.max(180,...q.map(o=>Math.abs(o.motion.z)+100));
    p.motion.route=[[r.entry,100*r.side]];
    sync(p);
   }else if(q.length){p.motion.z=lane(p.rwy).side*(Math.max(...q.map(o=>Math.abs(o.motion.z)))+100);sync(p);}
  }
  s.planes[p.id]=p;
  if(p.phase!=='taxiIn')sfoCue(s,p,p.arrival?'visual':'hold');
 }
 s.queue=s.queue.filter(seed=>seed[2]>s.t);
 const ps=Object.values(s.planes).filter(p=>!p.operation||p.phase!=='parked'&&(p.phase!=='departed'||p.y<1500));
 for(const p of ps)if(p.phase==='lineupwait'&&lineupCanEnter(p,ps,lane(p.rwy))){
  p.phase='turning';p.motion.route=lineEntry(lane(p.rwy));
 }
 const context=ps.map((p): [Aircraft, boolean, number]=>[p,ps.some(o=>o!==p&&reservation(o,p.rwy)),trafficAhead(ps,p)]);
 for(const [p,busy,distance] of context)stepPlane(s,p,s.mode===BANK_MODE?Math.min(dt,s.t-p.due):dt,busy,distance);
 for(const rwy of (s.mode===BANK_MODE?['28L','28R','01L','01R']:['28L','28R'])){
  const airplanes=runwayContact(ps,rwy);
  if(airplanes){
   s.collision={rwy,airplanes};s.conflicts++;s.score=0;s.activeConflict=true;s.finished=true;
   info(s,'Runway collision on '+rwy+': '+airplanes.join(' and ')+'. Shift failed.',airplanes[0],'alert');
   return;
  }
 }
 if(s.t>=s.shiftDuration-1e-8||s.mode!==BANK_MODE&&!s.queue.length&&ps.every(p=>['parked','departed'].includes(p.phase))){
  s.finished=true;info(s,'Shift complete.');
 }
}
