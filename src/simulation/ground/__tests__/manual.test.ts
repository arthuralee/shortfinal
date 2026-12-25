import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  airport,
  scenario,
  valleyExpansion,
} from '../../../certification/fixtures/valley.ts';
import { replayShift } from '../../replay/recording.ts';
import { createTower } from '../../tower.ts';
import type { Shift } from '../../types.ts';

type Tower = ReturnType<typeof createTower>;

function waitFor(tower: Tower, shift: Shift, reached: () => boolean) {
  while (!reached() && !shift.finished) tower.step(shift, 0.1);
  assert.ok(
    reached(),
    'Expected transition did not occur before the shift ended',
  );
}

function departureMission() {
  const field = airport();
  field.directions['36'] = { ...field.directions['18'], reverse: true };
  field.ground = {
    turns: {
      push: ['taxi', 'perimeter'],
      taxi: ['cross'],
      cross: ['hold'],
    },
    stands: {
      A1: {
        pushback: 'push',
        departures: { '27': ['hold', 'perimeter'] },
      },
    },
    taxiways: { taxi: ['A'], cross: ['A'], hold: ['A'], perimeter: ['B'] },
    crossings: { cross: '36' },
    segments: {
      push: [
        [550, 125],
        [600, 100],
      ],
      taxi: [
        [600, 100],
        [690, 100],
      ],
      cross: [
        [690, 100],
        [810, 100],
      ],
      hold: [
        [810, 100],
        [1460, 100],
      ],
      perimeter: [
        [600, 100],
        [670, 340],
        [900, 340],
        [1460, 100],
      ],
    },
  };
  return scenario(field, [
    {
      id: 'VAL 42',
      rwy: '27',
      due: 0,
      type: 'AT72',
      color: '#fff',
      departureStand: 'A1',
    },
  ]);
}

test('manual taxi holds, a reciprocal active crossing and handoffs replay in Combined', () => {
  const tower = createTower(departureMission());
  const shift = tower.fresh('combined');
  tower.activate(shift);
  const p = shift.planes['VAL 42'];
  assert.deepEqual(tower.actionOptions(p), [{ action: 'holdPushback' }]);
  assert.ok(tower.execute(shift, p.id, { action: 'holdPushback' }).text);
  for (let i = 0; i < 50; i++) tower.step(shift, 0.1);
  assert.equal(p.phase, 'gate');
  assert.ok(tower.execute(shift, p.id, { action: 'releasePushback' }).text);
  waitFor(tower, shift, () => p.groundRequest === 'taxi');
  assert.deepEqual(tower.actionOptions(p), [
    { action: 'taxi', destination: 'A' },
    { action: 'taxi', destination: 'B' },
  ]);
  assert.ok(tower.execute(shift, p.id, { action: 'taxi' }).error);
  assert.equal(p.groundRequest, 'taxi');
  assert.ok(
    tower.execute(shift, p.id, { action: 'taxi', destination: 'C' }).error,
  );
  assert.ok(
    tower.execute(shift, p.id, { action: 'taxi', destination: 'A' }).text,
  );
  waitFor(tower, shift, () => p.groundSpeed > 2);
  const priorRoute = structuredClone(p.motion.route);
  const firstEvent = shift.events.length;
  assert.ok(tower.execute(shift, p.id, { action: 'holdTaxi' }).text);
  assert.equal(shift.events.at(-1)?.radio, 'groundHoldTaxi');
  assert.equal(shift.events.at(-1)?.t, shift.t);
  assert.deepEqual(p.motion.route, priorRoute);
  waitFor(tower, shift, () => p.groundSpeed === 0);
  const heldAt = p.motion.x;
  tower.step(shift, 2);
  assert.equal(p.motion.x, heldAt);
  assert.ok(tower.execute(shift, p.id, { action: 'resumeTaxi' }).text);
  assert.equal(shift.events.at(-1)?.t, shift.t);
  assert.deepEqual(
    shift.events
      .slice(firstEvent)
      .filter((e) => e.kind === 'clearance')
      .map((e) => e.radio),
    ['groundHoldTaxi', 'groundResumeTaxi'],
  );
  waitFor(tower, shift, () => p.groundRequest === 'crossing');
  assert.equal(p.holdShortRunway, '36');
  assert.deepEqual(tower.actionOptions(p), [
    { action: 'contactTower' },
    { action: 'monitorTower' },
  ]);
  assert.ok(
    tower.execute(shift, p.id, { action: 'crossInactive', runway: '36' }).error,
  );
  assert.ok(
    tower.execute(shift, p.id, { actions: [{ action: 'cross', runway: '36' }] })
      .error,
  );
  assert.ok(tower.execute(shift, p.id, { action: 'contactTower' }).text);
  assert.equal(p.controller, 'tower');
  assert.ok(
    shift.events.some(
      (event) =>
        event.id === p.id &&
        event.radio === 'departureCrossingCheckIn' &&
        event.rwy === '36' &&
        /holding short of runway three six, request crossing/i.test(event.text),
    ),
  );
  assert.ok(
    tower.execute(shift, p.id, { actions: [{ action: 'cross', runway: '36' }] })
      .text,
  );
  waitFor(tower, shift, () => p.phase === 'vacated');
  assert.deepEqual(tower.actionOptions(p), [
    { actions: [{ action: 'handoffGround' }] },
  ]);
  assert.ok(
    tower.execute(shift, p.id, { actions: [{ action: 'handoffGround' }] }).text,
  );
  waitFor(tower, shift, () => p.groundRequest === 'tower');
  assert.ok(
    tower.execute(shift, p.id, { action: 'takeoff', runway: '27' }).error,
  );
  assert.ok(tower.execute(shift, p.id, { action: 'contactTower' }).text);
  assert.ok(
    tower.execute(shift, p.id, { action: 'takeoff', runway: '27' }).text,
  );

  assert.deepEqual(replayShift(tower, shift.recording), shift);
  const alternate = tower.fresh('combined');
  const other = alternate.planes[p.id];
  waitFor(tower, alternate, () => other.groundRequest === 'taxi');
  assert.ok(
    tower.execute(alternate, other.id, { action: 'taxi', destination: 'B' })
      .text,
  );
  waitFor(tower, alternate, () => other.groundRequest === 'tower');
  assert.equal(other.holdShortRunway, undefined);
});

