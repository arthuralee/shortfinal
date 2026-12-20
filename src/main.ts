import type { Aircraft, ShiftEvent } from './game/types.ts';
import type { RadioCue } from './radio/types.ts';
import { session } from './game/session.ts';
import { defaultMission } from './game/missions.ts';
import { event } from './game/sim.ts';
import { cab, radar, inspectAircraft } from './render/views.ts';
import { append, byId as $ } from './ui/dom.ts';
import { hasFlightStrip } from './game/flight-board.ts';
import { aircraftDescription, createFlightPanel } from './ui/flight-panel.ts';
import { bindShiftSetup } from './ui/shift-setup.ts';
import { controllerTransmission } from './radio/controller-radio.ts';
import { createTowerRadio } from './radio/realtime.ts';
import { bindSurfaceGestures } from './ui/surface-gestures.ts';
import {
  TOWER_ZOOM,
  RADAR_ZOOM,
  clampViewZoom,
  cabMullions,
  cabSill,
} from './render/view-math.ts';
let tower = session(defaultMission.id);
let s = tower.fresh(),
  started = false,
  paused = false,
  simulationSpeed = 1,
  sound = true,
  selected = null,
  unseen = 0,
  pressed = false,
  txAllowed = false,
  last = performance.now(),
  accumulator = 0,
  lastHUD = -1;
const cam = {
  pan: 0.22,
  tilt: 0,
  zoom: 1,
  trackZoom: 1.55,
  tags: false,
  tracking: false,
};
const scopeView = { zoom: 1, dx: 0, dy: 0 };
type GraphicsModule = typeof import('./render/tower-3d.ts');
let glModule: Promise<GraphicsModule | null> | null = null;
type TowerWorld = ReturnType<GraphicsModule['createTower3D']>;
const airportWorlds = new Map<string, TowerWorld>();
let world3d: TowerWorld | null = null;
let model3d: ReturnType<GraphicsModule['createAircraftInspector']> | null =
  null;
const get3d = () =>
  (glModule ??= import('./render/tower-3d.ts').catch(() => null));
const getTowerWorld = async () => {
  const api = await get3d();
  if (!api) return;
  const canvas = $<HTMLCanvasElement>('cab3d');
  const { airport, fleet } = tower.mission;
  if (
    !Object.values(fleet).every(
      (flight) => flight.appearance || flight.legacyModel,
    )
  ) {
    world3d = null;
    canvas.hidden = true;
    return;
  }
  if (!airportWorlds.has(airport.code))
    airportWorlds.set(airport.code, api.createTower3D(canvas, airport));
  world3d = airportWorlds.get(airport.code);
  canvas.hidden = !world3d.ready;
};
const tagNodes = new Map();
const frameSvg = $('window-frame'),
  mullionGroup = frameSvg.querySelector('g');
const mullionNodes = Array.from({ length: 10 }, () =>
  mullionGroup.appendChild(
    document.createElementNS('http://www.w3.org/2000/svg', 'polygon'),
  ),
);
const deskShell = document.querySelector<HTMLElement>('.desk-shell');
const viewport = $<HTMLDivElement>('viewport');
let sillTop = 0;
let sillRise = 0;
const sillObserver = new ResizeObserver(() => {
  sillRise = -deskShell.offsetTop;
  sillTop = deskShell.parentElement.offsetTop - sillRise - viewport.offsetTop;
});
sillObserver.observe(deskShell);
sillObserver.observe(viewport);

