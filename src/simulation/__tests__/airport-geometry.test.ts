import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { pathsConflict } from '../ground/spacing.ts';
import { register } from '../../scenarios/scenario.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { createTower } from '../tower.ts';

import { airport, scenario } from '../../certification/fixtures/valley.ts';

const arrival = {
  id: 'UAL 55',
  rwy: '27',
  arrival: true,
  due: 0,
  // A short-field test aircraft uses the fixture's 45 m/s approach.
  type: 'TEST',
  color: '#fff',
};

test('short reciprocal runway uses independent offsets, negative exits and shared pavement occupancy', () => {
  const field = airport();
  const g = createAirportGeometry(field);
  assert.deepEqual(
    ['27', '09'].map((id) => {
      const { threshold, entry, exit, lateExit, clear } = g.lane(id);
      return [threshold, entry, exit, lateExit, clear];
    }),
    [
      [1440, 1460, 860, 530, 48],
      [1380, 1440, 820, 480, 62],
    ],
  );
  assert.equal(g.protectedArea('27').clear, 62);
  assert.equal(g.protectedArea('27'), g.protectedArea('09'));
  const tower = createTower(scenario(field, [arrival]));
  assert.deepEqual(tower.mission.runwayIntersections.get('27'), ['18']);
  assert.deepEqual(tower.mission.runwayIntersections.get('09'), ['18']);
  assert(!tower.mission.runwayIntersections.has('26'));
  const shift = tower.fresh();
  const p = shift.planes[arrival.id];
  assert(tower.command(shift, p.id, 'land').text);
  let sawIntersection = false;
  let sawExitBetweenClearances = false;
  while (!shift.finished && p.phase !== 'vacated') {
    tower.step(shift, 0.05);
    if (p.phase === 'rolling') {
      assert(tower.occupied(shift, '27'));
      assert(tower.occupied(shift, '09'));
      if (Math.abs(p.x - 750) < 42) {
        assert(tower.occupied(shift, '18'));
        sawIntersection = true;
      }
    }
    if (p.phase === 'exiting' && p.z < -48 && p.z > -62) {
      assert(tower.occupied(shift, '27'));
      assert(tower.occupied(shift, '09'));
      sawExitBetweenClearances = true;
    }
  }
  assert.equal(p.phase, 'vacated');
  assert(p.z <= -62);
  assert.equal(tower.occupied(shift, '27'), false);
  assert.equal(tower.occupied(shift, '09'), false);
  assert(sawExitBetweenClearances);
  // The default exit is just before the intersection. A separate fixture
  // below moves the exit farther down the runway to exercise the intersection.
  assert.equal(sawIntersection, false);
  assert(tower.command(shift, p.id, 'handoffGround').text);
  while (!shift.finished) tower.step(shift, 0.05);
  assert.equal(p.phase, 'parked');
});

test('perpendicular runway indication uses the finite physical intersection', () => {
  const field = airport();
  field.directions['27'].layout.exit = 1000;
  field.directions['27'].layout.lateExit = 1200;
  const tower = createTower(scenario(field, [arrival]));
  const shift = tower.fresh();
  assert(tower.command(shift, arrival.id, 'land').text);
  let crossing = false;
  let after = false;
  while (!shift.finished && !after) {
    tower.step(shift, 0.05);
    const p = shift.planes[arrival.id];
    if (p.phase !== 'rolling') continue;
    if (p.x > 805) assert.equal(tower.occupied(shift, '18'), false);
    if (p.x > 720 && p.x < 780) {
      assert(tower.occupied(shift, '18'));
      crossing = true;
    }
    if (p.x < 695) {
      assert.equal(tower.occupied(shift, '18'), false);
      after = true;
    }
  }
  assert(crossing && after);
});

test('signed fallback intersects parallel pavement and rejects an impossible perpendicular turn', () => {
  const field = airport();
  field.directions['27'].cross = '26';
  const [parallel] = createAirportGeometry(field).arrivalExits('27');
  assert.deepEqual(parallel.exit.at(-1), [805, -155]);
  assert.deepEqual(parallel.crossings[0].points, [[805, -251]]);
  field.directions['27'].cross = '18';
  assert.throws(() => scenario(field), /trace the taxiway explicitly/);
});

