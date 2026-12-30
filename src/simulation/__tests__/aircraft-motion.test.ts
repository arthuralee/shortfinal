import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { practice } from '../../airports/sfo/scenarios/practice.scenario.ts';
import { advanceAircraft } from '../movement/aircraft-dynamics.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { createTower } from '../tower.ts';
import type { Aircraft } from '../types.ts';

const runway = '28R';
const { lane, localToWorld, arrivalExits } = createAirportGeometry(
  practice.airport,
);
const [tango, delta] = arrivalExits(runway);

test('ground movement cannot snap past a hold just before a waypoint', () => {
  const { plane } = flight('B738');
  const motion = plane.motion;
  Object.assign(motion, { x: 0, z: 0, groundSpeed: 4, route: [[1, 0]] });
  assert.equal(
    advanceAircraft(motion, { mode: 'ground', speed: 4, stopDistance: 0.99 }, 1)
      .routeDone,
    false,
  );
  assert.equal(motion.x, 0.99);
  assert.equal(motion.groundSpeed, 0);
  assert.deepEqual(motion.route, [[1, 0]]);
  assert.equal(
    advanceAircraft(motion, { mode: 'ground', speed: 4 }, 1).routeDone,
    true,
  );
});

function flight(type: string, arrival = true, rwy = runway) {
  const id = 'UNITED 55';
  const tower = createTower(
    defineScenario({
      ...practice,
      airport: { ...practice.airport, ground: undefined },
      traffic: [{ id, rwy, type, arrival, due: 0, color: '#fff' }],
    }),
  );
  const shift = tower.fresh();
  const plane = shift.planes[id];
  function reach(phase: string) {
    while (!shift.finished && plane.phase !== phase) tower.step(shift, 0.05);
    assert.equal(plane.phase, phase);
  }
  return { tower, shift, id, plane, reach };
}

function placeOnRollout(plane: Aircraft, x: number, speed: number) {
  const [worldX, worldZ] = localToWorld(lane(plane.rwy), [x, 0]);
  Object.assign(plane, {
    phase: 'rolling',
    x: worldX,
    y: 0,
    z: worldZ,
    spd: speed,
  });
  Object.assign(plane.motion, { x, y: 0, spd: speed });
}

test('automatic runway exits follow the first achievable turnoff in runway order', () => {
  const chosen = ['AT72', 'A388'].map((type) => {
    const { tower, shift, id, plane, reach } = flight(type);
    assert.equal(plane.spd, plane.motion.perf.approach);
    assert(tower.command(shift, id, 'land').text);
    reach('rolling');
    const nextExit = tower.pilotSituation(plane).nextExit;
    reach('exiting');
    assert.equal(plane.exitName, nextExit);
    assert(plane.groundSpeed <= plane.motion.perf.exitSpeed + 0.15);
    return plane.exitName;
  });
  assert.deepEqual(chosen, [tango.name, delta.name]);
});

test('a refused named exit suggests the reachable exit and leaves the previous plan intact', () => {
  const { tower, shift, id, plane, reach } = flight('A388');
  assert(tower.command(shift, id, 'land').text);
  reach('rolling');
  assert(
    tower.clearance(shift, id, [
      { action: 'exit', exit: delta.name },
      { action: 'hold', runway: '28L' },
    ]).text,
  );
  const before = structuredClone(shift);
  const rejected = tower.clearance(shift, id, [
    { action: 'exit', exit: tango.name },
    { action: 'handoffGround' },
  ]);
  assert.match(rejected.error, /Unable to make taxiway T/);
  assert.deepEqual(rejected.exitRefusal, {
    exit: tango.name,
    alternative: delta.name,
  });
  assert.deepEqual(shift, before);
  assert(
    !tower
      .actionOptions(plane)
      .some(
        (option) =>
          'actions' in option && option.actions[0].exit === tango.name,
      ),
  );
  while (plane.motion.x >= tango.exit[0][0]) tower.step(shift, 0.05);
  assert.match(
    tower.command(shift, id, 'exit', tango.name).error,
    /passed taxiway T/,
  );
  reach('exiting');
  assert.equal(plane.exitName, delta.name);
});

