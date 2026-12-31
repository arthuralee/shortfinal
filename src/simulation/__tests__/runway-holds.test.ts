import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { practice } from '../../airports/sfo/scenarios/practice.scenario.ts';
import { airport, scenario } from '../../certification/fixtures/valley.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { MIN_SEPARATION } from '../movement/aircraft-dynamics.ts';
import { replayShift } from '../replay/recording.ts';
import { createTower } from '../tower.ts';
import type { Shift } from '../types.ts';

const landing = {
  id: 'landing',
  callsign: 'UAL 2',
  due: 160,
  arrival: true,
  type: 'B738',
  rwy: '28L',
  color: '#fff',
};
const waiting = {
  id: 'waiting',
  callsign: 'UAL 1',
  due: 0,
  type: 'B38M',
  rwy: '28R',
  color: '#fff',
};
type Tower = ReturnType<typeof createTower>;
const gap = ({ planes: { waiting, landing } }: Shift) =>
  waiting && landing
    ? Math.hypot(
        waiting.x - landing.x,
        waiting.y - landing.y,
        waiting.z - landing.z,
      )
    : Infinity;

function advanceToEncounter(tower: Tower, shift: Shift, exit?: string) {
  let requestedExit = false;
  while (gap(shift) >= 80 && !shift.finished && shift.t < 300) {
    for (const p of Object.values(shift.planes))
      if (p.phase === 'final' && !p.clear)
        assert(tower.command(shift, p.id, 'land').text);
    if (exit && !requestedExit && shift.planes.landing?.phase === 'rolling') {
      assert(tower.command(shift, landing.id, 'exit', exit).text);
      requestedExit = true;
    }
    tower.step(shift, 0.05);
  }
  assert(gap(shift) < 80);
}

function pass(tower: Tower, shift: Shift) {
  const end = shift.t + 12;
  let closest = gap(shift);
  while (gap(shift) < 90 && !shift.finished && shift.t < end) {
    tower.step(shift, 0.05);
    closest = Math.min(closest, gap(shift));
  }
  assert(closest < 65, `Closest distance was ${closest} m`);
  assert(gap(shift) >= 90 || shift.separationFailure);
  return closest;
}

test('a departure waiting at Charlie has time to let a 28L final pass', () => {
  const tower = createTower(
    defineScenario({ ...practice, traffic: [landing, waiting] }),
  );
  const shift = tower.fresh();
  advanceToEncounter(tower, shift);
  const held = shift.planes.waiting;
  assert.equal(held.phase, 'holdingCross');
  assert.equal(held.holdShortRunway, '28L');
  assert(Math.hypot(held.x - 1234, held.z - 804) < 1e-6);
  assert.equal(shift.planes.landing.phase, 'final');

  const crossing = structuredClone(shift);
  crossing.planes = Object.fromEntries(
    Object.entries(crossing.planes).toReversed(),
  );
  assert(tower.command(crossing, waiting.id, 'cross', '28L').text);
  assert(pass(tower, crossing) > MIN_SEPARATION);
  assert.equal(crossing.planes.waiting.phase, 'crossing');
  assert(crossing.planes.waiting.groundSpeed > 0);
  assert.equal(crossing.evaluation.nearMisses, 1);
  assert.equal(crossing.score, -150);
  assert.deepEqual(replayShift(tower, crossing.recording), crossing);

  assert(pass(tower, shift) > MIN_SEPARATION);
  assert.equal(held.groundSpeed, 0);
  assert.equal(shift.evaluation.nearMisses, 0);
  assert.equal(shift.conflicts, 0);
  assert.equal(shift.score, 0);
  assert.deepEqual(replayShift(tower, shift.recording), shift);
});

test('a 28R arrival can wait short of 28L while a landing rolls past', () => {
  const tower = createTower(
    defineScenario({
      ...practice,
      traffic: [landing, { ...waiting, arrival: true }],
    }),
  );
  const shift = tower.fresh();
  advanceToEncounter(tower, shift, 'D');
  assert.equal(shift.planes.waiting.phase, 'holdingCross');
  assert.equal(shift.planes.waiting.nextCrossingRunway, '28L');
  assert.equal(shift.planes.waiting.holdShortRunway, undefined);
  assert.equal(shift.planes.landing.phase, 'rolling');
  assert(pass(tower, shift) > MIN_SEPARATION);
  assert.equal(shift.evaluation.nearMisses, 0);
  assert.equal(shift.conflicts, 0);
  assert.equal(shift.score, 0);
});