test('arrival holds before each configured crossing and follows a compound plan in route order', () => {
  const field = airport();
  field.directions['27'].routes = {
    entry: { queue: [[1430, 100]], feed: [[1460, 100]], line: [[1420, 0]] },
    exits: {
      A: {
        exit: [
          [860, 0],
          [840, -12],
          [818, -45],
          [805, -95],
        ],
        crossings: [
          {
            runway: '26',
            points: [
              [805, -175],
              [805, -255],
            ],
          },
          {
            runway: '25',
            points: [
              [805, -300],
              [805, -475],
            ],
          },
        ],
        ground: [[720, -490]],
      },
    },
  };
  const tower = createTower(scenario(field, [arrival]));
  const shift = tower.fresh();
  const p = shift.planes[arrival.id];
  const stepUntil = (reached: () => boolean) => {
    while (!shift.finished && !reached()) tower.step(shift, 0.05);
    assert(reached(), p.phase);
  };
  assert.deepEqual(tower.mission.arrivalCrossings.get('27'), [['26', '25']]);
  assert(tower.command(shift, p.id, 'land').text);
  stepUntil(() => p.phase === 'holdingCross');
  assert.equal(p.nextCrossingRunway, '26');
  assert.equal(p.z, -155);
  assert(!tower.occupied(shift, '26'));
  assert(tower.command(shift, p.id, 'cross', '25').error);
  const parsed = tower.parse(
    'United 55 cross runway 26 then cross runway 25 then contact ground',
    shift.planes,
  );
  assert(parsed.actions);
  const start = shift.events.length;
  assert.equal(
    tower.clearance(shift, p.id, parsed.actions).text,
    'Cross two six, cross two five, over to ground, United fifty five.',
  );
  const event = shift.events.at(-1);
  assert.equal(event.t, shift.t);
  const cue = readbackCue(shift.mode, event);
  const registry = register([tower.mission]);
  const line = authorizeCue(cue, registry);
  assert(line);
  const matches = compileReadbackValidation(line.text, line.readbackContext);
  assert(matches(line.text));
  assert(!matches(line.text.replace('two five', 'two six')));
  assert.equal(
    authorizeCue(
      { ...cue, actions: [parsed.actions[1], parsed.actions[0]] },
      registry,
    ),
    null,
  );
  assert(tower.occupied(shift, '26'));
  stepUntil(() => p.phase === 'parked');
  assert.equal(shift.conflicts, 0);
  assert.deepEqual(
    shift.events.slice(start).filter((e) => e.radio),
    [event],
  );
  assert.deepEqual(
    shift.events
      .filter(({ text }) => text.includes('crossed and clear'))
      .map(({ text }) => text),
    ['Runway 26 crossed and clear.', 'Runway 25 crossed and clear.'],
  );
  assert.deepEqual([p.x, p.z], [720, -490]);

  const groundShift = tower.fresh();
  const taxiing = groundShift.planes[arrival.id];
  assert(tower.command(groundShift, taxiing.id, 'land').text);
  while (!groundShift.finished && taxiing.phase !== 'holdingCross')
    tower.step(groundShift, 0.05);
  assert(tower.command(groundShift, taxiing.id, 'handoffGround').text);
  tower.step(groundShift, 1);
  assert.equal(taxiing.controller, 'ground');
  assert(!tower.available(taxiing).includes('cross'));
  for (const runway of ['26', '25']) {
    while (!groundShift.finished && taxiing.crossingRequest !== runway)
      tower.step(groundShift, 0.05);
    assert.equal(taxiing.crossingRequest, runway);
    const call = groundShift.events.findLast(
      (e) => e.radio === 'requestCrossing',
    );
    const position = { taxiway: 'A' };
    assert.deepEqual(call.position, runway === '26' ? position : undefined);
    const cue = readbackCue(groundShift.mode, call);
    assert.ok(authorizeCue(cue, registry));
    if (runway === '25')
      assert.equal(authorizeCue({ ...cue, position }, registry), null);
    assert.equal(taxiing.controller, 'tower');
    assert.equal<string>(taxiing.phase, 'holdingCross');
    assert(!tower.occupied(groundShift, runway));
    const hold = [taxiing.x, taxiing.z];
    for (let i = 0; i < 80; i++) tower.step(groundShift, 0.05);
    assert.deepEqual([taxiing.x, taxiing.z], hold);
    assert.equal(groundShift.moved, 0);
    assert(tower.command(groundShift, taxiing.id, 'cross', runway).text);
    assert(tower.occupied(groundShift, runway));
    while (!groundShift.finished && taxiing.phase === 'crossing')
      tower.step(groundShift, 0.05);
    assert.equal(taxiing.controller, 'tower');
    assert(tower.command(groundShift, taxiing.id, 'handoffGround').text);
    assert(!tower.occupied(groundShift, runway));
  }
  while (!groundShift.finished) tower.step(groundShift, 0.05);
  assert.equal(taxiing.phase, 'parked');
  assert.deepEqual([taxiing.x, taxiing.z], [720, -490]);
  assert.deepEqual(
    groundShift.events
      .filter((e) => e.radio === 'requestCrossing')
      .map((e) => e.rwy),
    ['26', '25'],
  );
  assert.equal(groundShift.moved, 1);
  assert.equal(groundShift.score, 100);
});