test('a tight turn can require a speed below the aircraft exit speed', () => {
  const { tower, shift, id, plane } = flight('B738', true, '28L');
  const route = arrivalExits('28L').find(({ name }) => name === tango.name);
  placeOnRollout(plane, route.exit[0][0] + 0.1, plane.motion.perf.exitSpeed);
  assert.deepEqual(tower.command(shift, id, 'exit', tango.name).exitRefusal, {
    exit: tango.name,
    alternative: delta.name,
  });
});

test('a missed last exit leaves the aircraft braking straight and occupying the runway', () => {
  const { tower, shift, id, plane, reach } = flight('B738');
  const speed = 25;
  placeOnRollout(plane, delta.exit[0][0] + 0.1, speed);
  assert.deepEqual(tower.command(shift, id, 'exit', delta.name).exitRefusal, {
    exit: delta.name,
  });
  tower.step(shift, 1);
  assert.equal(plane.phase, 'rolling');
  assert(plane.spd > 0 && plane.spd < speed);
  assert(plane.motion.x < delta.exit[0][0]);
  assert.equal(plane.motion.z, 0);
  reach('runwaystop');
  assert.equal(plane.spd, 0);
  assert(plane.motion.x > 0);
  assert(tower.occupied(shift, runway));
});

test('takeoff roll and go-around climb use the assigned aircraft performance', () => {
  const outcomes = ['AT72', 'A388'].map((type) => {
    const departure = flight(type, false);
    const { tower, shift, id, plane, reach } = departure;
    assert(tower.command(shift, id, 'takeoff').text);
    reach('rolling');
    const started = { t: shift.t, x: plane.motion.x };
    reach('airborne');
    assert(plane.spd >= plane.motion.perf.rotation);

    const arrival = flight(type);
    const previousY = arrival.plane.y;
    assert(arrival.tower.command(arrival.shift, arrival.id, 'around').text);
    arrival.tower.step(arrival.shift, 1);
    assert.equal(arrival.plane.phase, 'goaround');
    assert.equal(arrival.plane.y - previousY, arrival.plane.motion.perf.climb);
    assert(arrival.plane.spd > arrival.plane.motion.perf.approach);
    return { time: shift.t - started.t, distance: started.x - plane.motion.x };
  });
  assert(outcomes[0].time < outcomes[1].time);
  assert(outcomes[0].distance < outcomes[1].distance);
});

test('taxi movement brakes before a sharp traced turn while preserving the route', () => {
  const { plane } = flight('B738', false);
  const taxi = (next: [number, number]) => {
    const p: typeof plane.motion = {
      ...plane.motion,
      x: 0,
      z: 0,
      groundSpeed: plane.motion.perf.taxi,
      route: [[20, 0], next],
    };
    while (p.route.length > 1)
      advanceAircraft(
        p,
        { mode: 'ground', speed: p.perf.taxi, cornering: true },
        0.05,
      );
    assert.deepEqual([p.x, p.z], [20, 0]);
    return p.groundSpeed;
  };
  assert.equal(taxi([40, 0]), plane.motion.perf.taxi);
  assert(taxi([20, 20]) < plane.motion.perf.taxi);
});

test('a coarse simulation step cannot coast past the last braking point', () => {
  for (const dt of [0.05, 0.25, 0.5]) {
    const { tower, shift, id, plane } = flight('A321');
    assert(tower.command(shift, id, 'land').text);
    while (!shift.finished && plane.phase !== 'exiting') tower.step(shift, dt);
    assert.equal(plane.phase, 'exiting');
    assert.equal(plane.exitName, tango.name);
    assert(plane.groundSpeed <= plane.motion.perf.exitSpeed + 0.15);
  }
});

test('threshold roundoff cannot delay touchdown by a tick or advance an aircraft still short', () => {
  const dt = 0.05;
  for (const offset of [-1e-9, 1e-9, 0.001]) {
    const { tower, shift, id, plane } = flight('B738');
    const { threshold } = lane(plane.rwy);
    plane.motion.x = threshold + plane.motion.spd * dt + offset;
    assert(tower.command(shift, id, 'land').text);
    tower.step(shift, dt);
    if (offset === 0.001) {
      assert.equal(plane.phase, 'final');
      assert(plane.y > 0);
    } else {
      assert.equal(plane.phase, 'rolling');
      assert.equal(plane.motion.x, threshold);
      assert.equal(plane.y, 0);
    }
  }
});
