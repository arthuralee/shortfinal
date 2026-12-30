import assert from 'node:assert/strict';
import { test } from 'node:test';
import { controllerIntentTransmission } from '../../radio/controller-transmission.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { replayShift } from '../replay/recording.ts';

const tower = session('sfoSchedule@570+1');

function alaska() {
  const host = createShiftHost(tower);
  const seat = host.connect('tower', 'local');
  host.start();
  const { id } = host.view.schedule.find((p) => p.flight === 'ASA725');
  function until(done: () => boolean) {
    const end = host.view.t + 600;
    while (!done() && host.view.t < end && !host.view.finished)
      host.advance(0.05);
    assert(done());
  }
  until(() => !!host.view.planes[id]);
  const aircraft = host.view.planes[id];
  const send = (transcript: string) => seat.send({ transcript });
  assert(send('Alaska 725 continue approach').text);
  assert.equal(host.view.events.at(-1)?.radio, 'continue');
  assert.equal(host.view.events.at(-1)?.t, host.view.t);
  assert.notEqual(aircraft.clear, 'land');
  assert(authorizeCue(readbackCue(host.view.mode, host.view.events.at(-1))));
  assert(send('Alaska 725 runway 28R cleared to land').text);
  until(() => aircraft.phase === 'rolling');
  const intent = host
    .actionOptions(aircraft)
    .find(
      (i) =>
        'actions' in i &&
        i.actions[0].exit === 'D' &&
        i.actions[1]?.action === 'cross' &&
        i.actions[2]?.action === 'handoffGround',
    );
  assert(intent && 'actions' in intent);
  const start = host.view.events.length;
  const replies = () =>
    host.view.events.slice(start).filter((e) => e.id === id && e.radio);
  return { host, seat, id, aircraft, send, intent, until, replies };
}

test('Alaska 725 reads back the whole strip action before moving, once through transfer', () => {
  const { host, seat, id, aircraft, intent, until, replies } = alaska();
  const before = host.snapshot().state;
  const preview = host.preview(
    'Alaska 725 exit Delta cross runway 28L and contact ground',
  );
  assert.deepEqual(host.view, before);
  const result = seat.send({ id, intent });
  assert.equal(
    result.text,
    'Delta, cross two eight left, over to ground, Alaska seven twenty five.',
  );
  assert.deepEqual(replies(), [preview]);
  assert.equal(preview.t, host.view.t);
  assert.equal(aircraft.phase, 'rolling');
  assert.equal(aircraft.controller, 'tower');
  const cue = readbackCue(host.view.mode, preview);
  const line = authorizeCue(cue);
  assert(line);
  const match = compileReadbackValidation(line.text, line.readbackContext);
  assert(match('Delta cross 28L over to ground Alaska 725'));
  for (const wrong of [
    'Delta cross 28R over to ground Alaska 725',
    'cross 28L over to ground Alaska 725',
    'Delta cross 28L Alaska 725',
    'Delta cross 28L over to ground Alaska 752',
  ])
    assert(!match(wrong));
  for (const bad of [
    { rwy: '28L' },
    { radio: 'land' },
    { radio: 'groundTaxi' },
    { scenario: 'sfoSchedule@120+1' },
    { cause: 'missed-exit' },
    { phrasing: 'brief' },
    { destination: 'D' },
    { holdRunway: '28L' },
    { crossingRunways: ['28L'] },
    { actions: [] },
    { actions: null },
    { actions: [, intent.actions[1]] },
    { actions: [{ action: 'exit', exit: 'C' }] },
    { actions: [{ action: 'exit', exit: 'D', text: 'free text' }] },
    { actions: [intent.actions[0], { action: 'cross', runway: '28R' }] },
    { actions: [intent.actions[0], intent.actions[2], intent.actions[1]] },
  ])
    assert.equal(authorizeCue({ ...cue, ...bad }), null, JSON.stringify(bad));
  until(() => aircraft.phase === 'crossing');
  assert.equal(aircraft.controller, 'tower');
  assert.deepEqual(aircraft.surfacePlan, [{ action: 'handoffGround' }]);
  until(() => aircraft.controller === 'ground');
  assert.equal(aircraft.crossedRunway, '28L');
  assert.equal(aircraft.surfacePlan, undefined);
  assert.deepEqual(replies(), [preview]);
  assert.equal(host.playerCommands, 3);
});

test('every offered rollout plan has a complete, authorized voice preview and an identical click readback', () => {
  const { host, aircraft, id } = alaska();
  for (const option of host.actionOptions(aircraft)) {
    const tx = controllerIntentTransmission(aircraft, option, tower.mission);
    const preview = host.preview(tx.text);
    assert(preview, tx.text);
    assert.deepEqual(
      preview.actions,
      'actions' in option ? option.actions : undefined,
    );
    assert(authorizeCue(readbackCue(host.view.mode, preview)));
    const state = host.snapshot().state;
    assert.equal(tower.execute(state, id, option).text, preview.text);
    assert.deepEqual(state.events.at(-1), preview);
  }
});

test('a rejected amendment preserves the clearance, a new exit and hold replaces the remaining crossing and transfer', () => {
  const { host, seat, id, aircraft, send, intent, until, replies } = alaska();
  assert(seat.send({ id, intent }).text);
  const original = structuredClone(replies()[0]);
  host.advance(1);
  assert(
    seat.send({
      id,
      intent: {
        actions: [
          { action: 'exit', exit: 'D' },
          { action: 'cross', runway: '28R' },
        ],
      },
    }).error,
  );
  assert.deepEqual(aircraft.surfacePlan, intent.actions.slice(1));
  assert.deepEqual(replies(), [original]);
  assert.equal(
    send('Alaska 725 exit at Delta hold short runway 28L').text,
    'Delta, hold short two eight left, Alaska seven twenty five.',
  );
  assert.deepEqual(aircraft.surfacePlan, [{ action: 'hold', runway: '28L' }]);
  until(() => aircraft.phase === 'holdingCross');
  host.advance(10);
  assert.equal(aircraft.phase, 'holdingCross');
  assert.equal(aircraft.controller, 'tower');
  assert.equal(aircraft.crossedRunway, undefined);
  assert.equal(aircraft.surfacePlan, undefined);
  assert.deepEqual(replies()[0], original);
  assert.equal(replies().length, 2);
  const replay = replayShift(tower, host.view.recording);
  assert.deepEqual(replay.planes[id], aircraft);
  assert.deepEqual(
    replay.events.filter((e) => e.radio),
    host.view.events.filter((e) => e.radio),
  );
});

test('a shorter replacement removes all outstanding steps and a blocked crossing reports unable once', () => {
  const { host, seat, id, intent } = alaska();
  assert(seat.send({ id, intent }).text);
  const amended = host.snapshot().state;
  assert(tower.command(amended, id, 'exit', 'when able').text);
  assert.equal(amended.planes[id].requestedExit, undefined);
  assert.equal(amended.planes[id].surfacePlan, undefined);

  const shift = host.snapshot().state;
  const aircraft = shift.planes[id];
  // Simulate a stale crossing authority at the point of execution.
  aircraft.surfacePlan[0].runway = '28R';
  const start = shift.events.length;
  while (!shift.finished && aircraft.phase !== 'holdingCross')
    tower.step(shift, 0.05);
  assert.equal(aircraft.phase, 'holdingCross');
  assert.equal(aircraft.controller, 'tower');
  assert.equal(aircraft.surfacePlan, undefined);
  assert.deepEqual(
    shift.events
      .slice(start)
      .filter((e) => e.radio && e.id === id)
      .map((e) => e.radio),
    ['unablePlan'],
  );
});