function renderPanes(view) {
  if (!view?.w || !view.h) return;
  const viewBox = '0 0 ' + view.w + ' ' + view.h;
  if (frameSvg.getAttribute('viewBox') !== viewBox)
    frameSvg.setAttribute('viewBox', viewBox);
  const posts = cabMullions(view);
  for (let i = 0; i < mullionNodes.length; i++) {
    const coords =
      posts[i]?.map((p) => p.map((n) => n.toFixed(2)).join(',')).join(' ') ||
      '';
    if (mullionNodes[i].getAttribute('points') !== coords)
      mullionNodes[i].setAttribute('points', coords);
  }
  if (sillRise > 0) {
    const edge = cabSill(posts, view.w, sillTop, sillRise)
      .map(([x, y]) => `${x.toFixed(2)}px ${y.toFixed(2)}px`)
      .join(', ');
    if (deskShell.style.getPropertyValue('--sill-edge') !== edge)
      deskShell.style.setProperty('--sill-edge', edge);
  }
}
let lastPaint = 0;
function renderScene(now) {
  const interval = world3d?.ready ? (!started || paused ? 93 : 40) : 0;
  if (now - lastPaint < interval) return;
  lastPaint = now;
  const use = !!(
    world3d?.ready &&
    world3d.render(
      s,
      cam.pan,
      cam.tracking ? cam.trackZoom : cam.zoom,
      cam.tracking ? selected : null,
      cam.tilt,
    )
  );
  $<HTMLCanvasElement>('cab3d').classList.toggle('ready', use);
  $('tags3d').hidden = !use;
  if (!use || !world3d?.ready) {
    renderPanes(
      cab($<HTMLCanvasElement>('cab'), s, selected, cam, tower.mission),
    );
    return;
  }
  renderPanes(world3d.paneCamera());
  for (const [id, node] of tagNodes)
    if (!s.planes[id]) {
      node.remove();
      tagNodes.delete(id);
    }
  for (const p of Object.values(s.planes)) {
    if (!tagNodes.has(p.id))
      tagNodes.set(
        p.id,
        append($('tags3d'), 'span', 'tag3d', p.callsign ?? p.id),
      );
    const node = tagNodes.get(p.id);
    const xy =
      (cam.tags || p.id === selected) &&
      !['departed', 'parked'].includes(p.phase)
        ? world3d.tag(p)
        : null;
    node.hidden = !xy;
    if (xy) {
      node.style.left = xy[0] + '%';
      node.style.top = xy[1] + '%';
      node.classList.toggle('selected', p.id === selected);
    }
  }
}
let micMode = 'off',
  captionTimer: ReturnType<typeof setTimeout> | number = 0,
  spokenCaption: ShiftEvent | null = null,
  captionOn = false;