test('ground validation rejects missing joins and unmarked or unreachable crossings', () => {
  const field = airport();
  field.ground = {
    turns: { push: ['west'], west: ['through'], through: ['east'] },
    stands: {
      A1: {
        pushback: 'push',
        departures: { '27': ['east'] },
      },
    },
    segments: {
      push: [
        [480, 120],
        [500, 100],
      ],
      west: [
        [500, 100],
        [690, 100],
      ],
      through: [
        [690, 100],
        [810, 100],
      ],
      east: [
        [810, 100],
        [1460, 100],
      ],
    },
    crossings: { through: '18' },
  };
  const departure = { ...arrival, arrival: false, departureStand: 'A1' };
  assert.deepEqual(
    scenario(field, [departure]).groundRoutes.get(departure.id).crossings,
    [{ runway: '18', from: 1, to: 2 }],
  );
  field.ground.segments.east[1] = [1450, 100];
  assert.throws(() => scenario(field, [departure]), /hold join/);
  field.ground.segments.east[1] = [1460, 100];
  field.ground.segments.through[0] = [700, 100];
  assert.throws(
    () => scenario(field, [departure]),
    /Disconnected ground segment.*through/,
  );
  field.ground.segments.through[0] = [690, 100];
  delete field.ground.crossings.through;
  assert.throws(
    () => scenario(field, [departure]),
    /Unmarked ground crossing.*18/,
  );
});

test('runway validation rejects exits out of rollout order or missing a usable rollout', () => {
  const field = airport();
  field.directions['27'].layout.lateExit = 500;
  assert.throws(() => scenario(field), /Invalid runway positions.*27/);
  field.directions['27'].layout.lateExit = 1020;
  field.directions['27'].layout.threshold = 700;
  assert.throws(() => scenario(field), /Invalid runway positions.*27/);
});

test('reciprocal lineups reserve the same pavement and conflict once cleared toward each other', () => {
  const departures = [
    { ...arrival, id: 'UAL 56', rwy: '27', arrival: false },
    { ...arrival, id: 'UAL 57', rwy: '09', arrival: false },
  ];
  const tower = createTower(scenario(airport(), departures));
  const shift = tower.fresh();
  const lead = shift.planes[departures[0].id];
  assert.equal(lead.phase, 'taxiIn');
  while (!shift.finished && lead.phase === 'taxiIn') tower.step(shift, 0.05);
  assert.equal(lead.phase, 'holding');
  assert(!tower.occupied(shift, '09'));
  assert(tower.command(shift, departures[0].id, 'lineup').text);
  assert(tower.occupied(shift, '09'));
  assert.equal(shift.conflicts, 0);
  assert(tower.command(shift, departures[1].id, 'lineup').text);
  while (
    !shift.finished &&
    !Object.values(shift.planes).every((p) => p.phase === 'lined')
  )
    tower.step(shift, 0.05);
  assert(Object.values(shift.planes).every((p) => p.phase === 'lined'));
  assert(tower.occupied(shift, '27'));
  assert.equal(shift.conflicts, 0);
  assert(tower.command(shift, departures[1].id, 'takeoff').text);
  tower.step(shift, 0.05);
  assert.equal(shift.conflicts, 1);
  assert(shift.activeConflict);
});

