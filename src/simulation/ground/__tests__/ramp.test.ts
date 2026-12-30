import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../../certification/fixtures/lake.ts';
import { defineScenario, type Scenario } from '../../../scenarios/scenario.ts';
import { createTower } from '../../tower.ts';
import { replayShift } from '../../replay/recording.ts';
import { createAirportGeometry } from '../../../airports/geometry.ts';

function lakeRamp(): Scenario {
  return {
    ...sampleDefinition,
    duration: 500,
    traffic: [{ ...sampleDefinition.traffic[0], arrivalStand: 's1' }],
    airport: {
      ...sampleDefinition.airport,
      directions: {
        '09': {
          pavement: '09',
          routes: {
            entry: {
              queue: [[2910, 90]],
              feed: [[2910, 60]],
              line: [[2872, 0]],
            },
            exits: {
              A: {
                exit: [
                  [1350, 0],
                  [1345, 20],
                  [1345, 200],
                ],
                ground: [[1200, 200]],
              },
            },
          },
        },
      },
      ground: {
        stands: {
          s1: {
            parking: 'parking',
            pushback: 'push',
            departures: { '09': ['out'] },
          },
        },
        segments: {
          push: [
            [2200, -280],
            [2100, -180],
          ],
          out: [
            [2100, -180],
            [1800, -180],
            [150, -180],
            [90, -10],
          ],
          inbound: [
            [1800, -120],
            [2000, -120],
            [2100, -180],
          ],
          parking: [
            [2100, -180],
            [2200, -280],
          ],
        },
        turns: { push: ['out'], inbound: ['parking'] },
        arrivals: { '09': { A: ['inbound'] } },
      },
    },
  };
}

test('Lake arrival taxis to the Ramp boundary, parks once and replays both transfers', () => {
  const mission = defineScenario(lakeRamp());
  const tower = createTower(mission);
  const s = tower.fresh();
  const [p] = Object.values(s.planes);
  tower.activate(s);
  assert(tower.command(s, p.id, 'land').text);
  while (p.phase !== 'vacated' && !s.finished) tower.step(s, 0.05);
  assert(tower.command(s, p.id, 'handoffGround').text);
  assert.equal<string>(p.controller, 'ground');
  assert.equal(p.exitName, 'A');
  while (p.controller !== 'ramp' && !s.finished) tower.step(s, 0.05);
  assert.equal(p.controller, 'ramp');
  assert.equal(p.phase, 'taxi');
  assert.deepEqual([p.x, p.z], [2100, -180]);
  assert.equal(s.moved, 0);
  assert.equal(s.score, 0);
  assert.deepEqual(tower.available(p), []);
  assert(tower.command(s, p.id, 'handoffGround').error);
  while (!s.finished) tower.step(s, 0.05);
  assert.equal(p.phase, 'parked');
  assert.deepEqual([p.x, p.z], [2200, -280]);
  assert.equal(s.score, 100);
  assert.equal(s.moved, 1);
  assert.equal(s.recording.commands.length, 2);
  assert.deepEqual(replayShift(tower, s.recording), s);
});

test('Ramp releases a departure to Ground at the end of pushback', () => {
  const scenario = lakeRamp();
  scenario.traffic = [{ ...sampleDefinition.traffic[1], departureStand: 's1' }];
  const tower = createTower(defineScenario(scenario));
  const s = tower.fresh();
  const [p] = Object.values(s.planes);
  assert.equal(p.controller, 'ramp');
  while (p.phase !== 'taxiIn' && !s.finished) {
    assert.equal(p.controller, 'ramp');
    tower.step(s, 0.05);
  }
  assert.equal(p.controller, 'ground');
  assert.deepEqual([p.x, p.z], [2100, -180]);
  assert.equal(s.recording.commands.length, 0);
  assert.equal(s.events.filter((e) => e.radio).length, 0);
});