function audioButton(retry = false) {
  const b = $('audio');
  b.dataset.resume = retry ? 'true' : 'false';
  b.textContent = retry ? 'Resume audio' : sound ? 'Audio on' : 'Audio off';
  b.setAttribute('aria-pressed', String(sound && !retry));
}
function showRadioTiming(t) {
  const val = (ms) => (ms / 1000).toFixed(2) + ' s';
  const timing = $('radio-timing');
  timing.textContent =
    'Last readback ' +
    val(t.totalMs) +
    ' · transcription ' +
    val(t.transcribeMs) +
    ' · after final ' +
    val(t.postFinalMs);
  timing.hidden = false;
}
function logRadioError(text: string) {
  displayRadio({ kind: 'radio-error', text, t: s.t });
}
const radio = createTowerRadio({
  onTiming: showRadioTiming,
  onVoiceSource(source, reason) {
    if (reason === 'audio_needs_tap') {
      if (sound) {
        audioButton(true);
        logRadioError('Tap Resume audio to hear the radio.');
      }
      return;
    }
    audioButton();
    if (source === 'unavailable' && reason !== 'missing_key')
      logRadioError('OpenAI radio unavailable (' + reason + ').');
  },
  onAvailability(available, capable, reason) {
    const status = $('radio-availability');
    status.hidden = available && capable;
    status.textContent = !available
      ? 'OpenAI radio unavailable (' + reason + '). Click controls still work.'
      : capable
        ? ''
        : 'This browser does not support microphone recording.';
    if (started && !paused && !s.finished)
      $<HTMLButtonElement>('ptt').disabled = !(available && capable);
  },
  onMicState(state) {
    micMode = state;
    updateMicControl('idle');
  },
  onStatus(state, detail) {
    updateMicControl(state);
    if (state === 'error' && detail) logRadioError(detail);
  },
  predictReadback: previewVoiceCue,
  onTranscript(tx) {
    if (!txAllowed || paused || !started || s.finished) return;
    txAllowed = false;
    transmit(tx);
  },
});
function updateMicControl(state) {
  const p = $<HTMLButtonElement>('ptt');
  const transmitting = state === 'listening';
  p.dataset.live = String(transmitting);
  const signal = $('radioSignal');
  signal.classList.toggle('tx', transmitting);
  signal.lastChild.textContent = transmitting ? ' TX' : ' RX';
  p.querySelector('span').textContent = transmitting
    ? 'Transmitting'
    : state === 'processing'
      ? 'Receiving'
      : micMode === 'armed'
        ? 'Hold to transmit'
        : micMode === 'arming'
          ? 'Enabling mic…'
          : 'Enable mic';
  p.querySelector('kbd').hidden = micMode !== 'armed';
}
function hideCaption() {
  clearTimeout(captionTimer);
  spokenCaption = null;
  $('caption').hidden = true;
}
function showCaption(source: string, text: string, alert = false) {
  clearTimeout(captionTimer);
  const c = $('caption');
  c.hidden = false;
  c.classList.toggle('alert', alert);
  $('caption-source').textContent = source;
  $('caption-line').textContent = text;
}
function showNotice(e: ShiftEvent) {
  const alert = e.kind === 'alert';
  if (!captionOn || spokenCaption || (!alert && e.kind !== 'advisory')) return;
  showCaption(alert ? 'TOWER ALERT' : 'SIM', e.text, alert);
  captionTimer = setTimeout(
    hideCaption,
    Math.max(3800, Math.min(7800, e.text.length * 61)),
  );
}
function toggleLog(force?: boolean) {
  const l = $('communications'),
    open = force ?? l.hidden;
  l.hidden = !open;
  $('log-toggle').setAttribute('aria-expanded', String(open));
  if (open) $('log').scrollTop = $('log').scrollHeight;
}
function toggleDesk() {
  if (!started || s.finished) return;
  const hidden = document.body.classList.toggle('desk-off');
  const desk = document.querySelector<HTMLElement>('.desk');
  if (
    desk.contains(document.activeElement) ||
    document
      .querySelector<HTMLElement>('.radio')
      .contains(document.activeElement)
  )
    $<HTMLButtonElement>('pause').focus();
  desk.inert = hidden;
  document.querySelector<HTMLElement>('.radio').inert = hidden;
  if (hidden) toggleLog(false);
}
async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if ($('game').requestFullscreen) await $('game').requestFullscreen();
    else $('fullscreen').title = 'Fullscreen is not available in this browser.';
  } catch {}
}
function updateBearing() {
  $('bearing').textContent =
    String((360 + Math.round((cam.pan * 180) / Math.PI)) % 360).padStart(
      3,
      '0',
    ) + '°';
}
const clock = (t) =>
  Math.floor(t / 60)
    .toString()
    .padStart(2, '0') +
  ':' +
  Math.floor(t % 60)
    .toString()
    .padStart(2, '0');
