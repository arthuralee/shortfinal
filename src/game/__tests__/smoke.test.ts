import assert from 'node:assert/strict';
import { fresh, parse, command, step, ARR, DEP, blocksRunway } from '../sim.ts';
const safe = () => {
  const s = fresh(),
    tick = (dt) => {
      for (let i = 0; i < Math.round(dt * 20); i++) step(s, 0.05);
    };
  assert.deepEqual(
    parse('JetBlue two one seven, runway two seven, cleared to land', s.planes),
    { id: ARR, action: 'land' },
  );
  assert.deepEqual(parse('Jet Blue to one seven cleared to land', s.planes), {
    id: ARR,
    action: 'land',
  });
  assert.deepEqual(
    parse('United 2083 runway 27 cleared for takeoff', s.planes),
    { id: DEP, action: 'takeoff' },
  );
  for (const called of [
    'United twenty eighty-three',
    'United two zero eight three',
    'United 20-83',
  ])
    assert.deepEqual(
      parse(called + ' runway two seven cleared for takeoff', s.planes),
      { id: DEP, action: 'takeoff' },
      called,
    );
  for (const name of [
    'JBU217',
    'Jet Blue flight 217',
    'JetBlue two 17',
    'JBU 2 one seven',
  ])
    assert.deepEqual(
      parse(name + ' clear to land runway 27', s.planes),
      { id: ARR, action: 'land' },
      name,
    );
  assert.equal(
    parse('United 20 eighty three line up and wait, UAL2083', s.planes).action,
    'lineup',
  );
  for (const misheard of [
    'Shot 3270 runway 27 clear to land',
    'Chapel Hill 27 runway 27 cleared to land',
    '會議圖案一二三',
  ])
    assert(parse(misheard, s.planes).error, misheard);
  assert(parse('JetBlue two 18 cleared to land', s.planes).error);
  assert(
    parse('JetBlue 217 confirm cleared to land runway 27', s.planes).error,
  );
  assert(
    parse('United twenty eighty-three two, cleared for takeoff', s.planes)
      .error,
  );
  assert(
    parse('United twenty eighty-four, cleared for takeoff', s.planes).error,
  );
  assert(
    parse(
      'United twenty eighty-three, JetBlue two seventeen, cleared for takeoff',
      s.planes,
    ).error,
  );

  assert.deepEqual(
    parse(
      'Delta six three nine taxi to runway two seven via Alpha hold short runway two seven',
      s.planes,
    ),
    { id: 'DELTA 639', action: 'taxi', destination: 'hold' },
  );
  for (const bad of [
    'cleared to land',
    'JetBlue 218 cleared to land',
    'JetBlue 217 cleared to land runway 22',
    'JetBlue 217 not cleared to land',
    'JetBlue 217, United 2083, cleared to land',
    'Delta 639 taxi via Bravo',
  ])
    assert(parse(bad, s.planes).error, bad);
  assert(command(s, ARR, 'land').text);
  assert(command(s, 'DELTA 639', 'push').text);
  tick(106);
  assert.equal(s.planes[ARR].phase, 'vacated');
  assert(command(s, ARR, 'taxi').text);
  assert(command(s, DEP, 'takeoff').text);
  assert(command(s, 'AMERICAN 305', 'land').text);
  tick(35);
  assert.equal(s.planes[DEP].phase, 'airborne');
  assert(command(s, DEP, 'handoff').text);
  tick(90);
  assert.equal(s.planes['AMERICAN 305'].phase, 'vacated');
  assert.equal(s.planes[ARR].phase, 'parked');
  assert.equal(s.conflicts, 0);
  assert.equal(s.moved, 2);
  return s.events;
};
assert.deepEqual(safe(), safe());
const s = fresh();
command(s, DEP, 'lineup');
command(s, ARR, 'land');
for (let i = 0; i < 1900; i++) step(s, 0.05);
assert(s.conflicts >= 1);
console.log(
  'PASS: voice grammar, complete arrival/departure flow, deterministic rerun, conflict detection.',
);

