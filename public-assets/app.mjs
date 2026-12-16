import {sfoScenarios,sfoFresh,sfoActivate,sfoCue,sfoParse,sfoClearance,sfoCommand,sfoStep,sfoAvailable,sfoOccupied} from './sfo.mjs';
import {SFO_VIEW} from './sfo-scenery.mjs';
import {RADIO_TEMPOS as tempos} from './radio-tempo.mjs';
import {fresh,step,event,pilotEvent,command,parse,available,labels,ARR,DEP,OPS,scenarios,blocksRunway,followChoices} from './sim.mjs';
import {cab,radar,inspectAircraft} from './views.mjs';
import {sfoLocalStart,sfoClockLabel} from './sfo-roster.mjs';
import {flightBoard,hasFlightStrip} from './flight-board.mjs';
import {controllerTransmission} from './controller-radio.mjs';
import {createTowerRadio} from './realtime.mjs';
import {bindSurfaceGestures} from './surface-gestures.mjs';
import {TOWER_ZOOM,RADAR_ZOOM,clampViewZoom,cabMullions} from './view-math.mjs';
const $=id=>document.getElementById(id);
const append=(elt,tag,cls,txt)=>{const x=document.createElement(tag);x.className=cls||'';if(txt!=null)x.textContent=txt;elt.append(x);return x};
const flight={UNITED:'B738 · DEPARTURE',JETBLUE:'A320 · ARRIVAL',DELTA:'BCS1 · DEPARTURE',AMERICAN:'A319 · ARRIVAL',AIRPORT:'OPS · FIELD VEHICLE'};
const phase={lineupwait:'LINE-UP CLEARED',holding:'HOLD SHORT',holdingCross:'HOLD SHORT · 28L',lined:'LINE UP',final:'ON FINAL',gate:'AT GATE',turning:'ENTERING RWY',rolling:'ON RUNWAY',exiting:'EXITING RWY',airborne:'AIRBORNE',vacated:'RWY VACATED',pushing:'PUSHBACK',ramp:'ON APRON',parked:'AT PARKING',taxi:'TAXIING',goaround:'GO-AROUND',departed:'HANDED OFF',crossing:'CROSSING',crossed:'CLEAR',stopped:'HELD',braking:'STOPPING',runwaystop:'STOPPED ON RWY',vehiclehold:'HOLD SHORT',taxicrosshold:'HOLD SHORT · CHARLIE',resequence:'RESEQUENCING'};
let s=fresh(), started=false, paused=false, sound=true, selected=null, unseen=0, displaySig='', pressed=false, txAllowed=false, last=performance.now(), accumulator=0, lastHUD=-1;
const missions={...scenarios,...sfoScenarios};
const sfoStarts={sfoPacific:sfoLocalStart('sfoPacific'),sfoBay:sfoLocalStart('sfoBay')};
let sfoPractice=true;
const isSfo=()=>s.airport==='SFO',makeShift=key=>sfoScenarios[key]?sfoFresh(key,{practice:sfoPractice,start:sfoStarts[key]}):fresh(key);
const controls=p=>isSfo()?sfoAvailable(p):available(p);
const cam={pan:.22,tilt:0,zoom:1,trackZoom:1.55,tags:false,tracking:false};
const scopeView={zoom:1,dx:0,dy:0};
let glModule=null,world3d=null,model3d=null;
const get3d=()=>glModule??=import('./tower-3d.mjs').catch(()=>null);
const getSfoWorld=async()=>{
 const api=await get3d();
 if(api&&isSfo()&&!world3d){$('cab3d').hidden=false;world3d=api.createSfo3D($('cab3d'));}
};
const tagNodes=new Map();
const frameSvg=$('window-frame'),mullionGroup=frameSvg.querySelector('g');
const mullionNodes=Array.from({length:10},()=>mullionGroup.appendChild(document.createElementNS('http://www.w3.org/2000/svg','polygon')));
function renderPanes(view){
 if(!view?.w||!view.h)return;
 const viewBox='0 0 '+view.w+' '+view.h;
 if(frameSvg.getAttribute('viewBox')!==viewBox)frameSvg.setAttribute('viewBox',viewBox);
 const posts=cabMullions(view);
 for(let i=0;i<mullionNodes.length;i++){
  const coords=posts[i]?.map(p=>p.map(n=>n.toFixed(2)).join(',')).join(' ')||'';
  if(mullionNodes[i].getAttribute('points')!==coords)mullionNodes[i].setAttribute('points',coords);
 }
}
let lastPaint=0;
function renderScene(now){
 const interval=world3d?.ready&&isSfo()?(!started||paused?93:40):0;
 if(now-lastPaint<interval)return;
 lastPaint=now;
 const use=!!(isSfo()&&world3d?.ready&&world3d.render(s,cam.pan,cam.tracking?cam.trackZoom:cam.zoom,cam.tracking?selected:null,cam.tilt));
 $('cab3d').classList.toggle('ready',use);$('tags3d').hidden=!use;
 if(!use){renderPanes(cab($('cab'),s,selected,cam));return;}
 renderPanes(world3d.paneCamera());
 for(const [id,node] of tagNodes)if(!s.planes[id]){node.remove();tagNodes.delete(id);}
 for(const p of Object.values(s.planes)){
  if(!tagNodes.has(p.id))tagNodes.set(p.id,append($('tags3d'),'span','tag3d',p.id));
  const node=tagNodes.get(p.id);
  const xy=(cam.tags||p.id===selected)&&!['departed','parked'].includes(p.phase)?world3d.tag(p):null;
  node.hidden=!xy;
  if(xy){node.style.left=xy[0]+'%';node.style.top=xy[1]+'%';node.classList.toggle('selected',p.id===selected);}
 }
}
let micMode='off',captionTimer=0, captionOn=false, mission='evening';
function audioButton(retry=false){
 const b=$('audio');
 b.dataset.resume=retry?'true':'false';
 b.textContent=retry?'Resume audio':sound?'Audio on':'Audio off';
 b.setAttribute('aria-pressed',String(sound&&!retry));
}
function showRadioTiming(t){
 const val=ms=>(ms/1000).toFixed(2)+' s';
 $('radio-timing').textContent='Last readback '+val(t.totalMs)+' · transcription '+val(t.transcribeMs)+' · after final '+val(t.postFinalMs);
}
const radio=createTowerRadio({onTiming:showRadioTiming,onVoiceSource(source,reason){
 if(reason==='audio_needs_tap'){
  if(sound){audioButton(true);$('pilotVoice').textContent='Tap Resume audio to hear the radio.';}
  return;
 }
 audioButton();
 if(reason==='refresh_tower'){$('pilotVoice').textContent='Refresh the tower to restore radio audio.';return;}
 $('pilotVoice').textContent=source==='openai'?'Radio voices: OpenAI':'OpenAI radio unavailable ('+reason+')';
}, onAvailability(available,capable){$('pilotVoice').textContent=available?'Radio voices: OpenAI ready':'OpenAI radio unavailable';if(started&&!paused&&!s.finished)$('ptt').disabled=!(available&&capable);},onMicState(state){micMode=state;micLabel('idle');$('micstatus').textContent=state==='armed'?'Hold Space and speak.':state==='arming'?'Waiting for microphone access…':'Enable the mic to use voice.';},onStatus(state,detail){const p=$('ptt');p.dataset.live=['ready','listening'].includes(state);$('radioSignal').classList.toggle('tx',state==='listening');$('radioSignal').lastChild.textContent=state==='listening'?' TX':' RX';micLabel(state);
 $('micstatus').textContent=detail||({listening:'Release to send your clearance.',processing:'Checking your transmission…',idle:'Speak the full callsign, then your instructions.'})[state]||'';
},predictReadback:previewVoiceCue,onTranscript(tx){if(!txAllowed||paused||!started||s.finished)return;txAllowed=false;transmit(tx);}});
function micLabel(state){
 const p=$('ptt');p.querySelector('span').textContent=state==='listening'?'Transmitting':state==='processing'?'Receiving':micMode==='armed'?'Hold to transmit':micMode==='arming'?'Enabling mic…':'Enable mic';
 p.querySelector('kbd').hidden=micMode!=='armed';
}
function showCaption(e){
 if(!captionOn||!['request','clearance','alert','advisory'].includes(e.kind))return;
 const c=$('caption');c.hidden=false;c.classList.toggle('alert',e.kind==='alert');
 $('caption-source').textContent=e.kind==='alert'?'TOWER ALERT':(e.id||'118.700 · TOWER');
 $('caption-line').textContent=e.text;
 clearTimeout(captionTimer);captionTimer=setTimeout(()=>{c.hidden=true;},Math.max(3800,Math.min(7800,e.text.length*61)));
}
function toggleLog(force){const l=$('communications'),open=force??l.hidden;l.hidden=!open;$('log-toggle').setAttribute('aria-pressed',String(open));if(open)$('log').scrollTop=$('log').scrollHeight;}
function toggleDesk(){
 if(!started||s.finished)return;
 const hidden=document.body.classList.toggle('desk-off');
 const desk=document.querySelector('.desk');
 if(desk.contains(document.activeElement)||document.querySelector('.radio').contains(document.activeElement))$('pause').focus();
 desk.inert=hidden;document.querySelector('.radio').inert=hidden;
 if(hidden)toggleLog(false);
}
async function fullscreen(){
 try{
  if(document.fullscreenElement)await document.exitFullscreen();
  else if($('game').requestFullscreen)await $('game').requestFullscreen();
  else $('fullscreen').title='Fullscreen is not available in this browser.';
 }catch{}
}
function updateBearing(){ $('bearing').textContent=String((360+Math.round(cam.pan*180/Math.PI))%360).padStart(3,'0')+'°'; }
const clock=t=>Math.floor(t/60).toString().padStart(2,'0')+':'+Math.floor(t%60).toString().padStart(2,'0');
function displayRadio(e){
 const l=$('log'),row=append(l,'div','logrow '+e.kind);
 append(row,'time','',clock(e.t));
 const msg=append(row,'span','log-message');
 const keyed=e.kind==='tx'&&/^(YOU|TOWER) · /.exec(e.text);
 const speaker=e.radio?e.id:keyed?keyed[1]==='YOU'?'You':'Tower':'Sim';
 append(msg,'strong','log-speaker',speaker);
 msg.append(document.createTextNode(' · '+(keyed?e.text.slice(keyed[0].length):e.text)));
 showCaption(e);
 if(l.children.length>65)l.firstChild.remove();l.scrollTop=l.scrollHeight;
}
function voicePayload(e){return {id:e.id,radio:e.radio,...(e.rwy?{rwy:e.rwy}:{}),...(e.cause?{cause:e.cause}:{})};}
function previewVoiceCue(tx){
 if(!sound||!txAllowed||paused||!started||s.finished)return null;
 // Avoid launching on incidental whitespace/chopped keywords. Leave complex
 // unsupported partials alone. This simulation clone cannot touch live state.
 const c=(isSfo()?sfoParse:parse)(tx,s.planes);
 if(c.error)return null;
 const copy=structuredClone({...s,events:[]});
 const result=isSfo()?(c.actions?sfoClearance(copy,c.id,c.actions):sfoCommand(copy,c.id,c.action,c.destination)):
  command(copy,c.id,c.action,c.destination,c.then);
 const e=copy.events.find(e=>e.radio&&e.id===c.id&&e.kind==='clearance');
 return !result.error&&e?voicePayload(e):null;
}
function say(e){
 if(!sound)return;
 const shift=s;
 radio.say(voicePayload(e),()=>{if(s===shift&&started&&!paused)displayRadio(e);},{measure:e.kind==='clearance'||e.radio==='again'});
}
function transmit(tx){
 event(s,'tx','YOU · '+tx);
 const c=(isSfo()?sfoParse:parse)(tx,s.planes);
 if(c.error){event(s,'advisory',c.error,c.id);if(c.id){if(isSfo())sfoCue(s,s.planes[c.id],'again');else pilotEvent(s,c.id,'again');}update();return;}
 if(isSfo()&&c.actions){
  const result=sfoClearance(s,c.id,c.actions);
  if(result.error)event(s,'advisory',result.error,c.id);
  selected=c.id;update();return;
 }
 issue(c.id,c.action,false,c.destination,c.then);
}
function issue(id,a,log=true,destination,then){
 if(!started||paused||s.finished)return;
 if(log){
  const tx=controllerTransmission(s.planes[id],a,destination);
  if(tx){
   event(s,'tx','TOWER · '+tx.text,id);
   if(sound){
    radio.unlock();
    const shift=s,at=s.t;
    // Queue on the same channel before command() emits the pilot readback.
    radio.say(tx.cue,()=>{if(s===shift&&started&&!paused)showCaption({kind:'clearance',id:'TOWER',text:tx.text,t:at});});
   }
  }
 }
 const o=(isSfo()?sfoCommand:command)(s,id,a,destination,then);
 if(o.error)event(s,'advisory',o.error,id);
 selected=id;
 update();
}
function update(){
 while(unseen<s.events.length){
  const e=s.events[unseen++];
  if(e.radio)say(e);
  else displayRadio(e);
 }
 if(selected&&!hasFlightStrip(s.planes[selected])){
  selected=null;cam.tracking=false;
 }
 const leads=selected&&!isSfo()?followChoices(s,selected):[];
 const changed=Object.values(s.planes).map(x=>[x.id,x.phase,x.clear,x.follow,x.groundHandoff,x.phase==='rolling'&&x.kind==='landing'?controls(x).join(','):''].join(':')).join('|')+'|'+selected+'|'+started+'|'+paused+'|'+leads.join(',');
 if(displaySig!==changed){
  displaySig=changed;
  const strips=$('strips'),board=flightBoard(s);strips.replaceChildren();
  $('board-date').textContent=s.practice?'PRACTICE · '+sfoClockLabel(s.clockStart)+'–'+sfoClockLabel(s.clockStart+s.shiftDuration)+' LOCAL':s.scheduleDate?'DEC 16 · PST':'';
  for(const [kind,title] of [['arrival','Arrivals'],['departure','Departures'],['vehicle','Ground']]){
   if(kind==='vehicle'&&!board[kind].length)continue;
   const group=append(strips,'section','strip-group');
   group.dataset.kind=kind;append(group,'h3','strip-heading',title);
   for(const p of board[kind]){
    const active=!!s.planes[p.id],b=append(group,'button','strip');b.type='button';
    b.setAttribute('aria-pressed',selected===p.id);b.dataset.done=['parked','crossed'].includes(p.phase);b.dataset.kind=kind;
    b.dataset.queued=!active;b.disabled=!active;b.onclick=()=>{if(active){selected=p.id;update();}};
    const label=!active?'Scheduled':p.phase==='final'&&p.clear==='land'?'Land cleared':phase[p.phase]||p.phase;
    const [carrier,flightNo]=p.id.split(' ');
    const callsign=(({UNITED:'UAL',SINGAPORE:'SIA',JETBLUE:'JBU',DELTA:'DAL',AMERICAN:'AAL',AIRPORT:'OPS'})[carrier]||carrier)+flightNo;
    const type=p.type||flight[carrier]?.split(' · ')[0]||'';
    const route=kind==='arrival'?p.from:p.to;
    const runway=p.rwy||'27';
    const state=label==='Land cleared'?'LAND':!active?'SCH':({final:'FIN',holding:'HOLD',holdingCross:'HOLD',lineupwait:'LUW',lined:'LUW',gate:'GATE',turning:'ENTR',rolling:p.kind==='landing'?'ROLL':'T/O',exiting:'EXIT',airborne:'AIR',vacated:'CLR',pushing:'PUSH',ramp:'RAMP',parked:'PARK',taxi:'TAXI',goaround:'G/A',crossing:'XING',crossed:'CLR',stopped:'STOP',braking:'BRAK',runwaystop:'STOP',vehiclehold:'HOLD',taxicrosshold:'HOLD',resequence:'SEQ'})[p.phase]||'—';
    b.setAttribute('aria-label',[p.id,type,route,p.scheduledLocal,'runway '+runway,label].filter(Boolean).join(', '));
    const idCell=append(b,'span','strip-cell strip-ident');
    append(idCell,'strong','',callsign);append(idCell,'small','',type);
    const tripCell=append(b,'span','strip-cell strip-trip');
    if(route)append(tripCell,'strong','',route);
    if(p.scheduledLocal){
     const time=append(tripCell,'time','strip-time',p.scheduledLocal);time.dateTime=p.scheduledLocal;
     time.title=s.practice?'Simulated check-in, SFO local time':'Scheduled SFO local time';
    }
    append(b,'span','strip-cell strip-runway',runway);
    const status=append(b,'span','strip-cell strip-state',state);status.title=label;status.dataset.state=state;
    if(p.follow&&p.phase==='final')append(b,'small','follow-note','Follow '+p.follow);
   }
   if(!board[kind].length)append(group,'p','strip-empty','None');
  }
  $('commands').replaceChildren();
  $('selectedlabel').textContent=selected?selected+' · click controls':'Select a strip for click controls';
  const ops=selected&&controls(s.planes[selected]).filter(a=>!(a==='land'&&s.planes[selected].clear==='land'));
  if(ops?.length)for(const a of ops){const b=append($('commands'),'button','',isSfo()&&a==='cross'?'Cross runway 28L':labels[a]);b.disabled=!started||paused;b.onclick=()=>issue(selected,a);}
  for(const lead of leads){
   const acts=s.planes[selected].clear==='land'?['follow']:['follow','followLand'];
   for(const a of acts){
    const b=append($('commands'),'button','',a==='follow'?'Follow '+lead:'Follow '+lead+' & clear to land');
    b.disabled=!started||paused;b.onclick=()=>issue(selected,a,true,lead);
   }
  }
  if(started&&selected&&selected!==OPS&&!s.finished){
   const b=append($('commands'),'button','','Inspect 3D');b.onclick=()=>openInspect(s.planes[selected]);
  }
  if(selected&&!ops?.length&&!leads.length)append($('commands'),'span','unit','No clearance available');
  $('trafficcount').textContent=Object.values(s.planes).filter(p=>!['parked','crossed'].includes(p.phase)).length+' ACTIVE';
 }
 if(lastHUD!==Math.floor(s.t)){
  const left=isSfo()&&sfoOccupied(s,'28L'),right=isSfo()&&sfoOccupied(s,'28R');
  const occupied=isSfo()?left||right:Object.values(s.planes).some(blocksRunway);
  $('runwayread').textContent=isSfo()?'28L '+(left?'BUSY':'CLR')+' / 28R '+(right?'BUSY':'CLR'):'RWY 27 · '+(s.activeConflict?'CONFLICT':occupied?'OCCUPIED':'CLEAR');
  $('runwaylamp').className=s.activeConflict?'conflict':occupied?'occupied':'';
  lastHUD=Math.floor(s.t);const secs=(s.clockStart??(18*60+42)*60)+s.t;$('viewclock').textContent=String(Math.floor(secs/3600)%24).padStart(2,'0')+':'+clock(secs%3600)+' LOCAL';
  $('moves').textContent=String(s.moved).padStart(2,'0');$('alerts').textContent=String(s.conflicts).padStart(2,'0');$('alerts').classList.toggle('alert',s.conflicts>0);
 }
 if(s.finished&&!$('debrief').open){
  radio.disarm();radio.silence();clearTimeout(captionTimer);$('caption').hidden=true;$('ptt').disabled=true;$('pause').disabled=true;
  const root=$('summary');root.replaceChildren();
  $('debrief').querySelector('h2').textContent=s.collision?'Shift failed: runway collision':'Frequency closed';
  if(s.practice)append(root,'p','','60-minute practice · '+s.total+' scheduled aircraft');
  append(root,'p','',s.moved+' movements completed · '+s.conflicts+' conflicts · '+Math.max(0,s.score)+' points');
  const alerts=s.events.filter(e=>e.kind==='alert'||e.kind==='advisory').slice(-5);
  if(alerts.length){const ul=append(root,'ul');for(const e of alerts)append(ul,'li','',clock(e.t)+' · '+e.text);}
  else append(root,'p','','No separation alerts were recorded. Try a different sequence on the next shift.');
  $('debrief').showModal();
 }
}
function selectMission(key){
 if(started||!missions[key])return;
 mission=key;s=makeShift(mission);lastHUD=-1;displaySig='';centerView();resetScope();if(isSfo())void getSfoWorld().then(()=>{displaySig='';update();});
 document.querySelector('.placard strong').textContent=isSfo()?'SAN FRANCISCO':'BROOKHAVEN';
 document.querySelector('.placard span').textContent=isSfo()?'TOWER / RWY 28L · 28R':'TOWER / RWY 27';
 document.querySelector('.placard').setAttribute('aria-label',isSfo()?'San Francisco tower, runways 28 left and right':'Brookhaven tower, runway 27');
 $('brief-airport').textContent=isSfo()?'SAN FRANCISCO INTERNATIONAL':'BROOKHAVEN FIELD';
 $('guide-station').textContent=isSfo()?'SAN FRANCISCO · SIMULATION':'BROOKHAVEN TOWER · 118.700';
 $('sfo-guide').hidden=!isSfo();$('brook-guide').hidden=isSfo();
 $('missiontitle').textContent=missions[key].title;
 $('missionbrief').textContent=missions[key].brief;
 $('shiftlabel').textContent=missions[key].title.toUpperCase();
 document.querySelectorAll('[data-mission]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mission===key)));
 updateSfoSession();
 update();
}
function updateSfoSession(){
 const enabled=!!sfoScenarios[mission];
 $('sfo-session').hidden=!enabled;
 if(!enabled)return;
 $('sfo-duration').value=sfoPractice?'hour':'short';
 $('sfo-start-time').value=sfoPractice?sfoStarts[mission]:sfoLocalStart(mission);
 $('sfo-start-time').disabled=$('sfo-random').disabled=!sfoPractice;
 $('sfo-time-note').textContent=sfoPractice?'Traffic is simulated for the selected hour.':'Original published roster with compressed timing.';
 if(sfoPractice)$('missionbrief').textContent=mission==='sfoPacific'?
  'Runway 28R arrivals and 28L departures. Run a full shift with rolling traffic.':
  'Sequence arrivals and departures on 28L, with some relief traffic on 28R.';
}
$('sfo-duration').onchange=e=>{sfoPractice=e.target.value==='hour';selectMission(mission);};
$('sfo-start-time').onchange=e=>{
 if(e.target.value){sfoStarts[mission]=e.target.value;selectMission(mission);}
};
$('sfo-random').onclick=()=>{
 const next=sfoClockLabel(Math.floor(Math.random()*1440)*60);
 sfoStarts[mission]=next===sfoStarts[mission]?sfoClockLabel((Number(next.slice(0,2))*60+Number(next.slice(3))+1)*60):next;
 selectMission(mission);
 $('sfo-time-note').textContent='Start randomized to '+sfoStarts[mission]+' SFO local.';
};
document.querySelectorAll('[data-mission]').forEach(b=>b.onclick=()=>selectMission(b.dataset.mission));
function activate(){
 radio.disarm();radio.silence();audioButton();if(sound)radio.unlock();
 s=makeShift(mission);started=true;paused=false;selected=null;unseen=0;displaySig='';lastHUD=-1;accumulator=0;txAllowed=false;
 $('log').replaceChildren();$('radio-timing').textContent='Readback timing appears here after a spoken clearance.';$('startscreen').hidden=true;document.body.classList.remove('preflight','desk-off');document.querySelector('.desk').inert=false;document.querySelector('.radio').inert=false;$('paused-banner').hidden=true;captionOn=true;toggleLog(false);$('pause').disabled=false;$('pause').textContent='Pause';$('ptt').disabled=!radio.supported;
 $('micstatus').textContent=radio.supported?'Enable the mic to use voice.':'OpenAI mic unavailable. Click controls still work.';
 if(isSfo())sfoActivate(s);
 else{
 event(s,'info','You have the tower. Runway 27 active. Ground can take arrivals after they clear.');
 pilotEvent(s,ARR,'visual');
 pilotEvent(s,DEP,'hold');
 if(mission==='sequence')pilotEvent(s,'AMERICAN 305','visual');
 if(mission==='field')pilotEvent(s,OPS,'requestCross');
 }
 update();$('start').blur();
}
$('start').onclick=activate;
$('restart').onclick=()=>{$('debrief').close();activate();};
$('choose-again').onclick=()=>{
 started=false;paused=false;captionOn=false;selected=null;unseen=0;radio.disarm();radio.silence();
 $('debrief').close();$('log').replaceChildren();$('startscreen').hidden=false;
 document.body.classList.remove('desk-off');document.body.classList.add('preflight');document.querySelector('.desk').inert=false;
 $('paused-banner').hidden=true;$('pause').disabled=true;$('ptt').disabled=true;toggleLog(false);selectMission(mission);
};
function stop(){if(!pressed)return;pressed=false;radio.stop(sound);}
function pause(v){if(!v&&sound)radio.unlock();paused=v;$('paused-banner').hidden=!v;if(v){txAllowed=false;pressed=false;radio.disarm();radio.silence();}$('pause').textContent=v?'Resume':'Pause';$('ptt').disabled=v||!started||!radio.supported;update();}
$('pause').onclick=()=>pause(!paused);
$('resume').onclick=()=>pause(false);
$('log-toggle').onclick=()=>toggleLog();
$('log-close').onclick=()=>toggleLog(false);
$('fullscreen').onclick=fullscreen;
document.addEventListener('fullscreenchange',()=>{$('fullscreen').setAttribute('aria-label',document.fullscreenElement?'Exit fullscreen':'Enter fullscreen');});
let inspectPose=null,inspectHeading=.93,inspectTilt=.22,inspectWasPaused=false,inspectionReady=false,inspectDrag=null;
const inspector=$('aircraft-inspector'),inspectGL=$('inspect-webgl'),inspectFlat=$('inspect-canvas');
function paintInspect(){
 if(!inspector.open||!inspectPose)return;
 if(inspectionReady&&model3d?.orbit(inspectHeading,inspectTilt))return;
 if(!inspectFlat.hidden)inspectAircraft(inspectFlat,inspectPose,inspectHeading);
}
async function openInspect(p){
 inspectPose=p;inspectHeading=.93;inspectTilt=.22;inspectionReady=false;inspectWasPaused=paused;if(!paused)pause(true);
 $('inspect-title').textContent=p.id;$('inspect-detail').textContent=p.strip||flight[p.id.split(' ')[0]]||'';
 inspectGL.hidden=false;inspectGL.classList.remove('ready');inspectFlat.hidden=false;
 inspector.showModal();paintInspect();
 const api=await get3d();if(!api||!inspector.open||p!==inspectPose)return;
 model3d??=api.createAircraftInspector(inspectGL);
 const ok=await model3d.show?.(p,inspectHeading);
 if(!inspector.open||p!==inspectPose)return;
 inspectionReady=!!ok;
 if(ok){inspectFlat.hidden=true;inspectGL.classList.add('ready');paintInspect();}
}
$('inspect-left').onclick=()=>{inspectHeading-=.36;paintInspect();};
$('inspect-right').onclick=()=>{inspectHeading+=.36;paintInspect();};
inspectGL.onpointerdown=e=>{
 if(!inspectionReady)return;inspectDrag=[e.clientX,e.clientY,inspectHeading,inspectTilt];inspectGL.setPointerCapture(e.pointerId);
};
inspectGL.onpointermove=e=>{
 if(!inspectDrag)return;
 inspectHeading=inspectDrag[2]-(e.clientX-inspectDrag[0])*.012;
 inspectTilt=Math.min(1.24,Math.max(-.08,inspectDrag[3]+(e.clientY-inspectDrag[1])*.008));paintInspect();
};
inspectGL.onpointerup=inspectGL.onpointercancel=inspectGL.onlostpointercapture=()=>{inspectDrag=null;};
$('inspect-close').onclick=()=>inspector.close();
inspector.addEventListener('close',()=>{inspectPose=null;inspectionReady=false;inspectDrag=null;if(started&&!inspectWasPaused&&!s.finished)pause(false);});
window.addEventListener('resize',()=>{if(inspector.open)paintInspect();});
let wasPaused=false;
$('help').onclick=()=>{wasPaused=paused;if(started&&!paused)pause(true);$('guide').showModal();};
$('guide').querySelector('.close').onclick=()=>$('guide').close();
$('guide').addEventListener('close',()=>{if(started&&!wasPaused&&!s.finished)pause(false);});
$('debrief').addEventListener('cancel',e=>e.preventDefault());
let tempoIndex=0;
try{const saved=Number(localStorage.getItem('short-final-radio-tempo-v2'));if(tempos.includes(saved))tempoIndex=tempos.indexOf(saved);}catch{}
function updateTempo(){
 const n=tempos[tempoIndex],button=$('tempo');radio.setTempo(n);
 button.textContent=n+'×';button.setAttribute('aria-label','Pilot speech speed: '+n+'×. Tap to change.');
}
$('tempo').onclick=()=>{
 tempoIndex=(tempoIndex+1)%tempos.length;updateTempo();
 try{localStorage.setItem('short-final-radio-tempo-v2',String(tempos[tempoIndex]));}catch{}
};
updateTempo();
$('audio').onclick=()=>{
 if(sound&&$('audio').dataset.resume==='true'){radio.unlock();return;}
 sound=!sound;audioButton();
 if(sound)radio.unlock();else{radio.silence();$('pilotVoice').textContent='Radio muted.';}
};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&started&&!paused&&sound)radio.unlock();});
function start(){
 if(!started||paused||s.finished||pressed)return;
 if(sound)radio.unlock();
 if(!radio.armed){void radio.arm();return;}
 if(radio.start(sound)){pressed=true;txAllowed=true;}
}
$('ptt').onpointerdown=e=>{e.preventDefault();if(e.button===0){$('ptt').setPointerCapture(e.pointerId);start();}};
$('ptt').onpointerup=stop;$('ptt').onpointercancel=()=>{txAllowed=false;pressed=false;radio.abort();};$('ptt').onlostpointercapture=stop;
window.addEventListener('keydown',e=>{if(inspector.open||$('guide').open||$('debrief').open||e.metaKey||e.ctrlKey||e.altKey||/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName||''))return; if(e.code==='Space'&&started&&!paused){e.preventDefault();if(!e.repeat)start();}else if(!e.repeat&&e.code==='KeyF'){e.preventDefault();void fullscreen();}else if(!e.repeat&&e.code==='KeyD'){toggleDesk();}else if(!e.repeat&&e.code==='KeyR'){centerView();}else if(!e.repeat&&e.code==='KeyT'){trackSelected();}else if(!e.repeat&&e.code==='KeyG'){cam.tags=!cam.tags;}else if(!e.repeat&&e.code==='Escape'&&started&&!s.finished&&!document.fullscreenElement){pause(!paused);}});
window.addEventListener('keyup',e=>{if(e.code==='Space'&&pressed){e.preventDefault();stop();}});
window.addEventListener('blur',()=>{if(!pressed)return;txAllowed=false;pressed=false;radio.abort();});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&started&&!paused&&!s.finished)pause(true);});
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const cabZoomKey=()=>cam.tracking?'trackZoom':'zoom';
function changeCabZoom(scale){const key=cabZoomKey();cam[key]=clampViewZoom(cam[key]*scale,TOWER_ZOOM);}
const wheelPixels=(e,elt)=>e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?elt.clientHeight:1);
$('cab').addEventListener('wheel',e=>{
 if(!e.deltaY||e.metaKey)return;
 e.preventDefault();
 changeCabZoom(Math.exp(-clamp(wheelPixels(e,$('cab')),-200,200)*.003));
},{passive:false});
function centerView(){cam.tracking=false;cam.pan=isSfo()?($('cab').clientWidth<580?.89:SFO_VIEW.pan):.22;cam.zoom=isSfo()?SFO_VIEW.zoom:1;cam.tilt=0;updateBearing();}
function trackSelected(){
 if(!started||!selected||!world3d?.ready||!isSfo())return;
 cam.tracking=!cam.tracking;
 if(cam.tracking)cam.trackZoom=Math.max(cam.zoom,1.55);
}
bindSurfaceGestures($('cab'),{
 pan(dx,dy){
  if(!dx&&!dy)return;
  cam.tracking=false;
  const sensitivity=400*Math.max(1,cam.zoom);
  const a=cam.pan-dx/sensitivity;
  cam.pan=isSfo()?Math.atan2(Math.sin(a),Math.cos(a)):clamp(a,-.8,.8);
  cam.tilt=clamp(cam.tilt+dy/sensitivity,-.42,.30);updateBearing();
 },
 pinch(scale){changeCabZoom(scale);}
});
const scope=$('radar');
function resetScope(){Object.assign(scopeView,{zoom:1,dx:0,dy:0});}
function limitScope(){
 const m=.25+scopeView.zoom*.5;
 scopeView.dx=clamp(scopeView.dx,-m,m);scopeView.dy=clamp(scopeView.dy,-m,m);
}
function zoomScope(scale,x=0,y=0){
 const zoom=clampViewZoom(scopeView.zoom*scale,RADAR_ZOOM), ratio=zoom/scopeView.zoom;
 scopeView.dx=x+(scopeView.dx-x)*ratio;
 scopeView.dy=y+(scopeView.dy-y)*ratio;
 scopeView.zoom=zoom;limitScope();
}
scope.addEventListener('wheel',e=>{
 if(!e.deltaY||e.metaKey)return;
 e.preventDefault();
 const b=scope.getBoundingClientRect();if(!b.width||!b.height)return;
 zoomScope(Math.exp(-clamp(wheelPixels(e,scope),-200,200)*.003),(e.clientX-b.left)/b.width-.5,(e.clientY-b.top)/b.height-.5);
},{passive:false});
bindSurfaceGestures(scope,{
 pan(dx,dy){
  if(!scope.clientWidth||!scope.clientHeight)return;
  scopeView.dx+=dx/scope.clientWidth;scopeView.dy+=dy/scope.clientHeight;limitScope();
 },
 pinch(scale,before,after){
  const b=scope.getBoundingClientRect();if(!b.width||!b.height)return;
  zoomScope(scale,(before.x-b.left)/b.width-.5,(before.y-b.top)/b.height-.5);
  scopeView.dx+=(after.x-before.x)/b.width;scopeView.dy+=(after.y-before.y)/b.height;limitScope();
 }
});
scope.ondblclick=resetScope;
scope.onkeydown=e=>{
 if(e.ctrlKey||e.metaKey||e.altKey)return;
 switch(e.key){
  case '+':case '=':zoomScope(1.2);break;
  case '-':zoomScope(1/1.2);break;
  case '0':resetScope();break;
  case 'ArrowLeft':scopeView.dx-=.08;break;
  case 'ArrowRight':scopeView.dx+=.08;break;
  case 'ArrowUp':scopeView.dy-=.08;break;
  case 'ArrowDown':scopeView.dy+=.08;break;
  default:return;
 }
 e.preventDefault();limitScope();
};
function frame(now){
 const dt=Math.min(.12,(now-last)/1000);last=now;
 if(started&&!paused&&!s.finished){accumulator+=dt;while(accumulator>=.05){(isSfo()?sfoStep:step)(s,.05);accumulator-=.05;}}
 update();renderScene(now);radar($('radar'),s,selected,scopeView);
 requestAnimationFrame(frame);
}
updateBearing();
requestAnimationFrame(frame);
