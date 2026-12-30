import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { session } from '../../session/registry.ts';
import type { Aircraft, Shift } from '../types.ts';

const tower = session('sfoSchedule@609+3');
const { lane, localToWorld, worldToLocal, arrivalExits } =
  createAirportGeometry(tower.mission.airport);
const dt = 0.05;

function runUntil(shift: Shift, time: number) {
  while (shift.t < time && !shift.finished)
    tower.step(shift, Math.min(dt, time - shift.t));
}

function traffic() {
  const shift = tower.fresh();
  runUntil(shift, Math.max(...shift.schedule.map(({ due }) => due)));
  assert.equal(Object.keys(shift.planes).length, 3);
  return shift;
}

function compareInsertionOrders(initial: Shift, play: (shift: Shift) => void) {
  const [a, b, c] = Object.keys(initial.planes);
  const results = [
    [a, b, c],
    [c, b, a],
    [b, c, a],
  ].map((ids) => {
    const shift = structuredClone(initial);
    const entries = ids.map((id) => [id, shift.planes[id]] as const);
    shift.planes = Object.fromEntries(entries);
    assert.deepEqual(Object.keys(shift.planes), ids);
    play(shift);
    for (const [id, plane] of entries) assert.equal(shift.planes[id], plane);
    return shift;
  });
  assert.deepEqual(results[1], results[0]);
  assert.deepEqual(results[2], results[0]);
}

function place(p: Aircraft, x: number, z: number, spd = 0) {
  const [worldX, worldZ] = localToWorld(lane(p.rwy), [x, z]);
  Object.assign(p, { x: worldX, y: 0, z: worldZ, spd });
  Object.assign(p.motion, { x, y: 0, z, spd, route: [] });
}

test('parallel SFO arrivals give identical touchdown events and positions in any plane order', () => {
  const initial = traffic();
  const arrivals = initial.schedule.filter(({ arrival }) => arrival);
  assert.deepEqual(
    arrivals.map(({ flight }) => flight),
    ['ACA562', 'AAL2758'],
  );
  assert.equal(arrivals[0].second, arrivals[1].second);

  compareInsertionOrders(initial, (shift) => {
    tower.activate(shift);
    for (const { id } of arrivals)
      assert(tower.command(shift, id, 'land').text);
    runUntil(shift, arrivals[0].second - shift.clockStart + 55);
    const touchdowns = shift.events.filter((e) =>
      e.text.startsWith('Touchdown'),
    );
    assert.deepEqual(
      touchdowns.map(({ id }) => id),
      arrivals.map(({ id }) => id).sort(),
    );
    assert.equal(touchdowns[0].t, touchdowns[1].t);
    assert.equal(shift.conflicts, 0);
  });
});

test('simultaneous named turnoffs share one exit until the start of a later tick', () => {
  const initial = traffic();
  const arrivals = initial.schedule.filter(({ arrival }) => arrival);
  const [first, second] = arrivals.map(({ id }) => id).sort();
  const turnoff = (p: Aircraft) =>
    arrivalExits(p.rwy).find(({ name }) => name === 'T');
  const a = turnoff(initial.planes[first]);
  const b = turnoff(initial.planes[second]);
  assert.equal(a.resource, b.resource);
  for (const { id } of arrivals) {
    const p = initial.planes[id];
    p.phase = 'rolling';
    place(p, turnoff(p).exit[0][0], 0);
  }

  compareInsertionOrders(initial, (shift) => {
    const lead = shift.planes[first];
    const waiting = shift.planes[second];
    for (const { id } of arrivals)
      assert(tower.command(shift, id, 'exit', 'T').text);
    tower.step(shift, dt);
    assert.equal<string>(lead.phase, 'exiting');
    assert.equal(waiting.phase, 'rolling');
    assert.equal(waiting.motion.x, b.exit[0][0]);
    assert.equal(waiting.spd, 0);

    const deadline = shift.t + 120;
    while (lead.phase !== 'vacated' && shift.t < deadline && !shift.finished)
      tower.step(shift, dt);
    assert(tower.command(shift, lead.id, 'handoffGround').text);
    assert(lead.arrivalTaxi);
    while (
      lead.motion.route.length > lead.arrivalTaxi.afterExit &&
      shift.t < deadline &&
      !shift.finished
    )
      tower.step(shift, dt);
    assert.equal(lead.motion.route.length, lead.arrivalTaxi.afterExit);
    assert.equal(lead.phase, 'taxi');
    assert.equal(
      waiting.phase,
      'rolling',
      'Tango was occupied at the start of this tick',
    );
    tower.step(shift, dt);
    assert.equal(waiting.phase, 'exiting');
    assert.equal(shift.moved, 0);
    assert.equal(shift.score, 0);
    assert.equal(shift.conflicts, 0);
  });

  compareInsertionOrders(initial, (shift) => {
    const lead = shift.planes[second];
    const other = shift.planes[first];
    assert(tower.command(shift, lead.id, 'exit', 'T').text);
    tower.step(shift, dt);
    assert.equal(lead.phase, 'exiting');
    assert.equal(other.phase, 'rolling');
    assert.equal(other.exitName, 'D');
  });
});

