import { hasLivePosition } from './simulation/movement/snapshot.ts';
import { createShiftHost, type ShiftHost } from './session/shift-host.ts';
import { setScenery } from './render/scenery.ts';
import { frequencyOf } from './session/frequencies.ts';
import type { CommandIntent, Frequency } from './simulation/types.ts';
import { controllerIntentTransmission } from './radio/controller-transmission.ts';
import { byId as $, requiredElement } from './ui/dom.ts';
import { bindHints } from './ui/hint.ts';
import { createFlightPanel } from './ui/flight-panel.ts';
import { hasFlightStrip } from './ui/flight-board.ts';
import { createTowerView } from './ui/tower-view.ts';
import { bindPlaySessions } from './ui/play-sessions.ts';
import { bindRadio } from './ui/radio-panel.ts';
import { bindWorkstation } from './ui/workstation.ts';
import { bindShiftSetup } from './ui/shift-setup.ts';
import { bindEnvironment } from './ui/environment.ts';
import { createHud, debrief } from './ui/hud.ts';

let tower: Parameters<typeof createShiftHost>[0];
let host: ShiftHost | undefined;
let controllers: Partial<Record<Frequency, ReturnType<ShiftHost['connect']>>> =
  {};
let selected: string | null = null;
function current() {
  if (!host) throw new Error('No active shift');
  return host;
}
const hud = createHud();
function selectAircraft(id: string | null) {
  selected = id;
  if (!id) view.untrack();
  update();
}
const view = createTowerView(current, () => selected, selectAircraft);
const radio = bindRadio(() => host, transmit, update);
const sessions = bindPlaySessions(radio.fullLog);
const environment = bindEnvironment(radio);
const controls = bindWorkstation(() => host, view, radio, pause);
const updateHint = bindHints(current, () => selected);
const renderFlightPanel = createFlightPanel(
  {
    strips: $('strips'),
    menu: $('flight-actions'),
    commands: $('commands'),
    selectedLabel: $('selectedlabel'),
    trafficCount: $('trafficcount'),
  },
  {
    onSelect: selectAircraft,
    onIssue: issue,
    onPreview: view.previewTaxi,
  },
);

const shiftSetup = bindShiftSetup(async (entry, window, mode) => {
  radio.unlock();
  environment.unlock();
  const [{ loadShift }, config, scene] = await Promise.all([
    import('./session/load-shift.ts'),
    entry.load(),
    entry.scenery?.().catch(() => undefined),
  ]);
  setScenery(config.airport, scene);
  tower = loadShift(config, window);
  const weather = environment.prepare(tower.mission);
  host = createShiftHost(
    tower,
    mode,
    radio.audibleRadio,
    crypto.getRandomValues(new Uint32Array(1))[0],
    {
      weather,
      pilotErrors: $<HTMLInputElement>('pilot-errors').checked,
    },
  );
  await view.prepare();
  activate(host);
});
function transmit(transcript: string) {
  const controller = controllers[current().voiceSeat(transcript)];
  if (!controller)
    return radio.voiceOutcome({ error: 'No controller available.' });
  const result = controller.send({ transcript });
  radio.voiceOutcome(result);
  update();
  const { dialogue, id, resolveInstruction } = result;
  if (dialogue && id && resolveInstruction)
    radio.dialogue(id, dialogue, (instruction, advisories) => {
      const outcome = resolveInstruction(instruction, advisories);
      radio.voiceOutcome(outcome, instruction);
      update();
    });
}
function issue(id: string, intent: CommandIntent) {
  if (!host) return;
  const aircraft = host.view.planes[id];
  if (!aircraft || !host.started || host.paused || host.view.finished) return;
  const seat = frequencyOf(intent);
  const controller = controllers[seat];
  if (!controller || !host.transmitsOn(seat)) return;
  const tx = controllerIntentTransmission(
    aircraft,
    intent,
    host.mission,
    host.view,
  );
  const result = controller.send({ id, intent });
  if (tx && (!result.error || result.pilotRefusal))
    radio.controller(tx.cue, id, tx.text);
  selected = id;
  update();
}
function update() {
  if (!host?.started) return;
  const { view: s, started, paused } = host;
  radio.update();
  const aircraft = selected ? s.planes[selected] : undefined;
  if (selected && (!aircraft || !hasLivePosition(aircraft))) {
    selected = null;
    view.untrack();
  }
  renderFlightPanel(s, {
    selected: hasFlightStrip(aircraft, s.controlMode) ? selected : null,
    started,
    paused,
    tower: host,
  });
  updateHint(host);
  controls.updateTimeControl(host);
  hud(host);
  if (s.finished && !$<HTMLDialogElement>('debrief').open) {
    debrief(host, radio.finish);
    sessions.finish();
  }
}

const pauseMenu = $<HTMLDialogElement>('paused-banner');
function activate(shift: ShiftHost) {
  host = shift;
  controllers = {};
  if (shift.view.controlMode !== 'ground')
    controllers.tower = host.connect('tower', 'local');
  if (shift.view.controlMode !== 'tower')
    controllers.ground = host.connect('ground', 'local');
  selected = null;
  $('summary').replaceChildren();
  host.start();
  radio.activate();
  controls.setSimulationSpeed(1);
  $('startscreen').hidden = true;
  document.body.classList.remove('preflight', 'desk-off');
  requiredElement('.desk').inert = false;
  requiredElement('.radio').inert = false;
  pauseMenu.close();
  $<HTMLButtonElement>('pause').disabled = false;
  update();
  sessions.start(host);
  $<HTMLButtonElement>('start').blur();
  last = performance.now();
  cancelAnimationFrame(animation);
  animation = requestAnimationFrame(frame);
  if (document.hidden) pause(true);
}
$('restart').onclick = () => {
  $<HTMLDialogElement>('debrief').close();
  activate(
    createShiftHost(
      tower,
      current().view.controlMode,
      radio.audibleRadio,
      current().view.recording.seed,
      current().view.recording,
    ),
  );
};

$('choose-again').onclick = () => {
  selected = null;
  radio.reset();
  environment.dispose();
  $('summary').replaceChildren();
  $<HTMLDialogElement>('debrief').close();
  cancelAnimationFrame(animation);
  host = undefined;
  view.fallback();
  $('startscreen').hidden = false;
  document.body.classList.remove('desk-off');
  document.body.classList.add('preflight');
  requiredElement('.desk').inert = false;
  pauseMenu.close();
  $<HTMLButtonElement>('pause').disabled = true;
  $<HTMLButtonElement>('ptt').disabled = true;
  shiftSetup.choose();
};

$('end-session').onclick = () => {
  if (!host?.paused) return;
  host.endSession();
  pauseMenu.close();
  update();
};
function pause(v: boolean) {
  if (!host?.started || host.view.finished) return;
  if (v) view.cancelGestures();
  host.pause(v);
  radio.pause(v);
  environment.pause(v);
  if (v) sessions.checkpoint();
  if (!v) pauseMenu.close();
  else if (!$<HTMLDialogElement>('guide').open) pauseMenu.showModal();
  update();
}
let last = 0,
  animation = 0;
function frame(now: number) {
  if (!host?.started) return;
  const dt = Math.min(0.12, (now - last) / 1000);
  last = now;
  if (!host.paused) {
    const tick = host.tick;
    controls.advanceTime(host, dt);
    if (tick !== host.tick) update();
  }
  const conditions = environment.observe(host);
  const perspective = view.paint(now, conditions);
  environment.mix(host, conditions, perspective);
  if (!host.view.finished) animation = requestAnimationFrame(frame);
}
shiftSetup.choose();