test('each usable exit must reach the assigned stand through permitted turns', () => {
  const scenario = lakeRamp();
  const ground = scenario.airport.ground!;
  const exits = scenario.airport.directions['09'].routes!.exits!;
  exits.B = {
    ...exits.A,
    exit: [
      [1050, 0],
      [1000, 200],
    ],
  };
  assert.throws(
    () => defineScenario(scenario),
    /Missing arrival route.*B to s1/,
  );
  delete exits.B;
  ground.turns.inbound = [];
  assert.throws(() => defineScenario(scenario), /Forbidden ground turn/);
  ground.turns.inbound = ['parking'];
  ground.segments.inbound[0][0]++;
  assert.throws(() => defineScenario(scenario), /Disconnected arrival exit/);
  ground.segments.inbound[0][0]--;
  ground.segments.parking[1][0]++;
  assert.throws(() => defineScenario(scenario), /Disconnected arrival stand/);
});

test('arrival alternatives require legal turns and distinct spoken names', () => {
  const scenario = lakeRamp();
  const ground = scenario.airport.ground!;
  const options = () =>
    createAirportGeometry(scenario.airport).groundArrivalOptions(
      '09',
      'A',
      's1',
    );
  ground.segments.alternative = [
    [1800, -120],
    [1850, -400],
    [2100, -180],
  ];
  ground.arrivals!['09'].A.push('alternative');
  ground.taxiways = {
    inbound: ['B'],
    alternative: ['B'],
    parking: [],
    out: ['D'],
  };
  assert.deepEqual(
    options().map((r) => r.label),
    ['B'],
  );
  ground.turns.alternative = ['parking'];
  assert.throws(options, /Ambiguous taxi route/);
  ground.taxiways.alternative = ['C'];
  assert.deepEqual(
    options().map((r) => r.label),
    ['B', 'C'],
  );
  assert.deepEqual(options()[1].segments, ['alternative', 'parking']);
  delete ground.segments.alternative;
  assert.throws(options, /Invalid ground junction/);
});

test('the link between a runway exit and the stand network cannot slip across a runway', () => {
  const scenario = lakeRamp();
  scenario.airport.directions['09'].routes!.exits!.A.ground.unshift([
    1300, -100,
  ]);
  assert.throws(() => defineScenario(scenario), /Unmarked ground crossing/);
});

test('an arrival cannot inherit an automatic crossing from a marked departure link', () => {
  const scenario = lakeRamp();
  const ground = scenario.airport.ground!;
  ground.segments.parking = [
    [2100, -180],
    [2100, 200],
  ];
  ground.segments.push[0] = [2100, 200];
  ground.segments.push.splice(1, 0, [3100, 200], [3100, -180]);
  ground.crossings = { parking: '09' };
  assert.throws(
    () => createAirportGeometry(scenario.airport),
    /Unexpected runway crossing/,
  );
});

test('the stand stays reserved from inbound taxi through parking before a departure can spawn', () => {
  const scenario = lakeRamp();
  scenario.traffic.push({
    ...sampleDefinition.traffic[1],
    departureStand: 's1',
    due: 150,
  });
  const tower = createTower(defineScenario(scenario));
  const s = tower.fresh();
  const [p] = Object.values(s.planes);
  tower.activate(s);
  assert(tower.command(s, p.id, 'land').text);
  while (p.phase !== 'vacated' && !s.finished) tower.step(s, 0.05);
  assert(tower.command(s, p.id, 'handoffGround').text);
  assert(s.t < 150, String(s.t));
  while (p.phase !== 'parked' && !s.finished) {
    assert(!s.planes['UAL 77']);
    tower.step(s, 0.05);
  }
  assert(s.t > 150, String(s.t));
  assert.equal(s.moved, 1);
  tower.step(s, 0.05);
  assert.equal(s.planes['UAL 77'].phase, 'gate');
  assert.equal(s.conflicts, 0);
});

test('only automated parking can extend a fixed shift and the extra time is bounded', () => {
  function finish(grace: number, transfer: boolean) {
    const tower = createTower(
      defineScenario({
        ...lakeRamp(),
        duration: 150,
        fullDuration: true,
        parkingGrace: grace,
      }),
    );
    const s = tower.fresh();
    const [p] = Object.values(s.planes);
    assert(tower.command(s, p.id, 'land').text);
    while (p.phase !== 'vacated' && !s.finished) tower.step(s, 0.05);
    if (transfer) assert(tower.command(s, p.id, 'handoffGround').text);
    while (!s.finished && s.t < 300) tower.step(s, 0.05);
    assert(s.finished);
    assert.deepEqual(replayShift(tower, s.recording), s);
    return s;
  }
  assert.throws(() => finish(Infinity, true), /Invalid parking grace/);
  const waiting = finish(120, false);
  assert.equal(waiting.shiftDuration, 150);
  assert.equal(waiting.moved, 0);
  const timeout = finish(1, true);
  assert(Math.abs(timeout.t - 151) < 1e-6);
  assert.equal(timeout.moved, 0);
  const complete = finish(120, true);
  assert(complete.t > 150 && complete.t < 270);
  assert.equal(complete.moved, 1);
});