test('a taxi follower leaves the tick-start gap in front of it', () => {
  const initial = traffic();
  const [first, second] = initial.schedule
    .filter(({ arrival }) => arrival)
    .map(({ id }) => id)
    .sort();
  for (const [id, x] of [
    [first, 1100],
    [second, 1180],
  ] as const) {
    const p = initial.planes[id];
    p.rwy = '28L';
    p.phase = 'taxi';
    p.controller = 'ground';
    place(p, x, 150);
    p.motion.route = [[900, 150]];
    p.groundSpeed = p.motion.groundSpeed = 12;
  }
  compareInsertionOrders(initial, (shift) => {
    const lead = shift.planes[first];
    const follower = shift.planes[second];
    tower.step(shift, dt);
    assert(lead.motion.x < 1100);
    assert(Math.abs(follower.motion.x - 1180) < 1e-7);
    tower.step(shift, dt);
    assert(follower.motion.x < 1180);
    assert.equal(shift.conflicts, 0);
  });
});

test('a changed rollout exit can put a crossing in the path of an arrival', () => {
  const initial = traffic();
  const arrivals = initial.schedule.filter(({ arrival }) => arrival);
  const landing = initial.planes[arrivals.find((p) => p.rwy === '28L').id];
  const crossing = initial.planes[arrivals.find((p) => p.rwy === '28R').id];
  landing.phase = 'rolling';
  place(landing, 2300, 0, 30);
  crossing.phase = 'crossing';
  crossing.crossingRunway = '28L';
  const crossAt = (z: number) =>
    worldToLocal(lane('28R'), localToWorld(lane('28L'), [1280, z]));
  place(crossing, ...crossAt(-30));
  crossing.motion.route = [crossAt(100)];

  compareInsertionOrders(initial, (shift) => {
    assert(tower.command(shift, landing.id, 'exit', 'E').text);
    tower.step(shift, dt);
    assert.equal(shift.conflicts, 0);
    assert(tower.command(shift, landing.id, 'exit', 'D').text);
    tower.step(shift, dt);
    assert(shift.activeConflict);
    assert.equal(shift.conflicts, 1);
    assert(tower.command(shift, landing.id, 'exit', 'E').text);
    tower.step(shift, dt);
    assert(!shift.activeConflict);
    assert.equal(shift.conflicts, 1);
  });
});

test('simultaneous conflicts score the same and report the closest encounter', () => {
  const initial = traffic();
  const ids = Object.keys(initial.planes).sort();
  for (const [i, x] of [2000, 2030, 2040].entries()) {
    const p = initial.planes[ids[i]];
    p.phase = 'holding';
    p.rwy = '28L';
    place(p, x, 0);
  }
  compareInsertionOrders(initial, (shift) => {
    tower.step(shift, dt);
    assert.equal(shift.finished, true);
    assert.deepEqual(shift.separationFailure.airplanes, ids.slice(1));
    assert(Math.abs(shift.separationFailure.distance - 10) < 1e-7);
    assert.equal(shift.score, 0);
    assert.equal(shift.conflicts, 3);
    assert.deepEqual(
      shift.runwayConflicts.map((pair) => JSON.parse(pair)),
      [
        [ids[0], ids[1]],
        [ids[0], ids[2]],
        [ids[1], ids[2]],
      ],
    );
  });
});

test('a fast close pass is charged once per encounter while safe spacing and slow taxi are exempt', () => {
  const initial = traffic();
  const [a, b, c] = Object.values(initial.planes);
  for (const p of [a, b, c]) {
    p.phase = 'holding';
    p.rwy = '28L';
  }
  place(c, 1600, 200);
  place(a, 1000, 200, 30);
  place(b, 1055, 200);
  compareInsertionOrders(initial, (s) => {
    const first = s.planes[a.id],
      second = s.planes[b.id];
    tower.step(s, dt);
    assert.equal(s.evaluation.nearMisses, 0);
    first.phase = 'rolling';
    first.clear = 'takeoff';
    place(first, 1000, 200, 30);
    tower.step(s, dt);
    tower.step(s, dt);
    assert.equal(s.evaluation.nearMisses, 0);
    assert.equal(s.score, 0);
    place(second, 1080, 200);
    tower.step(s, dt);
    place(second, 1055, 200);
    tower.step(s, dt);
    assert.equal(s.evaluation.nearMisses, 0);
    place(second, 1110, 200);
    tower.step(s, dt);
    assert.equal(s.score, -150);
    assert.equal(s.evaluation.nearMisses, 1);
    place(second, 1055, 200);
    tower.step(s, dt);
    assert.equal(s.evaluation.nearMisses, 1);
    assert.equal(s.evaluation.closePairs.length, 1);
    place(second, first.motion.x + 35, 200);
    tower.step(s, dt);
    assert(s.separationFailure);
    assert.equal(s.evaluation.nearMisses, 1);
    assert.equal(
      s.events.filter((e) => e.text.includes('passed within')).length,
      1,
    );
    assert.equal(s.score, 0);
  });
});