function displayRadio(e: ShiftEvent) {
  const l = $('log');
  const atEnd = l.scrollHeight - l.scrollTop - l.clientHeight < 2;
  const row = append(l, 'div', 'logrow ' + e.kind);
  append(row, 'time', '', clock(e.t));
  const msg = append(row, 'span', 'log-message');
  const keyed = e.kind === 'tx' && /^(YOU|TOWER) · /.exec(e.text);
  const speaker = e.radio
    ? (tower.mission.fleet[e.id]?.callsign ?? e.id)
    : keyed
      ? keyed[1] === 'YOU'
        ? 'You'
        : 'Tower'
      : e.kind === 'radio-error'
        ? 'Radio'
        : 'Sim';
  append(msg, 'strong', 'log-speaker', speaker);
  msg.append(
    document.createTextNode(
      ' · ' + (keyed ? e.text.slice(keyed[0].length) : e.text),
    ),
  );
  if (l.children.length > 65) l.firstChild.remove();
  if (atEnd) l.scrollTop = l.scrollHeight;
}
function voicePayload(e: ShiftEvent) {
  return {
    scenario: s.mode,
    id: e.id,
    radio: e.radio,
    ...(e.rwy ? { rwy: e.rwy } : {}),
    ...(e.holdRunway ? { holdRunway: e.holdRunway } : {}),
    ...(e.cause ? { cause: e.cause } : {}),
  };
}
function previewVoiceCue(tx) {
  if (!sound || !txAllowed || paused || !started || s.finished) return null;
  // Avoid launching on incidental whitespace/chopped keywords. Leave complex
  // unsupported partials alone. This simulation clone cannot touch live state.
  const c = tower.parse(tx, s.planes);
  if (c.error) return null;
  const copy = structuredClone({ ...s, events: [] });
  const result = c.actions
    ? tower.clearance(copy, c.id, c.actions)
    : tower.command(copy, c.id, c.action, c.destination);
  const e = copy.events.find(
    (e) => e.radio && e.id === c.id && e.kind === 'clearance',
  );
  return !result.error && e ? voicePayload(e) : null;
}
function playRadio(cue: RadioCue, e: ShiftEvent, measure = false) {
  const shift = s;
  let logged = false;
  return radio.say(
    cue,
    (audible, replyText) => {
      if (s !== shift || !started || paused) return;
      if (replyText) e.text = replyText;
      if (!audible) {
        if (replyText && !logged) {
          displayRadio(e);
          logged = true;
          if (captionOn && !spokenCaption) {
            showCaption(tower.mission.fleet[e.id]?.callsign ?? e.id, e.text);
            captionTimer = setTimeout(hideCaption, 3800);
          }
        }
        if (spokenCaption === e) hideCaption();
        return;
      }
      if (!sound) return;
      if (!logged) {
        displayRadio(e);
        logged = true;
      }
      spokenCaption = e;
      if (captionOn)
        showCaption(
          e.radio ? (tower.mission.fleet[e.id]?.callsign ?? e.id) : 'TOWER',
          e.radio ? e.text : e.text.slice('TOWER · '.length),
        );
    },
    { measure },
  );
}
function transmit(tx) {
  event(s, 'tx', 'YOU · ' + tx);
  const c = tower.parse(tx, s.planes);
  if (c.error) {
    const id = c.dialogue ? tower.addressedPilot(tx, s.planes) : c.id;
    const situation = tower.pilotSituation(s.planes[id]);
    if (c.dialogue && situation) {
      playRadio(
        {
          scenario: s.mode,
          id,
          dialogue: { transmission: tx, situation, textOnly: !sound },
        },
        { kind: 'reply', radio: 'dialogue', id, t: s.t, text: '' },
        sound,
      );
    } else {
      event(s, 'advisory', c.error, id);
      if (c.id && situation) tower.radioCue(s, s.planes[c.id], 'again');
    }
    update();
    return;
  }
  if (c.actions) {
    const result = tower.clearance(s, c.id, c.actions);
    if (result.error) event(s, 'advisory', result.error, c.id);
    selected = c.id;
    update();
    return;
  }
  issue(c.id, c.action, false, c.destination);
}
function issue(id: string, a: string, log = true, destination?: string) {
  if (!started || paused || s.finished) return;
  if (log) {
    const tx = controllerTransmission(s.planes[id], a, destination, s.mode);
    if (tx) {
      const e = { kind: 'tx', text: 'TOWER · ' + tx.text, id, t: s.t };
      if (sound) radio.unlock();
      // Queue the tower call before command() emits the pilot readback.
      if (!sound || !playRadio(tx.cue, e)) displayRadio(e);
    }
  }
  const o = tower.command(s, id, a, destination);
  if (o.error) event(s, 'advisory', o.error, id);
  selected = id;
  update();
}
function update() {
  while (unseen < s.events.length) {
    const e = s.events[unseen++];
    if (e.radio) {
      if (sound)
        playRadio(
          voicePayload(e),
          e,
          e.kind === 'clearance' || e.radio === 'again',
        );
    } else {
      displayRadio(e);
      showNotice(e);
    }
  }
  if (selected && !hasFlightStrip(s.planes[selected])) {
    selected = null;
    cam.tracking = false;
  }
  renderFlightPanel(s, { selected, started, paused });
  if (lastHUD !== Math.floor(s.t)) {
    const { active, airport } = tower.mission;
    const busy = active.filter((r) => tower.occupied(s, r)),
      occupied = busy.length > 0;
    const axes = [...new Set(active.map((r) => airport.directions[r].axis))];
    $('runwayread').textContent =
      active.length > 2
        ? occupied
          ? 'BUSY ' + busy.join(' ')
          : axes.join(' / ') + ' CLEAR'
        : active
            .map((r) => r + ' ' + (busy.includes(r) ? 'BUSY' : 'CLR'))
            .join(' / ');
    $('runwaylamp').className = s.activeConflict
      ? 'conflict'
      : occupied
        ? 'occupied'
        : '';
    lastHUD = Math.floor(s.t);
    const day = 24 * 3600;
    const timestamp = (s.clockStart ?? (18 * 60 + 42) * 60) + s.t;
    const secs = ((timestamp % day) + day) % day;
    $('viewclock').textContent =
      String(Math.floor(secs / 3600) % 24).padStart(2, '0') +
      ':' +
      clock(secs % 3600) +
      ' LOCAL';
    $('moves').textContent = String(s.moved).padStart(2, '0');
    $('alerts').textContent = String(s.conflicts).padStart(2, '0');
    $('alerts').classList.toggle('alert', s.conflicts > 0);
  }
  if (s.finished && !$<HTMLDialogElement>('debrief').open) {
    radio.disarm();
    radio.silence();
    hideCaption();
    $<HTMLButtonElement>('ptt').disabled = true;
    $<HTMLButtonElement>('pause').disabled = true;
    const root = $('summary');
    root.replaceChildren();
    $<HTMLDialogElement>('debrief').querySelector('h2').textContent =
      s.separationFailure
        ? 'Shift failed: loss of separation'
        : 'Frequency closed';
    if (tower.mission.summary) append(root, 'p', '', tower.mission.summary);
    append(
      root,
      'p',
      '',
      s.moved +
        ' movements completed · ' +
        s.conflicts +
        ' conflicts · ' +
        Math.max(0, s.score) +
        ' points',
    );
    const alerts = s.events
      .filter((e) => e.kind === 'alert' || e.kind === 'advisory')
      .slice(-5);
    if (alerts.length) {
      const ul = append(root, 'ul');
      for (const e of alerts) append(ul, 'li', '', clock(e.t) + ' · ' + e.text);
    } else
      append(
        root,
        'p',
        '',
        'No separation alerts were recorded. Try a different sequence on the next shift.',
      );
    $<HTMLDialogElement>('debrief').showModal();
  }
}
const renderFlightPanel = createFlightPanel(
  {
    strips: $('strips'),
    commands: $('commands'),
    selectedLabel: $('selectedlabel'),
    boardDate: $('board-date'),
    trafficCount: $('trafficcount'),
  },
  {
    onSelect(id) {
      selected = id;
      update();
    },
    onIssue(id, action, lead) {
      issue(id, action, true, lead);
    },
    onInspect: openInspect,
  },
);

