import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import {
  scenario as valleyScenario,
  valleyDepartureEntries,
  valleyFlights,
} from '../../certification/fixtures/valley.ts';
import { radioManifests } from '../../content/radio-manifest.ts';
import { readbackKey } from '../../radio/scheduling/readbacks.ts';
import { initiatesCall, superseded } from '../../radio/scheduling/frequency.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { radioRegistry } from '../../scenarios/radio.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { replayShift } from '../replay/recording.ts';
import { createTower } from '../tower.ts';

const [arrival, departure] = sampleDefinition.traffic;
const lake = defineScenario(sampleDefinition);
const testRegistry = (mission: typeof lake) =>
  radioRegistry(radioManifests(new Map([[mission.id, mission]])));

test('say again repeats the complete readback without accepting or releasing a clearance', () => {
  const tower = createTower(lake);
  const host = createShiftHost(tower, 'tower', () => true);
  const seat = host.connect('tower', 'local');
  host.start();
  const send = (body: string) => seat.send({ transcript: 'United 77 ' + body });
  assert.equal(send('runway 09 line up and wait').sequence, 1);
  const readback = host.view.events.at(-1)!;
  const pending = host.view.pendingReadbacks![0];
  assert.equal(send('say again').text, readback.text);
  const echo = host.view.events.at(-1)!;
  assert.equal(echo.kind, 'reply');
  assert.equal(echo.repeated, true);
  assert.equal(echo.id, departure.id);
  const repeatCue = readbackCue(lake.id, echo);
  const originalCue = readbackCue(lake.id, readback);
  assert.equal(readbackKey(repeatCue), readbackKey(originalCue));
  assert.equal(
    initiatesCall({ ...repeatCue, radio: 'departureCheckIn' }),
    false,
  );
  assert.equal(
    superseded({ ...originalCue, radio: 'departureCheckIn' }, repeatCue),
    undefined,
  );
  assert.equal(host.view.pendingReadbacks![0], pending);
  host.finishReadback(echo);
  assert.equal(host.view.recording.commands[0].readbackTick, null);
  assert.equal(host.view.planes[departure.id].phase, 'holding');
  assert.equal(send('say again').text, readback.text);
  assert.equal(host.playerCommands, 1);
  host.finishReadback(readback);
  host.advance(30);
  const replay = replayShift(tower, structuredClone(host.view.recording));
  assert.deepEqual(replay.planes, host.view.planes);
  assert.deepEqual(
    replay.events,
    host.view.events.filter((e) => e.kind !== 'tx'),
  );
});

test('standby postpones one reminder while preserving readiness, clearance and replay', () => {
  const mission = defineScenario({ ...sampleDefinition, traffic: [departure] });
  const tower = createTower(mission);
  const host = createShiftHost(tower);
  const seat = host.connect('tower', 'local');
  host.start();
  host.advance(50);
  const p = host.view.planes[departure.id];
  const original = p.pilotWait?.at;
  assert.ok(original);
  const send = (body: string) => seat.send({ transcript: 'United 77 ' + body });
  assert.match(send('standby').text ?? '', /^Standing by/);
  assert.equal(p.pilotWait?.at, original + 45);
  assert.equal(send('say again').text, 'Standing by, United seventy seven.');
  assert.equal(p.pilotWait?.at, original + 45);
  assert.equal(p.clear, null);
  assert.equal(host.playerCommands, 0);
  host.advance(original - host.view.t + 1);
  assert.ok(!host.view.events.some((event) => event.radio === 'readyAgain'));
  host.advance(50);
  assert.equal(
    host.view.events.filter((event) => event.radio === 'readyAgain').length,
    1,
  );
  const replay = replayShift(tower, host.view.recording);
  assert.deepEqual(replay.planes, host.view.planes);
  assert.deepEqual(
    replay.events,
    host.view.events.filter((e) => e.kind !== 'tx'),
  );
});

test('Tower reports actual distance on final and the departure crew’s readiness', () => {
  const tower = createTower(lake);
  const state = tower.fresh();
  tower.activate(state);
  const report = tower.transmit(
    state,
    'Lake Tower, United twelve forty three, say position?',
  );
  assert.match(
    report.text ?? '',
    /^two point seven miles final, runway zero nine/i,
  );
  const cue = readbackCue(lake.id, state.events.at(-1)!);
  const registry = testRegistry(lake);
  const approved = authorizeCue(cue, registry)!;
  assert.equal(approved.text, report.text?.replaceAll(',', ''));
  assert.notEqual(
    readbackKey(cue),
    readbackKey({ ...cue, position: { final: 2.6 } }),
  );
  const verify = compileReadbackValidation(
    approved.text,
    approved.readbackContext,
  );
  assert.ok(verify(approved.text));
  assert.ok(!verify(approved.text.replace('seven miles', 'six miles')));
  assert.equal(
    authorizeCue({ ...cue, position: { final: 2.77 } }, registry),
    null,
  );
  assert.equal(
    authorizeCue({ ...cue, position: { taxiway: 'B' } }, registry),
    null,
  );
  assert.equal(authorizeCue({ ...cue, id: departure.id }, registry), null);

  const p = state.planes[departure.id];
  const ask = () => tower.transmit(state, 'United 77 ready for immediate?');
  p.readyAt = state.t + 20;
  assert.match(ask().text ?? '', /^Unable immediate departure/);
  assert.equal(p.readyAt, state.t + 20);
  delete p.readyAt;
  assert.match(ask().text ?? '', /^Ready for immediate departure/);
  assert.match(
    tower.transmit(state, 'United 77, can you take an immediate?').text ?? '',
    /^Ready for immediate departure/,
  );
  assert.match(
    tower.transmit(state, 'United 77 are you with me?').text ?? '',
    /^Affirm/,
  );
  const check = state.events.at(-1)!;
  assert.equal(
    authorizeCue(readbackCue(lake.id, check), registry)?.text,
    check.text.replaceAll(',', ''),
  );
  assert.equal(p.phase, 'holding');
  assert.equal(state.recording.commands.length, 0);
});