test('automated Ground steers an arrival around a busy taxiway without recording an extra command', () => {
  for (const busy of [false, true]) {
    const scenario = lakeRamp();
    const ground = scenario.airport.ground!;
    ground.segments.bypass = [
      [1800, -120],
      [1940, -250],
      [2100, -180],
    ];
    ground.turns.bypass = ['parking'];
    ground.arrivals!['09'].A.push('bypass');
    ground.taxiways = {
      out: ['D'],
      inbound: ['B'],
      bypass: ['C'],
      parking: [],
      south: ['S'],
    };
    ground.segments.apron = [
      [1970, -120],
      [1970, -340],
    ];
    ground.segments.south = [
      [1970, -340],
      [150, -180],
      [90, -10],
    ];
    ground.stands.s2 = { pushback: 'apron', departures: { '09': ['south'] } };
    ground.turns.apron = ['south'];
    if (busy)
      scenario.traffic.push({
        ...sampleDefinition.traffic[1],
        departureStand: 's2',
        due: 113,
      });
    const tower = createTower(defineScenario(scenario));
    const s = tower.fresh();
    tower.activate(s);
    const [p] = Object.values(s.planes);
    assert.ok(tower.command(s, p.id, 'land').text);
    while (p.phase !== 'vacated' && !s.finished) tower.step(s, 0.5);
    assert.ok(tower.command(s, p.id, 'handoffGround').text);
    assert.equal(p.taxiRoute, busy ? 'C' : 'B');
    assert.equal(s.recording.commands.length, 2);
    assert.deepEqual(replayShift(tower, s.recording), s);
  }
});

test('Lake Ramp waits for taxi traffic before starting a released pushback', () => {
  const scenario = lakeRamp();
  const ground = scenario.airport.ground!;
  ground.segments.pushSouth = [
    [2010, -340],
    [2010, -190],
  ];
  ground.segments.outSouth = [
    [2010, -190],
    [1400, -290],
    [150, -180],
    [90, -10],
  ];
  ground.turns.pushSouth = ['outSouth'];
  ground.stands.s2 = {
    pushback: 'pushSouth',
    departures: { '09': ['outSouth'] },
  };
  scenario.traffic.push({
    ...sampleDefinition.traffic[1],
    departureStand: 's2',
  });
  const tower = createTower(defineScenario(scenario));
  const s = tower.fresh('combined');
  const [arrival, departure] = Object.values(s.planes);
  tower.activate(s);
  assert.ok(tower.execute(s, departure.id, { action: 'holdPushback' }).text);
  assert.ok(tower.command(s, arrival.id, 'land').text);
  while (arrival.phase !== 'vacated' && !s.finished) tower.step(s, 0.5);
  assert.ok(tower.command(s, arrival.id, 'handoffGround').text);
  assert.ok(tower.execute(s, arrival.id, { action: 'taxi' }).text);
  assert.ok(tower.execute(s, departure.id, { action: 'releasePushback' }).text);
  const moved = s.t + 5;
  while (s.t < moved && !s.finished) tower.step(s, 0.5);
  assert.equal(departure.phase, 'gate');
  assert.equal(departure.controller, 'ramp');
  assert.equal(departure.pushbackHeld, undefined);
  while (departure.groundRequest !== 'taxi' && !s.finished) {
    tower.step(s, 0.5);
    assert(Math.hypot(arrival.x - departure.x, arrival.z - departure.z) >= 80);
  }
  assert.equal(departure.phase, 'taxiIn');
  assert.equal(departure.controller, 'ground');
  assert.equal(s.conflicts, 0);
  assert.equal(s.recording.commands.length, 5);
  assert.deepEqual(replayShift(tower, s.recording), s);
});