const advance = (state, dt) => {
  for (let i = 0; i < Math.round(dt * 20); i++) step(state, 0.05);
};
const field = fresh('field');
assert.deepEqual(
  parse('Airport four at Charlie cross runway two seven', field.planes),
  { id: 'AIRPORT 4', action: 'cross' },
);
assert.deepEqual(
  parse('Airport 4 cross runway twenty seven at Charlie', field.planes),
  { id: 'AIRPORT 4', action: 'cross' },
);
assert(parse('Airport 4 cross runway two seven at Bravo', field.planes).error);
assert(
  parse('United 2083 runway 27 right cleared for takeoff', field.planes).error,
);
assert(
  parse('JetBlue 217 cleared to land runway 27 and runway 22', field.planes)
    .error,
);
assert(
  parse('United 2083 contact departure one two five point seven', field.planes)
    .error,
);
assert(parse('United 2083 contact departure 125.7', field.planes).error);
assert.equal(
  parse('United 2083 contact departure 124.700', field.planes).action,
  'handoff',
);
assert.equal(
  parse('United 2083 contact departure one two four point seven', field.planes)
    .action,
  'handoff',
);
assert.equal(
  parse('United 2083 cleared for take-off runway 27', field.planes).action,
  'takeoff',
);
assert.equal(
  parse('JetBlue 217 continue approach runway 27', field.planes).action,
  'continue',
);
assert.equal(
  command(field, ARR, 'continue').text,
  'Approach continues; landing not cleared.',
);
assert.equal(field.planes[ARR].clear, null);
assert(command(field, 'AIRPORT 4', 'cross').text);
advance(field, 28);
assert.equal(field.planes['AIRPORT 4'].phase, 'crossed');
assert.equal(field.moved, 1);
assert.equal(field.conflicts, 0);
assert(
  field.events.some((e) => e.id === 'AIRPORT 4' && e.radio === 'crossClear'),
);

const late = fresh('late');
assert(command(late, ARR, 'land').text);
advance(late, 48);
assert(command(late, 'AMERICAN 305', 'land').text);
advance(late, 48);
assert(
  late.events.some((e) => e.id === ARR && e.text.includes('Unable Bravo')),
);
assert(
  late.events.some(
    (e) => e.id === 'AMERICAN 305' && e.text.includes('going around'),
  ),
);
assert.equal(late.planes[DEP].phase, 'holding');
for (let i = 0; i < 3600 && late.planes['AMERICAN 305'].phase !== 'final'; i++)
  step(late, 0.05);
assert.equal(late.planes['AMERICAN 305'].phase, 'final');
assert.equal(late.planes['AMERICAN 305'].retries, 1);
assert(command(late, 'AMERICAN 305', 'land').text);
advance(late, 42);
assert.equal(late.conflicts, 1);
assert(late.events.some((e) => e.id === 'AMERICAN 305' && e.kind === 'touch'));
console.log(
  'PASS: vehicle crossing and clear report, next exit, go-around and return, restrictive phraseology.',
);

// Same starting traffic plus different actual clearances must give different trajectories.
const fly = (state, seconds) => {
  const prev = new Map();
  for (let i = 0; i < Math.round(seconds * 20); i++) {
    step(state, 0.05);
    const frames = Object.values(state.planes);
    const on = frames.filter(blocksRunway);
    if (on.length > 1) {
      const cross = on.find((p) => p.phase === 'crossing'),
        waiting = on.find(
          (p) => p.clear === 'lineup' && ['turning', 'lined'].includes(p.phase),
        );
      assert(
        on.length === 2 &&
          cross &&
          waiting &&
          Math.abs(cross.x - waiting.x) > 450,
        'overlapping runway users',
      );
    }
    for (const p of frames) {
      assert(p.y >= 0 && Number.isFinite(p.x) && Number.isFinite(p.z));
      const old = prev.get(p.id);
      if (old && p.phase !== 'resequence')
        assert(
          Math.hypot(p.x - old.x, p.y - old.y, p.z - old.z) < 5,
          'position jumped ' + p.id + ' ' + p.phase,
        );
      if (old && old.phase === 'resequence')
        assert(
          Math.hypot(p.x - old.x, p.y - old.y, p.z - old.z) < 5,
          'rejoin teleported',
        );
      if (old && old.phase === 'rolling' && p.phase === 'exiting')
        assert(
          p.groundSpeed <= p.perf.exitSpeed + 0.2,
          'exit at excessive speed',
        );
      prev.set(p.id, { x: p.x, y: p.y, z: p.z, phase: p.phase });
    }
  }
  return state;
};
const standard = fresh();
assert(command(standard, ARR, 'land').text);
fly(standard, 105);
assert.equal(standard.planes[ARR].exit, 'Bravo');
const alternate = fresh();
assert.deepEqual(
  parse('JetBlue two one seven, exit at Delta', alternate.planes),
  { id: ARR, action: 'exitDelta' },
);
assert(command(alternate, ARR, 'exitDelta').text);
assert(command(alternate, ARR, 'land').text);
fly(alternate, 121);
assert.equal(alternate.planes[ARR].exit, 'Delta');
assert(!alternate.events.some((e) => e.text.includes('Unable Bravo')));
const noLand = fresh();
command(noLand, ARR, 'continue');
fly(noLand, 85);
assert(!noLand.events.some((e) => e.kind === 'touch'));
assert(
  noLand.events.some((e) => e.text === 'JetBlue two seventeen, going around.'),
);
const shared = fresh('field');
assert(command(shared, DEP, 'lineup').text);
assert(
  command(shared, 'AIRPORT 4', 'cross').text,
  'Charlie is separate from the departure entry',
);
assert.equal(shared.planes['AIRPORT 4'].phase, 'crossing');
assert(command(shared, ARR, 'land').text);
fly(shared, 100);
assert(!shared.events.some((e) => e.kind === 'touch'));
assert(
  shared.events.some(
    (e) => e.kind === 'alert' && e.text.includes('Runway occupied'),
  ),
);
const route = fresh(),
  ground = 'DELTA 639';
