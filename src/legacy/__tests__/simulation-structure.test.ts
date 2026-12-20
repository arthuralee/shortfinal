import assert from 'node:assert/strict';
import { ARR, DEP, fresh, step, command, parse } from '../brookhaven/sim.ts';
import { clearance, plan, observe } from '../brookhaven/pilot.ts';
import {
  advanceAircraft,
  resolveMotionTransitions,
} from '../../simulation/movement/aircraft-dynamics.ts';

const where = (p) => [p.x, p.y, p.z, p.heading];
const initial = fresh();
const departure = structuredClone(initial.planes[DEP]);
const departureAt = where(departure);
assert.equal(
  clearance(departure, 'takeoff', null, { runwayBusy: true }).error,
  'Unable, runway occupied.',
);
assert.deepEqual(where(departure), departureAt);
assert(clearance(departure, 'takeoff').text);
assert.deepEqual(where(departure), departureAt);
const departureView = Object.freeze({
  time: 0.05,
  trafficDistance: Infinity,
  runwayBusy: false,
});
const departureBefore = structuredClone(departure);
const control = plan(departure, departureView);
assert.deepEqual(
  departure,
  departureBefore,
  'planning must not mutate the aircraft',
);
assert.equal(control.mode, 'ground');
const motion = advanceAircraft(departure, control, 0.05);
assert.notDeepEqual(
  where(departure),
  departureAt,
  'only the motion pass advances the aircraft',
);
const beforeObserve = where(departure);
observe(departure, departureView, control, motion);
assert.deepEqual(where(departure), beforeObserve);
assert(!motion.routeDone);
resolveMotionTransitions(departure);

const cleared = structuredClone(initial.planes[ARR]);
const decisionBefore = structuredClone(cleared);
const intent = parse(
  'JetBlue two one seven, runway two seven, cleared to land',
  initial.planes,
);
assert.deepEqual(intent, { id: ARR, action: 'land' });
clearance(cleared, intent.action);
assert.equal(cleared.clear, 'land');
assert.deepEqual(where(cleared), where(decisionBefore));

// Two arrivals reach the safety boundary on the same snapshot. The closer
// aircraft gets the reservation; results and event order cannot depend on map order.
function sameTick(reverse) {
  const s = fresh();
  s.spawned = true;
  const jet = s.planes[ARR];
  const other = {
    ...structuredClone(jet),
    id: 'AMERICAN 305',
    x: 857,
    clear: 'land',
  };
  jet.x = 856;
  jet.clear = 'land';
  s.planes[other.id] = other;
  if (reverse)
    s.planes = Object.fromEntries(Object.entries(s.planes).reverse());
  step(s, 0.05);
  assert.equal(jet.phase, 'final');
  assert.equal(other.phase, 'goaround');
  assert.equal(s.conflicts, 1);
  assert(
    s.events.some((e) => e.id === other.id && e.text.includes('going around')),
  );
  return {
    planes: Object.fromEntries(Object.entries(s.planes).sort()),
    events: s.events,
    score: s.score,
  };
}
assert.deepEqual(sameTick(false), sameTick(true));

function shift(reverse) {
  const s = fresh('field');
  if (reverse)
    s.planes = Object.fromEntries(Object.entries(s.planes).reverse());
  command(s, ARR, 'land');
  command(s, 'DELTA 639', 'push');
  for (let i = 0; i < 4400; i++) {
    if (i === 350) command(s, 'DELTA 639', 'taxi');
    if (i === 700) command(s, 'AIRPORT 4', 'cross');
    if (i === 1670) command(s, ARR, 'taxi');
    if (i === 1920) command(s, DEP, 'takeoff');
    if (i === 2000) command(s, 'AMERICAN 305', 'land');
    step(s, 0.05);
  }
  return {
    planes: Object.fromEntries(Object.entries(s.planes).sort()),
    events: s.events,
    score: s.score,
  };
}
assert.deepEqual(shift(false), shift(true));
console.log(
  'PASS: parser, pilot, motion and world contracts; same-tick runway arbitration; replay independent of aircraft iteration order.',
);