const shiftSetup = bindShiftSetup({
  canChoose: () => !started,
  onChoose(shift) {
    world3d = null;
    tower = session(shift.mode);
    s = shift;
    lastHUD = -1;
    centerView();
    resetScope();
    void getTowerWorld();
    update();
  },
});

function activate() {
  radio.disarm();
  radio.silence();
  audioButton();
  if (sound) radio.unlock();
  s = shiftSetup.createShift();
  started = true;
  paused = false;
  setSimulationSpeed(1);
  selected = null;
  unseen = 0;
  lastHUD = -1;
  accumulator = 0;
  txAllowed = false;
  $('log').replaceChildren();
  $('radio-timing').hidden = true;
  $('startscreen').hidden = true;
  document.body.classList.remove('preflight', 'desk-off');
  document.querySelector<HTMLElement>('.desk').inert = false;
  document.querySelector<HTMLElement>('.radio').inert = false;
  $('paused-banner').hidden = true;
  captionOn = true;
  toggleLog(false);
  $<HTMLButtonElement>('pause').disabled = false;
  $<HTMLButtonElement>('pause').textContent = 'Pause';
  $<HTMLButtonElement>('ptt').disabled = !radio.supported;
  tower.activate(s);
  update();
  $<HTMLButtonElement>('start').blur();
}
$<HTMLButtonElement>('start').onclick = activate;
$('restart').onclick = () => {
  $<HTMLDialogElement>('debrief').close();
  activate();
};
$('choose-again').onclick = () => {
  started = false;
  paused = false;
  captionOn = false;
  selected = null;
  unseen = 0;
  radio.disarm();
  radio.silence();
  $<HTMLDialogElement>('debrief').close();
  $('log').replaceChildren();
  $('startscreen').hidden = false;
  document.body.classList.remove('desk-off');
  document.body.classList.add('preflight');
  document.querySelector<HTMLElement>('.desk').inert = false;
  $('paused-banner').hidden = true;
  $<HTMLButtonElement>('pause').disabled = true;
  $<HTMLButtonElement>('ptt').disabled = true;
  toggleLog(false);
  shiftSetup.choose();
};
function stop() {
  if (!pressed) return;
  pressed = false;
  radio.stop(sound);
}
function pause(v) {
  if (!v && sound) radio.unlock();
  paused = v;
  $('paused-banner').hidden = !v;
  if (v) {
    txAllowed = false;
    pressed = false;
    radio.disarm();
    radio.silence();
  }
  $<HTMLButtonElement>('pause').textContent = v ? 'Resume' : 'Pause';
  $<HTMLButtonElement>('ptt').disabled = v || !started || !radio.supported;
  update();
}
$<HTMLButtonElement>('pause').onclick = () => pause(!paused);
$('resume').onclick = () => pause(false);
const speedControls = $('simulation-speed');
const speedButtons =
  speedControls.querySelectorAll<HTMLButtonElement>('button');