test('Ground reports the Valley taxiway using the live position and its scoped cue', () => {
  const flight = {
    ...valleyFlights[1],
    rwy: '27',
    due: 0,
    departureStand: 'north',
  };
  const mission = valleyScenario(valleyDepartureEntries(), [flight]);
  const host = createShiftHost(createTower(mission), 'combined');
  const ground = host.connect('ground', 'ground');
  const tower = host.connect('tower', 'tower');
  host.start();
  const send = (body: string) =>
    ground.send({ transcript: 'Valley Ground, United 55 ' + body });
  const p = host.view.planes[flight.id];
  while (host.view.t < 120 && p.groundRequest !== 'taxi') host.advance(1);
  assert.equal(p.groundRequest, 'taxi');
  assert.match(send('are you there?').text ?? '', /^Affirm/);
  assert.match(
    send('ready for immediate?').text ?? '',
    /^Unable immediate departure/,
  );
  assert.ok(send('taxi runway 27 at November two via Bravo').sequence);
  host.advance(10);
  assert.equal(p.phase, 'taxiIn');
  assert.match(send('say position?').text ?? '', /^On taxiway Bravo/);
  const event = host.view.events.at(-1)!;
  assert.equal(event.frequency, 'ground');
  const cue = readbackCue(mission.id, event);
  const registry = testRegistry(mission);
  assert.equal(
    authorizeCue(cue, registry)?.text,
    event.text.replaceAll(',', ''),
  );
  assert.equal(
    authorizeCue({ ...cue, position: { taxiway: 'A' } }, registry),
    null,
  );
  assert.equal(authorizeCue({ ...cue, scenario: lake.id }, registry), null);
  assert.equal(
    tower.send({ transcript: 'United 55 say position' }).text,
    undefined,
  );
  assert.equal(send('say again').text, event.text);
  assert.equal(send('stand by').text, 'Standing by, United fifty five.');
  assert.equal(host.playerCommands, 1);
});

test('wrong numbers, shared callsigns, conflicting seats and restricted turns get no local reply', () => {
  const mission = defineScenario({
    ...sampleDefinition,
    traffic: [{ ...arrival, callsign: 'UAL 77' }, departure],
  });
  const tower = createTower(mission);
  const state = tower.fresh();
  assert.match(
    tower.transmit(state, 'United 77 say again').error ?? '',
    /More than one callsign/,
  );
  const host = createShiftHost(createTower(lake));
  const seat = host.connect('tower', 'local');
  host.start();
  for (const transcript of [
    'United 78 say position',
    'United 77 standby after departure',
    'United 77 standby and line up and wait runway 09',
    'United 77 ready for immediate after the arrival?',
    'Lake Ground, United 77 say again',
    'Valley Tower, United 77 say position',
    'United 77 say again, United 1243',
  ]) {
    const result = seat.send({ transcript });
    assert.ok(result.error, transcript);
    assert.equal(result.text, undefined, transcript);
    assert.equal(result.dialogue, undefined, transcript);
  }
  assert.equal(host.playerCommands, 0);
  assert.equal(host.view.recording.pilotExchanges, undefined);
});

test('a repeat cannot revive a lineup question and a duplicate callsign cannot select a seat', () => {
  const lakeHost = createShiftHost(createTower(lake));
  const lakeSeat = lakeHost.connect('tower', 'tower');
  lakeHost.start();
  const send = (body: string) =>
    lakeSeat.send({ transcript: 'United 77 ' + body });
  const checkIn = lakeHost.view.events.find(
    (e) => e.radio === 'departureCheckIn',
  );
  assert.ok(checkIn);
  assert.match(send('runway 09 land and wait').text ?? '', /^Confirm line up/);
  assert.equal(send('say again').text, checkIn.text);
  assert.equal(send('affirm').sequence, undefined);
  assert.equal(lakeHost.playerCommands, 0);

  const [arrival, departure] = valleyFlights;
  const mission = valleyScenario(valleyDepartureEntries(), [
    { ...arrival, rwy: '09' },
    { ...departure, rwy: '27', due: 0, departureStand: 'north' },
  ]);
  const valleyHost = createShiftHost(createTower(mission), 'combined');
  valleyHost.start();
  for (const station of ['tower', 'ground'] as const) {
    const seat = valleyHost.connect(station, station);
    const result = seat.send({ transcript: 'United 55 say position' });
    assert.match(result.error ?? '', /More than one callsign/);
    assert.equal(result.dialogue, undefined);
  }
});
