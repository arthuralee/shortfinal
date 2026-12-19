import assert from 'node:assert/strict';
import {
  ARR,
  DEP,
  OPS,
  command,
  fresh,
  step,
  parse,
  followChoices,
  blocksRunway,
} from '../sim.ts';
import { CROSSING } from '../../airports/brookhaven/layout.ts';
import { authorizeCue } from '../../server/voice.ts';
const follower = 'AMERICAN 305',
  delta = 'DELTA 639';
const tick = (s, n) => {
  for (let i = 0; i < n; i++) step(s, 0.05);
};
const wait = (s, predicate, max = 6000) => {
  for (let i = 0; i < max && !predicate(); i++) step(s, 0.05);
  assert(predicate(), 'Expected state never reached');
};

const s = fresh('sequence');
assert.deepEqual(followChoices(s, follower), [ARR]);
assert.deepEqual(followChoices(s, ARR), []);
assert.deepEqual(
  parse(
    'American three zero five, number two, follow JetBlue two seventeen',
    s.planes,
  ),
  { id: follower, action: 'follow', destination: ARR },
);
const clearTxt =
  'American 305 follow JetBlue 217 runway two seven cleared to land';
assert.deepEqual(parse(clearTxt, s.planes), {
  id: follower,
  action: 'followLand',
  destination: ARR,
});
for (const bad of [
  'American 305 follow American 305',
  'American 305 follow JetBlue 217 runway 28 cleared to land',
  'American 305 follow JetBlue 217 then contact departure',
  'American 305 follow Unknown 44',
  'American 305 follow JetBlue 217 and United 2083',
])
  assert(parse(bad, s.planes).error, bad);
assert(command(s, ARR, 'follow', follower).error);
const result = command(s, follower, 'follow', ARR);
assert.match(result.text, /^Traffic in sight, American/);
assert(authorizeCue({ radio: s.events.at(-1).radio, id: follower }));
assert.equal(
  s.planes[follower].clear,
  null,
  'Following is not landing permission',
);
assert.equal(command(s, follower, 'followLand', ARR).error, undefined);
assert.equal(s.planes[follower].clear, 'land');
assert(command(s, ARR, 'land').text);
const initial = s.planes[follower].spd;
// Bounded speed changes when the follower closes towards a slower lead.
s.planes[ARR].x = s.planes[follower].x - 560;
s.planes[ARR].spd = 47;
tick(s, 1);
assert(s.planes[follower].spd < initial);
assert(s.planes[follower].spd >= initial - 1.2 * 0.05 - 0.001);
tick(s, 125);
assert(
  s.planes[follower].spd >= s.planes[follower].perf.approach * 0.9 - 0.001,
);
assert(command(s, ARR, 'around').text);
tick(s, 1);
assert(!s.planes[follower].follow);
assert(
  s.events.some(
    (e) =>
      e.id === follower &&
      e.text.includes('Traffic no longer in sight') &&
      !e.radio,
  ),
);

const g = fresh('field');
assert(command(g, delta, 'push').text);
wait(g, () => g.planes[delta].phase === 'ramp');
const route =
  'Delta six thirty-nine, taxi to North Parking via Alpha, cross runway two seven at Charlie';
assert.deepEqual(parse(route, g.planes), { id: delta, action: 'northTaxi' });
for (const bad of [
  route.replace('Charlie', 'Bravo'),
  route.replace('two seven', 'zero nine'),
  route.replace(', cross runway two seven at Charlie', ''),
  route.replace('Alpha', 'Bravo'),
  route + ' hold position',
])
  assert(parse(bad, g.planes).error, bad);
const taxi = command(g, delta, 'northTaxi');
assert.match(
  taxi.text,
  /Alpha, cross runway two seven at Charlie, North Parking/,
);
assert(
  !g.events.at(-1).radio,
  'unsourced compound readback is game status, not a pilot transmission',
);
// Put the vehicle aside, then hold the runway occupied through Delta's approach.
g.planes[OPS].phase = 'crossed';
g.planes[DEP].phase = 'runwaystop';
g.planes[DEP].z = 0;
wait(g, () => g.planes[delta].phase === 'taxicrosshold');
assert(g.planes[delta].z >= CROSSING.south - 0.001);
tick(g, 200);
assert.equal(g.planes[delta].phase, 'taxicrosshold');
assert.equal(
  g.events.filter(
    (e) => e.id === delta && e.text.includes('traffic on the runway'),
  ).length,
  1,
);
assert(
  g.events.some(
    (e) =>
      e.id === delta &&
      e.radio === 'hold' &&
      authorizeCue({ radio: e.radio, id: e.id }),
  ),
);
// On a newly released runway, a cleared arrival at the short-final guard wins.
g.planes[DEP].phase = 'departed';
g.planes[ARR].phase = 'final';
g.planes[ARR].x = 856;
g.planes[ARR].z = 0;
g.planes[ARR].spd = 55;
g.planes[ARR].clear = 'land';
tick(g, 1);
assert.equal(g.planes[delta].phase, 'taxicrosshold');
g.planes[ARR].phase = 'departed';
wait(g, () => g.planes[delta].phase === 'crossing');
wait(g, () => g.planes[delta].phase === 'parked');
assert.equal(g.planes[delta].x, CROSSING.parkingX);
assert.equal(g.planes[delta].z, CROSSING.parkingZ);
assert(!blocksRunway(g.planes[delta]));
assert(
  g.events.some(
    (e) =>
      e.id === delta &&
      e.text.includes('continuing to North Parking') &&
      !e.radio,
  ),
);
console.log(
  'PASS: named traffic sequencing, real crossing route and readback, runway contention and North Parking.',
);