test('a reciprocal crossing past a lineup still requires physical separation', () => {
  const tower = createTower(
    scenario(airport(), [
      { ...arrival, id: 'UAL 56', arrival: false, rwy: '09' },
      { ...arrival, id: 'UAL 55', arrival: false, rwy: '18' },
    ]),
  );
  const shift = tower.fresh();
  const departure = shift.planes['UAL 56'];
  const crossing = shift.planes['UAL 55'];
  assert(tower.command(shift, departure.id, 'lineup').text);
  while (departure.phase === 'turning' && !shift.finished)
    tower.step(shift, 0.05);
  assert.equal(departure.phase, 'lined');
  const { lane, worldToLocal } = createAirportGeometry(tower.mission.airport);
  const placeCrossing = (x: number) => {
    const local = (z: number) => worldToLocal(lane(crossing.rwy), [x, z]);
    [crossing.motion.x, crossing.motion.z] = local(0);
    crossing.motion.route = [local(100)];
    crossing.phase = 'crossing';
    crossing.crossingRunway = '27';
  };
  placeCrossing(500);
  crossing.motion.route.push(
    worldToLocal(lane(crossing.rwy), [departure.x, 70]),
  );
  tower.step(shift, 0.05);
  assert.equal(
    shift.conflicts,
    0,
    'taxi after clearing the pavement is independent',
  );
  const converging = structuredClone(shift);
  converging.planes[crossing.id].motion.route = [
    worldToLocal(lane(crossing.rwy), [departure.x, 0]),
    worldToLocal(lane(crossing.rwy), [departure.x, 100]),
  ];
  tower.step(converging, 0.05);
  assert.equal(converging.conflicts, 1);
  assert(!converging.separationFailure);
  placeCrossing(departure.x + 20);
  tower.step(shift, 0.05);
  assert(shift.separationFailure);
  assert.equal(shift.conflicts, 1);
  assert(shift.finished);
});

test('a traced connector can cross a perpendicular runway after leaving the arrival strip', () => {
  const field = airport();
  field.directions['27'].routes = {
    entry: {
      queue: [[1430, 100]],
      feed: [[1460, 100]],
      line: [[1420, 0]],
    },
    exits: {
      B: {
        exit: [
          [860, 0],
          [830, -15],
          [814, -50],
          [805, -85],
        ],
        crossings: [
          {
            runway: '18',
            points: [
              [730, -85],
              [690, -85],
            ],
          },
        ],
        ground: [[670, -65]],
      },
    },
  };
  const tower = createTower(scenario(field, [arrival]));
  const shift = tower.fresh();
  const p = shift.planes[arrival.id];
  assert(tower.command(shift, p.id, 'land').text);
  while (!shift.finished && p.phase !== 'holdingCross') tower.step(shift, 0.05);
  assert.equal(p.phase, 'holdingCross');
  assert.deepEqual([p.x, p.z], [795, -85]);
  assert(!tower.occupied(shift, '18'));
  assert(tower.command(shift, p.id, 'cross', '18').text);
  assert(tower.occupied(shift, '18'));
  while (!shift.finished && p.crossingRunway) tower.step(shift, 0.05);
  assert.equal(p.crossedRunway, '18');
  assert(!tower.occupied(shift, '18'));
});

test('crossing requests account for the space between waypoints on apron routes', () => {
  const path: [number, number][] = [
    [-200, 0],
    [200, 0],
  ];
  assert(
    pathsConflict(path, [
      [0, -200],
      [0, 200],
    ]),
  );
  assert(pathsConflict(path, [[0, 78]]));
  assert(
    !pathsConflict(path, [
      [0, 80],
      [0, 200],
    ]),
  );
  assert(
    !pathsConflict(path, [
      [300, 0],
      [400, 0],
    ]),
  );
});

test('a 737 on the short field rolls past both unreachable exits and stays on the runway', () => {
  const tower = createTower(
    scenario(airport(), [{ ...arrival, type: 'B738' }]),
  );
  const shift = tower.fresh();
  const p = shift.planes[arrival.id];
  assert(tower.command(shift, p.id, 'land').text);
  while (!shift.finished && p.phase !== 'runwaystop') tower.step(shift, 0.05);
  assert.equal(p.phase, 'runwaystop');
  assert.equal(p.spd, 0);
  assert(p.motion.x > 0 && p.motion.x < 530);
  assert.equal(p.motion.z, 0);
  assert(tower.occupied(shift, '09'));
  assert(tower.occupied(shift, '27'));
  assert.equal(shift.moved, 0);
});