function setSimulationSpeed(speed: number) {
  simulationSpeed = speed;
  for (const button of speedButtons)
    button.setAttribute(
      'aria-pressed',
      String(Number(button.dataset.speed) === speed),
    );
}
for (const button of speedButtons) {
  button.onclick = (e) => {
    const speed = Number(button.dataset.speed);
    setSimulationSpeed(simulationSpeed === speed ? 1 : speed);
    if (e.detail) button.blur();
  };
}
$('log-toggle').onclick = (e) => {
  toggleLog();
  if (e.detail) $('log-toggle').blur();
};
$('fullscreen').onclick = fullscreen;
document.addEventListener('fullscreenchange', () => {
  $('fullscreen').setAttribute(
    'aria-label',
    document.fullscreenElement ? 'Exit fullscreen' : 'Enter fullscreen',
  );
});
let inspectPose: Aircraft | null = null,
  inspectHeading = 0.93,
  inspectTilt = 0.22,
  inspectWasPaused = false,
  inspectionReady = false,
  inspectDrag = null;
const inspector = $<HTMLDialogElement>('aircraft-inspector'),
  inspectGL = $<HTMLCanvasElement>('inspect-webgl'),
  inspectFlat = $<HTMLCanvasElement>('inspect-canvas');
function paintInspect() {
  if (!inspector.open || !inspectPose) return;
  if (
    inspectionReady &&
    model3d?.ready &&
    model3d.orbit(inspectHeading, inspectTilt)
  )
    return;
  if (!inspectFlat.hidden)
    inspectAircraft(inspectFlat, inspectPose, inspectHeading);
}
async function openInspect(p: Aircraft) {
  inspectPose = p;
  inspectHeading = 0.93;
  inspectTilt = 0.22;
  inspectionReady = false;
  inspectWasPaused = paused;
  if (!paused) pause(true);
  $('inspect-title').textContent = p.callsign ?? p.id;
  $('inspect-detail').textContent = aircraftDescription(p);
  inspectGL.hidden = false;
  inspectGL.classList.remove('ready');
  inspectFlat.hidden = false;
  inspector.showModal();
  paintInspect();
  const api = await get3d();
  if (!api || !inspector.open || p !== inspectPose) return;
  model3d ??= api.createAircraftInspector(inspectGL);
  const ok = model3d.ready && (await model3d.show(p, inspectHeading));
  if (!inspector.open || p !== inspectPose) return;
  inspectionReady = !!ok;
  if (ok) {
    inspectFlat.hidden = true;
    inspectGL.classList.add('ready');
    paintInspect();
  }
}
$('inspect-left').onclick = () => {
  inspectHeading -= 0.36;
  paintInspect();
};
$('inspect-right').onclick = () => {
  inspectHeading += 0.36;
  paintInspect();
};
inspectGL.onpointerdown = (e) => {
  if (!inspectionReady) return;
  inspectDrag = [e.clientX, e.clientY, inspectHeading, inspectTilt];
  inspectGL.setPointerCapture(e.pointerId);
};
inspectGL.onpointermove = (e) => {
  if (!inspectDrag) return;
  inspectHeading = inspectDrag[2] - (e.clientX - inspectDrag[0]) * 0.012;
  inspectTilt = Math.min(
    1.24,
    Math.max(-0.08, inspectDrag[3] + (e.clientY - inspectDrag[1]) * 0.008),
  );
  paintInspect();
};
inspectGL.onpointerup =
  inspectGL.onpointercancel =
  inspectGL.onlostpointercapture =
    () => {
      inspectDrag = null;
    };
