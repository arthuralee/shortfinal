import assert from 'node:assert/strict';
import { test } from 'node:test';
import { controllerIntentTransmission } from '../../radio/controller-transmission.ts';
import { authorizeCue } from '../../server/voice.ts';
import { readbackCue } from '../../radio/realtime.ts';
import { session } from '../../session/registry.ts';

const tower = session('sfoPacific');
const id = 'SINGAPORE 32';

test('rollout buttons and voice apply the same ordered clearance', () => {
  const click = tower.fresh();
  assert(tower.command(click, id, 'land').text);
  const aircraft = click.planes[id];
  while (!click.finished && aircraft.phase !== 'rolling')
    tower.step(click, 0.05);
  assert.equal(aircraft.phase, 'rolling');
  const voice = structuredClone(click);
  const text = 'Singapore 32, exit at Tango, cross 28L, contact Ground';
  const parsed = tower.parse(text, voice.planes);
  const intent = tower
    .actionOptions(aircraft)
    .find(
      (option) =>
        'actions' in option &&
        option.actions.length === 3 &&
        option.actions[0].exit === 'T' &&
        option.actions[1].runway === '28L' &&
        option.actions[2].action === 'handoffGround',
    );
  assert(intent && 'actions' in intent);
  assert.deepEqual(parsed.actions, intent.actions);
  const radio = controllerIntentTransmission(aircraft, intent, tower.mission);
  assert.match(
    radio.text,
    /exit at Tango, cross runway two eight left, contact ground/i,
  );
  assert.equal(authorizeCue(radio.cue)?.text, radio.text);
  const bad = structuredClone(radio.cue);
  assert('actions' in bad);
  bad.actions[1].runway = '28R';
  assert.equal(authorizeCue(bad), null);
  const previous = structuredClone(click);
  assert(tower.execute(click, id, { actions: bad.actions }).error);
  assert.deepEqual(click, previous);
  const start = click.events.length;
  const accepted =
    'Tango, cross two eight left, over to ground, Singapore thirty two.';
  assert.deepEqual(tower.execute(click, id, intent), { text: accepted });
  assert.equal(tower.transmit(voice, text).text, accepted);
  const readback = click.events.at(-1);
  assert.equal(readback.t, click.t);
  assert.deepEqual(readback.actions, intent.actions);
  assert.deepEqual(click, voice);
  assert.equal(aircraft.phase, 'rolling');
  assert.equal<string>(aircraft.controller, 'tower');
  assert.deepEqual(aircraft.surfacePlan, intent.actions.slice(1));
  for (
    let i = 0;
    i < 4000 && !click.finished && aircraft.controller !== 'ground';
    i++
  ) {
    tower.step(click, 0.05);
    tower.step(voice, 0.05);
  }
  assert.equal(aircraft.controller, 'ground');
  assert.equal(aircraft.crossedRunway, '28L');
  assert.deepEqual(
    click.events.slice(start).filter((e) => e.id === id && e.radio),
    [readback],
  );
  assert.deepEqual(click, voice);
});

test('the selected arrival gains the departure handoff after climbing clear', () => {
  const shift = tower.fresh();
  const aircraft = shift.planes[id];
  assert(tower.command(shift, id, 'land').text);
  while (!shift.finished && aircraft.motion.y > 12) tower.step(shift, 0.05);
  assert.equal(aircraft.phase, 'final');
  assert(tower.command(shift, id, 'around').text);
  assert.deepEqual(tower.actionOptions(aircraft), []);
  assert(tower.command(shift, id, 'handoff').error);
  tower.step(shift, 0.8);
  assert.deepEqual(tower.actionOptions(aircraft), [
    { action: 'handoff', runway: '28R' },
  ]);
});

test('radio vocabulary preserves runway identity and accepts full taxiway designators', () => {
  const shift = tower.fresh();
  const planes = {
    'NOVA 59': { ...shift.planes[id], id: 'NOVA 59', callsign: 'NOVA 59' },
  };
  assert.deepEqual(
    tower.parse(
      'Nova fifty nine runway two eight right cleared to land',
      planes,
    ),
    {
      id: 'NOVA 59',
      action: 'land',
      runway: '28R',
    },
  );
  assert.match(
    tower.parse('Nova fifty nine runway one zero left cleared to land', planes)
      .error,
    /assigned runway 28R/,
  );
  for (const [words, exit] of [
    ['Juliett', 'J'],
    ['Alfa Bravo', 'AB'],
    ['Tango one six', 'T16'],
    ['Tango sixteen', 'T16'],
    ['Tango six', 'T6'],
    ['AB16', 'AB16'],
  ]) {
    assert.deepEqual(
      tower.parse('Nova fifty nine exit at ' + words, planes).actions,
      [{ action: 'exit', exit }],
    );
  }
});

test('an unreachable exit gets a scoped pilot refusal and a reachable alternative without accepting the instruction', () => {
  const tower = session('sfoSchedule@1135+1');
  const shift = tower.fresh();
  const { id } = shift.schedule.find((flight) => flight.flight === 'DLH458');
  while (!shift.finished && !shift.planes[id]) tower.step(shift, 0.25);
  assert(tower.command(shift, id, 'land').text);
  const arrival = shift.planes[id];
  assert.equal(arrival.type, 'A388');
  while (!shift.finished && arrival.phase !== 'rolling')
    tower.step(shift, 0.05);
  assert.equal(tower.pilotSituation(arrival).nextExit, 'D');
  const before = structuredClone(shift);
  const result = tower.transmit(shift, 'Lufthansa 458, exit at Tango');
  assert.deepEqual(result.exitRefusal, { exit: 'T', alternative: 'D' });
  const [reply] = shift.events.slice(before.events.length);
  assert.equal(shift.events.length, before.events.length + 1);
  assert.equal(reply.radio, 'unableExit');
  assert.match(reply.text, /Unable Tango, we can make Delta, Lufthansa/i);
  const cue = readbackCue(shift.mode, reply);
  const authorized = authorizeCue(cue);
  assert('style' in authorized);
  assert.equal(authorized.style, 'unable');
  assert.match(authorizeCue(cue).text, /unable tango we can make delta/i);
  for (const exitRefusal of [
    { exit: 'T', alternative: 'T' },
    { exit: 'T', alternative: 'XYZ' },
    { exit: 'T', text: 'inject' },
    'D',
    null,
  ]) {
    assert.equal(authorizeCue({ ...cue, exitRefusal }), null);
  }
  assert.equal(
    authorizeCue({ ...cue, radio: 'again', cause: undefined }),
    null,
  );
  assert.equal(authorizeCue({ ...cue, cause: undefined }), null);
  assert.equal(authorizeCue({ ...cue, rwy: '28L' }), null);
  assert.equal(authorizeCue({ ...cue, scenario: 'sfoSchedule@120+1' }), null);
  assert.equal(authorizeCue({ ...cue, text: 'arbitrary' }), null);
  assert.deepEqual(shift.planes, before.planes);
  assert.deepEqual(shift.recording, before.recording);
  assert(tower.issue(before, id, { action: 'exit', destination: 'T' }).error);
  assert.deepEqual(shift, before);
});