assert(command(route, ground, 'push').text);
fly(route, 17);
assert.equal(route.planes[ground].phase, 'ramp');
assert(command(route, ground, 'taxi').text);
fly(route, 6);
assert.equal(
  parse('Delta 639 stop where you are', route.planes).action,
  'holdpos',
);
assert(command(route, ground, 'holdpos').text);
fly(route, 5);
const stopped = route.planes[ground];
assert.equal(stopped.phase, 'stopped');
assert(stopped.route.length > 0);
const pos = [stopped.x, stopped.z];
fly(route, 4);
assert.deepEqual([stopped.x, stopped.z], pos);
assert(command(route, ground, 'takeoff').error);
assert.equal(
  parse('Delta 639 continue taxiing', route.planes).action,
  'resume',
);
assert(command(route, ground, 'resume').text);
fly(route, 8);
assert(Math.hypot(stopped.x - pos[0], stopped.z - pos[1]) > 18);
assert.deepEqual([route.planes[DEP].x, route.planes[DEP].z], [890, 69]);
const rejoinCase = fresh();
fly(rejoinCase, 255);
assert(rejoinCase.events.some((e) => e.id === ARR && e.radio === 'visual'));
console.log(
  'PASS: independent motion, braking and resume, alternate exit, runway interlocks, continuity and rolling speed envelope.',
);

assert(parse('Delta 639 taxi to cargo ramp', fresh().planes).error);
assert(command(route, ground, 'taxi', 'park').error);
const quickerBrake = fresh('late');
quickerBrake.planes[ARR].perf.brake = 2.8;
assert(command(quickerBrake, ARR, 'land').text);
fly(quickerBrake, 90);
assert.equal(
  quickerBrake.planes[ARR].exit,
  'Bravo',
  'braking changes outcome on the same shift',
);
assert(!quickerBrake.events.some((e) => e.text.includes('Unable Bravo')));
const depart = fresh();
assert(command(depart, DEP, 'lineup').text);
fly(depart, 27);
assert.equal(depart.planes[DEP].phase, 'lined');
assert.equal(depart.planes[DEP].y, 0);
assert(command(depart, DEP, 'takeoff').text);
let rotated = false;
for (let i = 0; i < 600; i++) {
  step(depart, 0.05);
  const p = depart.planes[DEP];
  if (p.y > 0) {
    assert(p.spd >= p.perf.rotation);
    rotated = true;
    break;
  }
  assert(blocksRunway(p));
}
assert(rotated, 'lift-off must follow acceleration to rotation speed');
advance(depart, 8);
assert.equal(depart.planes[DEP].phase, 'airborne');
assert.deepEqual(
  depart.events.filter((e) => e.id === DEP && e.radio).map((e) => e.radio),
  ['lineup', 'takeoff'],
  'no unsolicited pilot airborne report',
);
assert(command(depart, DEP, 'handoff').text);
assert.equal(
  depart.events.at(-1).radio,
  'departure',
  'pilot speaks after the actual handoff',
);

for (const mode of ['evening', 'field', 'sequence', 'late']) {
  const s = fresh(mode);
  let guard = null;
  for (let i = 0; i < 1600; i++) {
    step(s, 0.05);
    if (s.planes[ARR].phase === 'goaround') {
      guard = s.t;
      break;
    }
  }
  const prompt = s.events.find(
    (e) => e.id === ARR && e.radio === 'confirmLand',
  );
  assert(
    guard >= 46,
    mode + ' first arrival has less than 46 seconds from check-in',
  );
  assert(
    prompt && guard - prompt.t >= 22,
    mode + ' confirmation comes too late',
  );
  assert(
    s.events.some(
      (e) => e.id === ARR && e.text === 'JetBlue two seventeen, going around.',
    ),
  );
}
console.log(
  'PASS: every opening arrival gives at least 46 seconds; confirmation leaves at least 22 seconds.',
);
