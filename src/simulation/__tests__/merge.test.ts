import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { findMerge, taxiCorridor } from '../ground/merge.ts';
import { SURFACE_SPACING } from '../movement/aircraft-dynamics.ts';
import { createTower } from '../tower.ts';
import type { Point, Shift } from '../types.ts';

const northHold: Point = [90, -10];
const southHold: Point = [90, -1010];

function lakeTaxi(alpha: Point[], bravo: Point[], sharedRunway = false) {
  const field = structuredClone(sampleDefinition.airport);
  const airport = {
    ...field,
    pavements: {
      ...field.pavements,
      south: { start: [3000, -1100] as Point, end: [0, -1100] as Point },
    },
    directions: {
      ...field.directions,
      '08': { pavement: 'south', side: -1 as const },
    },
  };
  const mission = defineScenario({
    ...sampleDefinition,
    airport,
    active: ['09', '08'],
    traffic: [
      {
        id: 'alpha',
        callsign: 'UAL 1',
        rwy: '09',
        due: 0,
        type: 'B738',
        color: '#fff',
      },
      {
        id: 'bravo',
        callsign: 'UAL 1',
        rwy: sharedRunway ? '09' : '08',
        due: 0,
        type: 'B738',
        color: '#fff',
      },
    ],
  });
  // Install synthetic taxi traces in the resolved Lake mission to isolate
  // their junctions from stand admission and pushback reservations.
  const groundRoutes = new Map([
    [
      'alpha',
      {
        taxi: alpha,
        pushback: [],
        crossings: [],
        length: 0,
        pushbackLength: 0,
      },
    ],
    [
      'bravo',
      {
        taxi: bravo,
        pushback: [],
        crossings: [],
        length: 0,
        pushbackLength: 0,
      },
    ],
  ]);
  return createTower({ ...mission, groundRoutes });
}

function runUntil(
  tower: ReturnType<typeof createTower>,
  shift: Shift,
  done: () => boolean,
  seconds: number,
) {
  const deadline = shift.t + seconds;
  while (!done() && shift.t < deadline && !shift.finished) {
    tower.step(shift, 0.05);
    const { alpha, bravo } = shift.planes;
    const gap = Math.hypot(
      alpha.x - bravo.x,
      alpha.y - bravo.y,
      alpha.z - bravo.z,
    );
    assert(
      gap >= SURFACE_SPACING - 1e-5,
      `At ${shift.t.toFixed(2)} s, gap was ${gap} m`,
    );
  }
  assert.equal(shift.conflicts, 0);
  assert(
    done(),
    `Aircraft did not reach their expected phases by ${deadline} s`,
  );
}

function compareOrders(
  tower: ReturnType<typeof createTower>,
  play: (shift: Shift) => void,
) {
  const forward = tower.fresh();
  assert.deepEqual(Object.keys(forward.planes), ['alpha', 'bravo']);
  const reverse = tower.fresh();
  reverse.planes = Object.fromEntries(Object.entries(reverse.planes).reverse());
  play(forward);
  play(reverse);
  assert.deepEqual(reverse, forward);
}

test('corridor entry accounts for caps, overlapping segments and intersections between waypoints', () => {
  const path = (...points: [Point, ...Point[]]) =>
    taxiCorridor(points[0], points.slice(1));
  const east = path([-170, 0], [200, 0]);
  const entries = findMerge(east, path([0, -170], [0, 200]));
  assert(entries);
  for (const distance of entries) assert(Math.abs(distance - 90) < 1e-5);
  assert.equal(findMerge(east, path([-170, 80], [200, 80])), undefined);
  assert.equal(findMerge(east, path([700, 5], [0, 5])), undefined);
  const following = findMerge(east, path([-65, 0], [200, 0]));
  assert(following);
  assert(Math.abs(following[0] - 25) < 1e-5);
  assert.equal(following[1], 0);
});

test('an acute Lake merge clears in both tick orders and leaves a normal runway queue', () => {
  const shared: Point[] = [[600, -600], [600, -250], [90, -250], northHold];
  const tower = lakeTaxi(
    [[445, -415], ...shared],
    [[600, -720], ...shared],
    true,
  );
  compareOrders(tower, (shift) => {
    const twins = Object.values(shift.planes);
    const atHold = () => twins.find((p) => p.phase === 'holding');
    runUntil(tower, shift, () => !!atHold(), 180);
    const lead = atHold()!;
    const waiting = twins.find((p) => p !== lead)!;
    runUntil(
      tower,
      shift,
      () => waiting.phase === 'taxiIn' && waiting.groundSpeed === 0,
      60,
    );
    assert.equal(lead.phase, 'holding');
    assert(tower.command(shift, lead.id, 'takeoff').text);
    runUntil(tower, shift, () => waiting.phase === 'holding', 60);
  });
});

test('a transverse Lake junction gives consistent priority to an equal claim', () => {
  const tower = lakeTaxi(
    [[425, -550], [945, -550], [945, -300], [90, -300], northHold],
    [[600, -375], [600, -1010], southHold],
  );
  compareOrders(tower, (shift) => {
    const { alpha, bravo } = shift.planes;
    runUntil(tower, shift, () => alpha.x >= 600, 40);
    assert(bravo.z > -470);
    runUntil(
      tower,
      shift,
      () => alpha.phase === 'holding' && bravo.phase === 'holding',
      180,
    );
  });
});

test('opposed Lake departures use the shared stretch one at a time', () => {
  const tower = lakeTaxi(
    [[430, -380], [430, -550], [760, -550], [760, -300], [90, -300], northHold],
    [[760, -720], [760, -550], [430, -550], [430, -1010], southHold],
  );
  compareOrders(tower, (shift) => {
    const { alpha, bravo } = shift.planes;
    runUntil(tower, shift, () => alpha.x >= 600, 60);
    assert(bravo.z < -630);
    runUntil(
      tower,
      shift,
      () => alpha.phase === 'holding' && bravo.phase === 'holding',
      180,
    );
  });
});
