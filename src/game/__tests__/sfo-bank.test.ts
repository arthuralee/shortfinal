import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import hashes from '../../../scripts/sfo-fleet/sha256.json' with {type:'json'};
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sfoFresh,sfoStep,sfoCommand,sfoParse,SFO_RUNWAYS,sfoOccupied} from '../sfo.ts';
import {BANK_MODE,bankModels,bankFlights,bankAssets} from '../sfo-bank.ts';
import {authorizeCue} from '../../server/voice.ts';
import {sayCall} from '../../radio/radio-performance.ts';
import {sfoInstruction} from '../../radio/controller-radio.ts';
import hour from '../data/sfo-busy-hour.json' with {type:'json'};

function until(s,t){
 while(s.t<t&&!s.finished)sfoStep(s,Math.min(.25,t-s.t));
}

test('every observed operation enters at the correct local second, with no automatic clearances',()=>{
 const s=sfoFresh(BANK_MODE);
 assert.equal(s.clockStart,16*3600+57*60);
 assert.equal(s.clockStart+s.shiftDuration,18*3600+180);
 assert.equal(s.scheduleDate,hour.date);
 assert.equal(s.schedule.length,76);
 for(const row of s.schedule){
  const f=hour.operations.find(o=>o.operation===row.operation);
  assert.deepEqual([row.rwy,row.type,row.flight,row.arrival,row.second,row.arrival?row.from:row.to],
   [f.runway,f.type,f.flight,f.arrival,f.second,f.remote]);
  assert.equal(s.clockStart+row.due,f.second-(f.arrival?12038/64:90));
  until(s,row.due);
  const p=s.planes[row.id];
  if(p.arrival){
   const {start:[x,z],end:[a,b]}=SFO_RUNWAYS[p.rwy];
   assert(Math.abs(p.motion.x-(Math.hypot(a-x,b-z)-340)-12038)<1e-7);
   assert(s.events.some(e=>e.id===p.id&&e.radio==='visual'&&e.t===row.due));
  }
  assert.equal(p.clear,null);
 }
 until(s,s.shiftDuration);
 assert.equal(s.moved,0);
 assert.equal(s.events.filter(e=>e.radio==='goAround').length,41);
 assert.equal(Object.keys(s.planes).length,76);
});

test('all 76 controller and pilot slots, with distinct suffixes and assigned directions',()=>{
 const s=sfoFresh(BANK_MODE);
 const planes=Object.fromEntries(s.schedule.map(f=>[f.id,{...f,phase:f.arrival?'final':'holding'}]));
 for(const row of s.schedule){
  const {id,rwy}=row,action=row.arrival?'land':'takeoff';
  const tx=authorizeCue({scenario:BANK_MODE,station:'tower',id,action,rwy});
  assert(tx&&authorizeCue({scenario:BANK_MODE,id,radio:row.arrival?'visual':'hold',rwy}));
  for(const wrong of ['01L','01R','28L','28R'].filter(r=>r!==rwy)){
   assert.equal(authorizeCue({station:'tower',scenario:BANK_MODE,id,action,rwy:wrong}),null);
   assert.equal(authorizeCue({scenario:BANK_MODE,id,radio:row.arrival?'visual':'hold',rwy:wrong}),null);
  }
  assert.deepEqual(sfoParse(sayCall(id)+' '+sfoInstruction(row,action),planes),{id,action});
 }
 assert(sfoParse('United 751J runway 01R cleared for takeoff',planes).error);
 assert.equal(sfoParse('UAL751J runway 01L cleared for takeoff',planes).id,'UAL 751J');
});

test('both 01 directions taxi to a stop, line up, roll, climb and transfer',()=>{
 for(const id of ['SAS 936','UAL 751J']){
  const s=sfoFresh(BANK_MODE);
  const due=s.schedule.find(f=>f.id===id).due;
  until(s,due);
  const p=s.planes[id],start=[p.x,p.z];
  assert.equal(p.phase,'taxiIn');
  assert(sfoCommand(s,id,'takeoff').error);
  until(s,due+20);
  assert.equal(p.phase,'holding');
  assert(Math.hypot(p.x-start[0],p.z-start[1])>79);
  assert(sfoCommand(s,id,'hold').text);
  assert(sfoCommand(s,id,'lineup').text);
  until(s,due+45);
  assert.equal(p.phase,'lined');
  assert.equal(p.motion.z,0);
  assert(sfoOccupied(s,p.rwy));
  const z=p.z;
  assert(sfoCommand(s,id,'takeoff').text);
  until(s,due+75);
  assert.equal(p.phase,'airborne');
  assert(p.z<z-700);
  assert(sfoCommand(s,id,'handoff').text);
  assert.equal(s.moved,1);
 }
});

test('all 76 assignments and all 36 self-contained models match the reviewed fleet',()=>{
 const models=bankModels(bankAssets);
 assert.equal(models.length,36);
 const digest=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
 assert.equal(digest('src/game/data/sfo-bank-assets.json'),hashes['sfo-bank-assets.candidate.json']);
 for(const name of models){
  const path='public/models/'+name+'.glb';
  assert.equal(digest(path),hashes[path]);
 }
});

test('asset coverage rejects missing flights, incorrect types, paint and geometry collisions',()=>{
 const manifest=Object.fromEntries(bankFlights.map(({strip:f})=>[f.flight,{type:f.type,paint:'test',model:f.type}]));
 assert.equal(bankModels(manifest).length,22);
 const a=manifest.UAL1243;
 for(const replacement of [null,{...a,type:'B739'},{...a,paint:''},{...a,paint:'other'},{...a,variant:'other'},{...a,model:'../bad'}])
  assert.equal(bankModels({...manifest,UAL1243:replacement}),null);
 assert.equal(bankModels({}),null);
});

test('an 01 departure and a crossing of 28L cannot take conflicting clearances',()=>{
 const s=sfoFresh(BANK_MODE);
 until(s,100);
 const arrival='ACA 743',departure='SAS 936';
 assert(sfoCommand(s,arrival,'land').text);
 until(s,234);
 assert.match(sfoCommand(s,departure,'takeoff').error,/intersecting/);
 until(s,385);
 assert.equal(s.planes[arrival].phase,'holdingCross');
 const alternate=structuredClone(s);
 assert(sfoCommand(s,departure,'takeoff').text);
 assert(sfoCommand(s,arrival,'cross','28L').error);
 assert(sfoCommand(alternate,arrival,'cross','28L').text);
 assert(sfoCommand(alternate,departure,'takeoff').error);
 until(alternate,410);
 assert.equal(alternate.planes[arrival].crossedRunway,'28L');
 assert(sfoCommand(alternate,departure,'takeoff').text);
});

test('full shift with prompt clearances services all departures and keeps late arrivals playable',()=>{
 const s=sfoFresh(BANK_MODE);
 while(!s.finished){
  for(const p of Object.values(s.planes)){
   const action={final:'land',holding:'takeoff',vacated:'handoffGround',airborne:'handoff',goaround:'handoff'}[p.phase];
   if(action&&!(p.phase==='final'&&p.clear))sfoCommand(s,p.id,action);
  }
  for(let i=0;i<10;i++)sfoStep(s,.05);
 }
 assert(!s.collision);
 assert(s.moved>=74);
 assert(Object.values(s.planes).every(p=>p.arrival||p.phase==='departed'));
 assert.equal(s.planes['FFT 4157'].phase,'parked');
 assert.equal(s.planes['UAL 1243'].phase,'parked');
});
