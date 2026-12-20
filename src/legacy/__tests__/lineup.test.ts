import assert from 'node:assert/strict';
import {
  ARR,
  DEP,
  OPS,
  blocksRunway,
  command,
  fresh,
  step,
} from '../brookhaven/sim.ts';
import { FINAL_X } from '../brookhaven/layout.ts';
const advanceUntil = (s, condition, max = 3000) => {
  for (let i = 0; i < max && !condition(); i++) step(s, 0.05);
  assert(condition(), 'expected phase never reached');
};
const s = fresh('field'),
  arr = s.planes[ARR],
  dep = s.planes[DEP];
assert(command(s, ARR, 'land').text);
advanceUntil(s, () => arr.x < 854 && arr.phase === 'final');
assert(
  command(s, DEP, 'lineup').error,
  'cannot line up in front of short-final reserve',
);
advanceUntil(s, () => arr.phase === 'rolling' && arr.x < FINAL_X);
assert(blocksRunway(arr));
assert(
  command(s, DEP, 'takeoff').error,
  'line-up exception must not authorize takeoff',
);
assert(
  command(s, OPS, 'cross').error,
  'line-up exception must not authorize crossing',
);
assert(command(s, DEP, 'lineup').text);
assert.equal(s.events.at(-1).radio, 'lineup');
assert.match(s.events.at(-1).text, /^Line up and wait two seven,/);
assert.equal(dep.phase, 'turning');
assert.equal(dep.clear, 'lineup');
advanceUntil(s, () => dep.phase === 'lined');
assert(
  blocksRunway(arr) && blocksRunway(dep),
  'lineup completed before the arrival cleared',
);
assert.equal(dep.spd, 0, 'line and wait may not start takeoff roll');
assert.equal(s.conflicts, 0);
assert(
  command(s, DEP, 'takeoff').error,
  'lined aircraft still may not take off into rollout',
);
advanceUntil(s, () => arr.phase === 'vacated');
assert(command(s, DEP, 'takeoff').text);
assert.equal(dep.phase, 'rolling');
assert.equal(s.conflicts, 0);

for (const [phase, kind, x] of [
  ['rolling', 'landing', FINAL_X],
  ['runwaystop', 'landing', 600],
  ['rolling', 'departure', 600],
  ['crossing', 'landing', 370],
]) {
  const z = fresh(),
    other = z.planes[ARR];
  Object.assign(other, {
    phase,
    kind,
    x,
    y: 0,
    spd: kind === 'departure' ? 0 : other.spd,
  });
  assert(command(z, DEP, 'lineup').error, phase + ' ' + kind);
}
const third = fresh('field');
Object.assign(third.planes[ARR], {
  phase: 'rolling',
  kind: 'landing',
  x: 600,
  y: 0,
});
Object.assign(third.planes[OPS], { phase: 'crossing', z: 0 });
assert(command(third, DEP, 'lineup').error, 'cannot stack a third reservation');

const crossing = fresh('field'),
  lead = crossing.planes[DEP],
  ops = crossing.planes[OPS];
assert(command(crossing, DEP, 'lineup').text);
assert(
  command(crossing, OPS, 'cross').text,
  'Charlie is away from threshold entry',
);
assert(command(crossing, DEP, 'takeoff').error);
advanceUntil(crossing, () => lead.phase === 'lined');
assert(
  command(crossing, DEP, 'takeoff').error,
  'a lined aircraft cannot take off toward the crossing',
);
advanceUntil(crossing, () => ops.phase === 'crossed');
assert.equal(crossing.conflicts, 0);
assert(command(crossing, DEP, 'takeoff').text);

const departure = fresh(),
  front = departure.planes[DEP],
  back = departure.planes['DELTA 639'];
delete departure.planes[ARR];
departure.spawned = true;
assert(command(departure, DEP, 'lineup').text);
advanceUntil(departure, () => front.phase === 'lined');
Object.assign(back, { phase: 'holding', x: 890, z: 69 });
assert(
  command(departure, back.id, 'lineup').error,
  'cannot line up behind a stopped aircraft',
);
assert(command(departure, front.id, 'takeoff').text);
assert(
  command(departure, back.id, 'lineup').error,
  'takeoff clearance is not motion',
);
advanceUntil(departure, () => front.spd > 0);
assert(command(departure, back.id, 'lineup').text);
assert.equal(
  back.phase,
  'lineupwait',
  'hold clear until the entry opens behind the rolling aircraft',
);
advanceUntil(departure, () => back.phase === 'lined');
assert.equal(back.spd, 0);
assert.equal(departure.conflicts, 0);

const atCharlie = fresh('field'),
  stopped = atCharlie.planes[DEP];
Object.assign(stopped, { phase: 'lined', clear: 'lineup', x: 370, z: 0 });
assert(
  command(atCharlie, OPS, 'cross').error,
  'cannot cross through a lined-up aircraft',
);
console.log(
  'PASS: grounded line-up sequencing, separated crossings, and independent takeoff interlocks.',
);
