import { session } from './session/registry.ts';
import { createShiftHost } from './session/shift-host.ts';
import { defaultMission } from './scenarios/missions.ts';
import type { CommandIntent } from './simulation/types.ts';
import { controllerIntentTransmission } from './radio/controller-transmission.ts';
import { byId as $, requiredElement } from './ui/dom.ts';
import { createFlightPanel } from './ui/flight-panel.ts';
import { hasFlightStrip } from './ui/flight-board.ts';
import { createTowerView } from './ui/tower-view.ts';
import { bindInspector } from './ui/inspection.ts';
import { bindRadio } from './ui/radio-panel.ts';
import { bindWorkstation } from './ui/workstation.ts';
import { bindShiftSetup } from './ui/shift-setup.ts';
import { createHud, debrief } from './ui/hud.ts';

let host = createShiftHost(session(defaultMission.id));
let controller = host.connect('tower', 'local');
let selected: string | null = null;
const current = () => host;
const hud = createHud();
const view = createTowerView(current, () => selected);
const openInspect = bindInspector(current, pause);
const radio = bindRadio(current, transmit);
const controls = bindWorkstation(current, view, radio, pause);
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
    onIssue: issue,
    onInspect: openInspect,
  },
);

const shiftSetup = bindShiftSetup({
  canChoose: () => !host.started,
  onChoose(id) {
    host = createShiftHost(session(id));
    void view.prepare();
    update();
  },
  onModelFailure: view.fallback,
});

function transmit(transcript: string) {
  const result = controller.send({ transcript });
  if (result.id && result.parsed && !result.parsed.error) selected = result.id;
  update();
  if (result.dialogue && result.id) radio.dialogue(result.id, result.dialogue);
}
function issue(id: string, intent: CommandIntent) {
  const aircraft = host.view.planes[id];
  if (!aircraft || !host.started || host.paused || host.view.finished) return;
  const tx = controllerIntentTransmission(aircraft, intent, host.mission);
  const result = controller.send({ id, intent });
  if (!result.error && tx) radio.controller(tx.cue, id, tx.text);
  selected = id;
  update();
}
function update() {
  const { view: s, started, paused } = host;
  radio.update();
  if (selected && !hasFlightStrip(s.planes[selected])) {
    selected = null;
    view.untrack();
  }
  renderFlightPanel(s, { selected, started, paused, tower: host });
  hud(host);
  if (s.finished && !$<HTMLDialogElement>('debrief').open)
    debrief(host, radio.finish);
}

function activate() {
  host = createShiftHost(session(host.mission.id));
  controller = host.connect('tower', 'local');
  selected = null;
  $('summary').replaceChildren();
  host.start();
  radio.activate();
  controls.setSimulationSpeed(1);
  $('startscreen').hidden = true;
  document.body.classList.remove('preflight', 'desk-off');
  requiredElement('.desk').inert = false;
  requiredElement('.radio').inert = false;
  $('paused-banner').hidden = true;
  $<HTMLButtonElement>('pause').disabled = false;
  $<HTMLButtonElement>('pause').textContent = 'Pause';
  update();
  $<HTMLButtonElement>('start').blur();
}
$<HTMLButtonElement>('start').onclick = activate;
$('restart').onclick = () => {
  $<HTMLDialogElement>('debrief').close();
  activate();
};

$('choose-again').onclick = () => {
  selected = null;
  radio.reset();
  $('summary').replaceChildren();
  $<HTMLDialogElement>('debrief').close();
  host = createShiftHost(session(host.mission.id));
  $('startscreen').hidden = false;
  document.body.classList.remove('desk-off');
  document.body.classList.add('preflight');
  requiredElement('.desk').inert = false;
  $('paused-banner').hidden = true;
  $<HTMLButtonElement>('pause').disabled = true;
  $<HTMLButtonElement>('ptt').disabled = true;
  shiftSetup.choose();
};

function pause(v: boolean) {
  if (!host.started || host.view.finished) return;
  host.pause(v);
  radio.pause(v);
  $('paused-banner').hidden = !v;
  $<HTMLButtonElement>('pause').textContent = v ? 'Resume' : 'Pause';
  update();
}
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.12, (now - last) / 1000);
  last = now;
  host.advance(dt * controls.speed);
  update();
  view.paint(now);
  requestAnimationFrame(frame);
}
shiftSetup.choose();
requestAnimationFrame(frame);