function valleyHold(clearance: number, variant?: 'intersecting' | 'traced') {
  const field = airport();
  field.directions['27'].layout!.entry = 1150;
  field.taxi.hold = clearance;
  if (clearance < 62)
    for (const runway of ['27', '09'])
      field.directions[runway].layout!.clear = clearance;
  if (variant === 'intersecting')
    field.pavements.perpendicular = { start: [400, -115], end: [400, 300] };
  if (variant === 'traced')
    field.directions['27'].routes = {
      entry: {
        name: 'A',
        queue: [[400, 130]],
        feed: [[400, clearance]],
        line: [[400, 0]],
      },
    };
  return createTower(
    scenario(field, [
      { ...landing, due: 0, rwy: '09', type: 'AT72' },
      { ...waiting, rwy: '27', type: 'DH8D' },
    ]),
  );
}

test('a reciprocal rollout only exempts the stationary aircraft at its certified hold', () => {
  const tower = valleyHold(62);
  const shift = tower.fresh();
  advanceToEncounter(tower, shift);
  assert.equal(shift.planes.waiting.phase, 'holding');
  assert.equal(shift.planes.waiting.z, 62);
  assert.equal(shift.planes.landing.phase, 'rolling');

  const inside = structuredClone(shift);
  inside.planes.waiting.motion.z = 61;
  assert(pass(tower, inside) > MIN_SEPARATION);
  assert.equal(inside.evaluation.nearMisses, 1);
  assert.equal(inside.conflicts, 1);

  const awayFromHold = structuredClone(shift);
  awayFromHold.planes.waiting.motion.x += 2;
  assert(pass(tower, awayFromHold) > MIN_SEPARATION);
  assert.equal(awayFromHold.evaluation.nearMisses, 1);

  const awayFromCenterline = structuredClone(shift);
  awayFromCenterline.planes.landing.motion.z = -2;
  assert(pass(tower, awayFromCenterline) > MIN_SEPARATION);
  assert.equal(awayFromCenterline.evaluation.nearMisses, 1);

  const turning = structuredClone(shift);
  assert(tower.command(turning, waiting.id, 'lineup').text);
  assert(pass(tower, turning) > MIN_SEPARATION);
  assert(turning.planes.waiting.groundSpeed > 0);
  assert.equal(turning.evaluation.nearMisses, 1);

  assert(pass(tower, shift) > MIN_SEPARATION);
  assert.equal(shift.evaluation.nearMisses, 0);
  assert.equal(shift.conflicts, 0);
});

test('a modeled hold inside another runway’s protected area earns no exemption', () => {
  const tower = valleyHold(62, 'intersecting');
  const shift = tower.fresh();
  advanceToEncounter(tower, shift);
  assert(tower.occupied(shift, '18'));
  assert(pass(tower, shift) > MIN_SEPARATION);
  assert.equal(shift.evaluation.nearMisses, 1);
});

test('a staged departure moves from its queue slot to the traced runway hold', () => {
  const tower = valleyHold(62, 'traced');
  const shift = tower.fresh();
  assert.equal(shift.planes.waiting.departureSlot, 0);
  assert.equal(shift.planes.waiting.z, 130);
  advanceToEncounter(tower, shift);
  assert.equal(shift.planes.waiting.phase, 'holding');
  assert.equal(shift.planes.waiting.z, 62);
  assert(pass(tower, shift) > MIN_SEPARATION);
  assert.equal(shift.evaluation.nearMisses, 0);
});

test('minimum separation applies even at a modeled hold outside all protected areas', () => {
  const tower = valleyHold(44);
  const shift = tower.fresh();
  advanceToEncounter(tower, shift);
  const geometry = createAirportGeometry(tower.mission.airport);
  const { x, z } = shift.planes.waiting;
  assert(geometry.clearOfRunways([x, z]));
  assert(pass(tower, shift) < MIN_SEPARATION);
  assert(shift.separationFailure);
  assert.equal(shift.finished, true);
  assert.equal(shift.score, 0);
});