$('inspect-close').onclick = () => inspector.close();
inspector.addEventListener('close', () => {
  inspectPose = null;
  inspectionReady = false;
  inspectDrag = null;
  if (started && !inspectWasPaused && !s.finished) pause(false);
});
window.addEventListener('resize', () => {
  if (inspector.open) paintInspect();
});
let wasPaused = false;
$('help').onclick = () => {
  wasPaused = paused;
  if (started && !paused) pause(true);
  $<HTMLDialogElement>('guide').showModal();
};
$<HTMLDialogElement>('guide').querySelector<HTMLButtonElement>(
  '.close',
).onclick = () => $<HTMLDialogElement>('guide').close();
$<HTMLDialogElement>('guide').addEventListener('close', () => {
  if (started && !wasPaused && !s.finished) pause(false);
});
$<HTMLDialogElement>('debrief').addEventListener('cancel', (e) =>
  e.preventDefault(),
);
$('audio').onclick = () => {
  if (sound && $('audio').dataset.resume === 'true') {
    radio.unlock();
    return;
  }
  sound = !sound;
  audioButton();
  if (sound) radio.unlock();
  else radio.silence();
};
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && started && !paused && sound) radio.unlock();
});
function start() {
  if (!started || paused || s.finished || pressed) return;
  if (sound) radio.unlock();
  if (!radio.armed) {
    void radio.arm();
    return;
  }
  if (radio.start(sound)) {
    pressed = true;
    txAllowed = true;
  }
}
$<HTMLButtonElement>('ptt').onpointerdown = (e) => {
  e.preventDefault();
  if (e.button === 0) {
    $<HTMLButtonElement>('ptt').setPointerCapture(e.pointerId);
    start();
  }
};
$<HTMLButtonElement>('ptt').onpointerup = stop;
$<HTMLButtonElement>('ptt').onpointercancel = () => {
  txAllowed = false;
  pressed = false;
  radio.abort();
};
$<HTMLButtonElement>('ptt').onlostpointercapture = stop;
window.addEventListener('keydown', (e) => {
  if (
    inspector.open ||
    $<HTMLDialogElement>('guide').open ||
    $<HTMLDialogElement>('debrief').open ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    /INPUT|TEXTAREA|SELECT/.test(
      e.target instanceof HTMLElement ? e.target.tagName : '',
    )
  )
    return;
  if (
    e.code === 'Space' &&
    started &&
    !paused &&
    e.target !== $('log-toggle') &&
    e.target !== $('log') &&
    !speedControls.contains(document.activeElement)
  ) {
    e.preventDefault();
    if (!e.repeat) start();
  } else if (!e.repeat && e.code === 'KeyF') {
    e.preventDefault();
    void fullscreen();
  } else if (!e.repeat && e.code === 'KeyD') {
    toggleDesk();
  } else if (!e.repeat && e.code === 'KeyR') {
    centerView();
  } else if (!e.repeat && e.code === 'KeyT') {
    trackSelected();
  } else if (!e.repeat && e.code === 'KeyG') {
    cam.tags = !cam.tags;
  } else if (
    !e.repeat &&
    e.code === 'Escape' &&
    started &&
    !s.finished &&
    !document.fullscreenElement
  ) {
    pause(!paused);
  }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && pressed) {
    e.preventDefault();
    stop();
  }
});
window.addEventListener('blur', () => {
  if (!pressed) return;
  txAllowed = false;
  pressed = false;
  radio.abort();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && started && !paused && !s.finished) pause(true);
});
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const cabZoomKey = () => (cam.tracking ? 'trackZoom' : 'zoom');
function changeCabZoom(scale) {
  const key = cabZoomKey();
  cam[key] = clampViewZoom(cam[key] * scale, TOWER_ZOOM);
}
const wheelPixels = (e, elt) =>
  e.deltaY *
  (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? elt.clientHeight : 1);
