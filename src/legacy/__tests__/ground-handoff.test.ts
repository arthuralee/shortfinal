import assert from 'node:assert/strict';
import {
  ARR,
  DEP,
  available,
  blocksRunway,
  command,
  fresh,
  parse,
  step,
} from '../brookhaven/sim.ts';
import { pilotCue } from '../brookhaven/pilot-radio.ts';
const s = fresh();
assert.deepEqual(parse('JetBlue 217 contact ground', s.planes), {
  id: ARR,
  action: 'handoffGround',
});
assert.deepEqual(
  parse(
    'JetBlue two seventeen switch to ground one two one point seven',
    s.planes,
  ),
  { id: ARR, action: 'handoffGround' },
);
assert.deepEqual(parse('JetBlue 217 contact ground 121.70', s.planes), {
  id: ARR,
  action: 'handoffGround',
});
assert(parse('JetBlue 217 contact ground 124.7', s.planes).error);
assert(
  parse('JetBlue 217 contact departure and contact ground', s.planes).error,
);
assert(command(s, ARR, 'handoffGround').error);
assert(command(s, ARR, 'land').text);
const advanceUntil = (p, max) => {
  for (let i = 0; i < max && !p(); i++) step(s, 0.05);
  assert(p());
};
advanceUntil(() => s.planes[ARR].phase === 'rolling', 1600);
assert.equal(
  command(s, ARR, 'handoffGround').error,
  'Wait until the arrival is clear of the runway.',
);
advanceUntil(() => s.planes[ARR].phase === 'vacated', 1200);
assert(available(s.planes[ARR]).includes('handoffGround'));
assert.equal(
  command(s, ARR, 'handoffGround').text,
  'Over to ground, JetBlue two seventeen.',
);
assert(pilotCue({ id: ARR, radio: s.events.at(-1).radio }));
assert(!available(s.planes[ARR]).length);
advanceUntil(() => s.planes[ARR].phase === 'parked', 1500);
assert.equal(s.moved, 1);
assert.equal(s.conflicts, 0);

for (const preferredExit of [null, 'Delta']) {
  const game = fresh('sequence'),
    id = 'AMERICAN 305',
    p = game.planes[id];
  if (preferredExit) assert(command(game, id, 'exit' + preferredExit).text);
  assert(command(game, id, 'land').text);
  const order = parse('American 305 contact ground.', game.planes);
  const radio = () => command(game, order.id, order.action);
  let last;
  while (game.t < 170 && p.phase !== 'vacated') {
    if (p.phase === 'exiting') {
      assert(blocksRunway(p));
      assert.equal(
        radio().error,
        'Wait until the arrival is clear of the runway.',
      );
      last = p.z;
    }
    step(game, 0.05);
  }
  assert(last < 48 && p.z >= 48 && p.z < 50);
  assert(!blocksRunway(p) && p.phase === 'vacated' && p.route.length > 0);
  if (preferredExit) assert.equal(p.exit, preferredExit);
  const before = p.z;
  step(game, 0.05);
  assert(p.z > before, 'aircraft keeps moving on the exit taxiway');
  assert.equal(radio().text, 'Over to ground, American three zero five.');
  for (let i = 0; i < 2400 && p.phase !== 'parked'; i++) step(game, 0.05);
  assert.equal(p.phase, 'parked');
  assert.equal(game.conflicts, 0);
}

const t = fresh();
assert.deepEqual(
  parse(
    'United twenty eighty three runway two seven clear for takeoff',
    t.planes,
  ),
  { id: DEP, action: 'takeoff' },
);
assert.match(
  parse('United 28, runway two seven, cleared for takeoff.', t.planes).error,
  /Heard United 28\./,
);
const flight283 = { ...t.planes, 'UNITED 283': { phase: 'holding' } };
for (const spoken of ['twenty-eight three', 'twenty eight three']) {
  const tx = 'United ' + spoken + ' runway two seven cleared for takeoff.';
  assert.deepEqual(parse(tx, t.planes), {
    error: 'Say again, with the full callsign.',
  });
  assert.deepEqual(parse(tx, flight283), {
    error: 'Say again, with the full callsign.',
  });
}
for (const spoken of ['two eighty-three', 'two eight three', '283']) {
  const tx = 'United ' + spoken + ' runway two seven cleared for takeoff.';
  assert.match(parse(tx, t.planes).error, /Heard United 283\./);
  assert.deepEqual(parse(tx, flight283), {
    id: 'UNITED 283',
    action: 'takeoff',
  });
}
assert.deepEqual(
  parse('United twenty eighty three cleared for takeoff', flight283),
  { id: DEP, action: 'takeoff' },
);
assert.equal(t.planes[DEP].phase, 'holding');
console.log(
  'PASS: ground handoff clears only after exiting and taxis via existing routing; rapid grouped callsigns stay exact.',
);

const combined = fresh(),
  incoming = combined.planes[ARR];
assert(command(combined, ARR, 'land').text);
const chain = parse(
  'JetBlue 217 exit at Delta and contact ground 121.7',
  combined.planes,
);
assert.deepEqual(chain, {
  id: ARR,
  action: 'exitDelta',
  then: 'handoffGround',
});
assert(
  parse('JetBlue 217 exit Delta and contact ground 124.7', combined.planes)
    .error,
);
assert(
  parse(
    'JetBlue 217 exit Delta and contact ground American 305 cleared to land',
    combined.planes,
  ).error,
);
assert(
  command(combined, chain.id, chain.action, chain.destination, chain.then).text,
);
for (let i = 0; i < 3200 && !incoming.groundHandoff; i++) {
  assert(!combined.events.some((e) => e.id === ARR && e.radio === 'ground'));
  step(combined, 0.05);
}
assert.equal(incoming.exit, 'Delta');
assert(incoming.groundHandoff && !blocksRunway(incoming));
assert.equal(combined.events.at(-1).radio, 'ground');

const aborted = fresh(),
  abortedArrival = aborted.planes[ARR];
assert(command(aborted, ARR, 'exitDelta', undefined, 'handoffGround').text);
assert.equal(abortedArrival.afterVacate, 'handoffGround');
assert(command(aborted, ARR, 'around').text);
assert.equal(abortedArrival.afterVacate, null);
console.log(
  'PASS: paired runway exit and ground handoff; go-around cancels the deferred handoff.',
);
