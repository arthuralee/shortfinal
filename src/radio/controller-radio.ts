import {sayCall} from './radio-performance.ts';
import {pilotFleet} from './pilot-radio.ts';
import {sfoFleet} from '../game/sfo-roster.ts';

// Speak the existing, fixed game clearance text; never synthesize caller-supplied text.
export const instruction={land:'wind two six zero at eight, runway two seven, cleared to land',continue:'continue approach, runway two seven',takeoff:'wind two six zero at eight, runway two seven, cleared for takeoff',lineup:'runway two seven, line up and wait',around:'go around',cross:'cross runway two seven at Charlie',hold:'hold short of runway two seven',holdpos:'hold position',resume:'resume taxi',exitBravo:'exit at Bravo',exitDelta:'exit at Delta',taxi:'taxi',push:'pushback approved',handoff:'contact departure one two four point seven',handoffGround:'contact ground one two one point seven',northTaxi:'taxi to North Parking via Alpha, cross runway two seven at Charlie'};
const controllerRunway=r=>r==='28L'?'two eight left':'two eight right';
export function sfoInstruction(p,a){
 return ({land:'runway '+controllerRunway(p.rwy)+', cleared to land',continue:'continue approach, runway '+controllerRunway(p.rwy),around:'go around',
 lineup:'runway '+controllerRunway(p.rwy)+', line up and wait',takeoff:'runway '+controllerRunway(p.rwy)+', cleared for takeoff',
 hold:'hold short of runway '+controllerRunway(p.rwy),cross:'cross runway two eight left',handoff:'contact NorCal Departure',handoffGround:'contact ground'})[a];
}

const towerSfoActions=['land','continue','around','lineup','takeoff','hold','cross','handoff','handoffGround'];
const isSfoId=id=>Object.hasOwn(sfoFleet,id);
export function controllerCue(payload){
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||
  Object.keys(payload).some(k=>!['station','id','action','rwy','lead','taxiTo'].includes(k)))return null;
 const {station,id,action,rwy,lead,taxiTo}=payload;
 if(station!=='tower'||!pilotFleet.includes(id)||typeof action!=='string')return null;
 let line;
 if(isSfoId(id)){
  if(!['28L','28R'].includes(rwy)||!towerSfoActions.includes(action)||lead!==undefined||taxiTo!==undefined)return null;
  if(action==='cross'&&rwy!=='28R')return null;
  line=sfoInstruction({rwy},action);
 }else{
  if(rwy!==undefined||action!=='taxi'&&taxiTo!==undefined)return null;
  if(action==='follow'||action==='followLand'){
   if(!['JETBLUE 217','AMERICAN 305'].includes(id)||!['JETBLUE 217','AMERICAN 305'].includes(lead)||lead===id)return null;
   line='follow '+sayCall(lead)+(action==='followLand'?', runway two seven, cleared to land':'');
  }else{
   if(lead!==undefined||!Object.hasOwn(instruction,action))return null;
   line=instruction[action];
   if(action==='taxi'){
    if(taxiTo==='park')line='taxi to parking via Alpha';
    else if(taxiTo==='hold')line='taxi to runway two seven via Alpha, hold short of runway two seven';
    else return null;
   }
  }
 }
 return {station,id,text:sayCall(id)+', '+line+'.',direction:'Clear, clipped controller cadence. Keep the callsign attached to the clearance. Separate the clauses lightly without inserting dead air.'};
}
export function controllerTransmission(p,action,lead){
 const sfo=isSfoId(p.id);
 const cue={station:'tower',id:p.id,action,
  ...(sfo?{rwy:p.rwy}:{}),
  ...(lead!==undefined?{lead}:{}),
  ...(action==='taxi'?{taxiTo:p.phase==='vacated'||p.previous==='vacated'||p.goal==='park'?'park':'hold'}:{})};
 const line=controllerCue(cue);
 return line?{cue,text:line.text}:null;
}