test('Ground handles inactive arrival crossings and waits for clearance to the ramp', () => {
  const tower = createTower(valleyExpansion);
  const shift = tower.fresh('combined');
  tower.activate(shift);
  const p = shift.planes['valley-arrival'];
  assert.ok(tower.execute(shift, p.id, { action: 'land', runway: '27' }).text);
  waitFor(
    tower,
    shift,
    () => p.phase === 'vacated' || p.phase === 'holdingCross',
  );
  assert.ok(tower.execute(shift, p.id, { action: 'handoffGround' }).text);
  waitFor(tower, shift, () => p.groundRequest === 'crossing');
  for (const runway of ['26', '25']) {
    assert.deepEqual(tower.actionOptions(p), [
      { action: 'crossInactive', runway },
    ]);
    assert.ok(tower.execute(shift, p.id, { action: 'contactTower' }).error);
    assert.ok(tower.execute(shift, p.id, { action: 'monitorTower' }).error);
    assert.ok(
      tower.execute(shift, p.id, { action: 'crossInactive', runway }).text,
    );
    waitFor(
      tower,
      shift,
      () => p.groundRequest === 'crossing' || p.groundRequest === 'taxi',
    );
  }
  assert.equal(p.controller, 'ground');
  assert.equal(p.groundRequest, 'taxi');
  const parkedPosition = [p.x, p.z];
  tower.step(shift, 2);
  assert.deepEqual([p.x, p.z], parkedPosition);
  assert.ok(tower.execute(shift, p.id, { action: 'taxi' }).text);
  waitFor(tower, shift, () => p.phase === 'parked');
  assert.deepEqual(replayShift(tower, shift.recording), shift);
});

test('a departure crosses before switching back to Ground on a compound clearance', () => {
  const tower = createTower(departureMission());
  const shift = tower.fresh('combined');
  tower.activate(shift);
  const p = shift.planes['VAL 42'];
  waitFor(tower, shift, () => p.groundRequest === 'taxi');
  tower.execute(shift, p.id, { action: 'taxi', destination: 'A' });
  waitFor(tower, shift, () => p.groundRequest === 'crossing');
  assert.ok(tower.execute(shift, p.id, { action: 'monitorTower' }).text);
  assert.equal(shift.events.at(-1)?.radio, 'groundMonitorTower');
  assert.equal(p.controller, 'tower');
  assert.equal(p.phase, 'holdingCross');
  assert.equal(p.holdShortRunway, '36');
  const compound = tower
    .actionOptions(p)
    .find(
      (intent) =>
        'actions' in intent &&
        intent.actions.length === 2 &&
        intent.actions[1].action === 'handoffGround',
    );
  assert.ok(compound);
  assert.ok(tower.execute(shift, p.id, compound).text);
  assert.equal(p.controller, 'tower');
  assert.equal(p.phase, 'crossing');
  waitFor(tower, shift, () => p.phase !== 'crossing');
  assert.equal(p.controller, 'ground');
  assert.equal(p.phase, 'taxiIn');
  assert.equal(p.surfacePlan, undefined);
  assert.equal(shift.recording.commands.length, 3);
  assert.deepEqual(replayShift(tower, shift.recording), shift);
});
