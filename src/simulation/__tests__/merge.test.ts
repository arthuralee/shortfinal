import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  lakeTaxi,
  lakeCrossingTaxi,
  northHold,
  southHold,
} from '../../certification/fixtures/lake-taxi.ts';
import { findMerge, opposingCorridors, taxiCorridor } from '../ground/merge.ts';
import { FOLLOW_SPACING } from '../ground/sequencing.ts';
import { replayShift } from '../replay/recording.ts';
import { SURFACE_SPACING } from '../movement/aircraft-dynamics.ts';
import { createTower } from '../tower.ts';
import type { Point, Shift } from '../types.ts';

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

test('opposite taxi paths still conflict after one aircraft passes the segment start', () => {
  const east = taxiCorridor([50, 0], [[180, 0]]);
  assert(opposingCorridors(east, taxiCorridor([210, 0], [[10, 0]])));
  assert(!opposingCorridors(east, taxiCorridor([210, 5], [[10, 5]])));
  assert(!opposingCorridors(east, taxiCorridor([10, 0], [[210, 0]])));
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
  const tower = lakeCrossingTaxi();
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

test('a give-way order reverses the Lake crossing priority and replays by flight ID', () => {
  const tower = lakeCrossingTaxi();
  function encounter(reverse: boolean, giveWay: boolean) {
    const shift = tower.fresh('combined');
    const { alpha, bravo } = shift.planes;
    if (reverse) shift.planes = { bravo, alpha };
    for (const p of [alpha, bravo])
      assert.ok(tower.execute(shift, p.id, { action: 'taxi' }).text);
    if (giveWay) {
      assert.ok(
        tower.execute(shift, alpha.id, {
          action: 'giveWay',
          destination: bravo.id,
        }).text,
      );
      assert.ok(
        tower.execute(shift, bravo.id, {
          action: 'giveWay',
          destination: alpha.id,
        }).error,
      );
      assert.ok(
        tower.execute(shift, alpha.id, {
          action: 'follow',
          destination: bravo.id,
        }).error,
      );
    }
    runUntil(tower, shift, () => alpha.x >= 600 || bravo.z <= -550, 60);
    const winner = alpha.x >= 600 ? alpha.id : bravo.id;
    runUntil(
      tower,
      shift,
      () => alpha.phase === 'holding' && bravo.phase === 'holding',
      180,
    );
    assert.equal(shift.recording.commands.length, giveWay ? 3 : 2);
    assert.deepEqual(replayShift(tower, shift.recording), shift);
    return { winner, shift };
  }
  assert.equal(encounter(false, false).winner, 'alpha');
  const forward = encounter(false, true);
  assert.equal(forward.winner, 'bravo');
  assert.deepEqual(encounter(true, true), forward);
});

test('a Lake follow order preserves extra spacing when two aircraft taxi in trail', () => {
  const common: Point[] = [[650, -550], [300, -550], [90, -300], northHold];
  const tower = lakeTaxi(
    [[1000, -550], ...common],
    [[900, -550], ...common],
    true,
  );
  function trail(follow: boolean) {
    const shift = tower.fresh('combined');
    const { alpha, bravo } = shift.planes;
    for (const p of [alpha, bravo])
      assert.ok(tower.execute(shift, p.id, { action: 'taxi' }).text);
    if (follow)
      assert.ok(
        tower.execute(shift, alpha.id, {
          action: 'follow',
          destination: bravo.id,
        }).text,
      );
    runUntil(tower, shift, () => alpha.x < 790, 50);
    const gap = alpha.x - bravo.x;
    assert.deepEqual(replayShift(tower, shift.recording), shift);
    return gap;
  }
  assert(trail(false) < FOLLOW_SPACING);
  assert(trail(true) >= FOLLOW_SPACING - 0.02);
});