$<HTMLCanvasElement>('cab').addEventListener(
  'wheel',
  (e) => {
    if (!e.deltaY || e.metaKey) return;
    e.preventDefault();
    changeCabZoom(
      Math.exp(
        -clamp(wheelPixels(e, $<HTMLCanvasElement>('cab')), -200, 200) * 0.003,
      ),
    );
  },
  { passive: false },
);
function centerView() {
  const view = tower.mission.airport.view;
  cam.tracking = false;
  cam.pan =
    $<HTMLCanvasElement>('cab').clientWidth < 580 ? view.mobilePan : view.pan;
  cam.zoom = view.zoom;
  cam.tilt = 0;
  updateBearing();
}
function trackSelected() {
  if (!started || !selected || !world3d?.ready) return;
  cam.tracking = !cam.tracking;
  if (cam.tracking) cam.trackZoom = Math.max(cam.zoom, 1.55);
}
bindSurfaceGestures($<HTMLCanvasElement>('cab'), {
  pan(dx, dy) {
    if (!dx && !dy) return;
    cam.tracking = false;
    const sensitivity = 400 * Math.max(1, cam.zoom);
    const a = cam.pan - dx / sensitivity;
    cam.pan = Math.atan2(Math.sin(a), Math.cos(a));
    cam.tilt = clamp(cam.tilt + dy / sensitivity, -0.42, 0.3);
    updateBearing();
  },
  pinch(scale) {
    changeCabZoom(scale);
  },
});
const scope = $<HTMLCanvasElement>('radar');
function resetScope() {
  Object.assign(scopeView, { zoom: 1, dx: 0, dy: 0 });
}
function limitScope() {
  const m = 0.25 + scopeView.zoom * 0.5;
  scopeView.dx = clamp(scopeView.dx, -m, m);
  scopeView.dy = clamp(scopeView.dy, -m, m);
}
function zoomScope(scale, x = 0, y = 0) {
  const zoom = clampViewZoom(scopeView.zoom * scale, RADAR_ZOOM),
    ratio = zoom / scopeView.zoom;
  scopeView.dx = x + (scopeView.dx - x) * ratio;
  scopeView.dy = y + (scopeView.dy - y) * ratio;
  scopeView.zoom = zoom;
  limitScope();
}
scope.addEventListener(
  'wheel',
  (e) => {
    if (!e.deltaY || e.metaKey) return;
    e.preventDefault();
    const b = scope.getBoundingClientRect();
    if (!b.width || !b.height) return;
    zoomScope(
      Math.exp(-clamp(wheelPixels(e, scope), -200, 200) * 0.003),
      (e.clientX - b.left) / b.width - 0.5,
      (e.clientY - b.top) / b.height - 0.5,
    );
  },
  { passive: false },
);
bindSurfaceGestures(scope, {
  pan(dx, dy) {
    if (!scope.clientWidth || !scope.clientHeight) return;
    scopeView.dx += dx / scope.clientWidth;
    scopeView.dy += dy / scope.clientHeight;
    limitScope();
  },
  pinch(scale, before, after) {
    const b = scope.getBoundingClientRect();
    if (!b.width || !b.height) return;
    zoomScope(
      scale,
      (before.x - b.left) / b.width - 0.5,
      (before.y - b.top) / b.height - 0.5,
    );
    scopeView.dx += (after.x - before.x) / b.width;
    scopeView.dy += (after.y - before.y) / b.height;
    limitScope();
  },
});
scope.ondblclick = resetScope;
scope.onkeydown = (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  switch (e.key) {
    case '+':
    case '=':
      zoomScope(1.2);
      break;
    case '-':
      zoomScope(1 / 1.2);
      break;
    case '0':
      resetScope();
      break;
    case 'ArrowLeft':
      scopeView.dx -= 0.08;
      break;
    case 'ArrowRight':
      scopeView.dx += 0.08;
      break;
    case 'ArrowUp':
      scopeView.dy -= 0.08;
      break;
    case 'ArrowDown':
      scopeView.dy += 0.08;
      break;
    default:
      return;
  }
  e.preventDefault();
  limitScope();
};
function frame(now) {
  const dt = Math.min(0.12, (now - last) / 1000);
  last = now;
  if (started && !paused && !s.finished) {
    accumulator += dt * simulationSpeed;
    while (accumulator >= 0.05) {
      tower.step(s, 0.05);
      accumulator -= 0.05;
    }
  }
  update();
  renderScene(now);
  radar($<HTMLCanvasElement>('radar'), s, selected, scopeView, tower.mission);
  requestAnimationFrame(frame);
}
shiftSetup.choose();
updateBearing();
requestAnimationFrame(frame);
