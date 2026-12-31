import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../../airports/geometry.ts';
import { practice } from '../../../airports/sfo/scenarios/practice.scenario.ts';
import { practiceFlights } from '../../../airports/sfo/scenarios/practice-traffic.ts';
import {
  scenario,
  valleyDepartureEntries,
} from '../../../certification/fixtures/valley.ts';
import { defineScenario } from '../../../scenarios/scenario.ts';
import { SURFACE_SPACING } from '../../movement/aircraft-dynamics.ts';
import { parseGround } from '../../ground-radio.ts';
import { sayCall } from '../../../radio/phraseology/radio-performance.ts';
import { replayShift } from '../../replay/recording.ts';
import { createTower } from '../../tower.ts';
import type { Aircraft, Point, Shift } from '../../types.ts';

function advanceUntil(
  tower: ReturnType<typeof createTower>,
  s: Shift,
  done: () => boolean,
) {
  while (!s.finished && !done()) tower.step(s, 0.25);
  assert.ok(done());
}

function at(p: Aircraft, [x, z]: Point) {
  assert.ok(Math.hypot(p.x - x, p.z - z) < 0.1, [p.x, p.z, x, z].join(', '));
}

test('Valley departure stops short of a taxiway fork and takes the revised runway entry', () => {
  const airport = valleyDepartureEntries();
  const network = airport.ground!;
  network.segments.inner[1] = [1160, 100];
  network.segments.end[0] = [1160, 100];
  network.segments.branch = [
    [1160, 100],
    [1160, 165],
    [1260, 165],
    [1260, 100],
  ];
  network.turns.inner.push('branch');
  network.stands.north.departures['27'] = ['branch', 'end'];
  network.taxiways!.branch = ['H'];
  network.departureEntries!['27'] = { branch: 'N2' };
  const id = 'UAL 55';
  const mission = scenario(airport, [
    {
      id,
      rwy: '27',
      departureStand: 'north',
      due: 0,
      type: 'AT72',
      color: '#fff',
    },
  ]);
  const tower = createTower(mission);
  const s = tower.fresh('combined');
  tower.activate(s);
  const p = s.planes[id];
  advanceUntil(tower, s, () => p.groundRequest === 'taxi');
  assert.ok(tower.execute(s, id, { action: 'taxi', destination: 'B Z' }).text);
  advanceUntil(tower, s, () => p.x > 1040);
  assert.ok(
    tower.execute(s, id, { action: 'holdShortTaxiway', destination: 'H' }).text,
  );
  advanceUntil(tower, s, () => p.x > 1040 && p.groundSpeed === 0);
  assert.ok(1160 - p.x >= SURFACE_SPACING && 1160 - p.x < SURFACE_SPACING + 2);
  const stopped: Point = [p.x, p.z];
  tower.step(s, 10);
  at(p, stopped);
  const revision = { action: 'reviseTaxi', destination: 'B H N2' } as const;
  assert.deepEqual(
    tower
      .actionOptions(p)
      .find(
        (option) =>
          'destination' in option &&
          option.destination === revision.destination,
      ),
    { ...revision, via: 'H N2', turn: { direction: 'right', taxiway: 'H' } },
  );
  const preview = tower.previewTaxi(id, revision.destination, p);
  assert.deepEqual(preview?.taxi[0], stopped);
  assert.deepEqual(preview?.taxi.slice(1, 3), [
    [1160, 100],
    [1160, 165],
  ]);
  const parse = (text: string) =>
    parseGround('United fifty five, ' + text, s.planes, mission, (p) =>
      tower.actionOptions(p, s),
    );
  assert.ok(parse('turn left on Hotel').error);
  assert.ok(parse('taxi via Hotel at Zulu').error);
  const heard = parse('turn right onto taxiway Hotel');
  assert.deepEqual(heard, { id, ...revision });
  assert.deepEqual(parse('right turn Hotel November two'), heard);
  assert.ok(parse('right turn Hotel November three').error);
  assert.ok(parse('left turn Hotel November two').error);
  assert.ok(tower.transmit(s, '', heard).text);
  assert.equal(s.events.at(-1)?.destination, 'H N2');
  advanceUntil(tower, s, () => p.groundRequest === 'tower');
  assert.equal(p.departureEntry, 'N2');
  at(p, createAirportGeometry(airport).departureQueue('27', 'N2').at(-1)!);
  assert.equal(s.conflicts, 0);
  assert.deepEqual(replayShift(tower, s.recording), s);
});

test('SFO arrival can revise the remaining taxi from its hold but cannot recapture a passed branch', () => {
  const rwy = '28L';
  const exitName = 'E';
  const arrivalStand = 'concourse-e';
  const mission = defineScenario({
    ...practice,
    active: ['28L', '28R'],
    duration: 1800,
    traffic: [{ ...practiceFlights[0], rwy, arrivalStand }],
  });
  const geometry = createAirportGeometry(mission.airport);
  const exit = geometry
    .arrivalExits(rwy)
    .find((candidate) => candidate.name === exitName)!;
  const tower = createTower(mission);
  const s = tower.fresh('combined');
  tower.activate(s);
  const [p] = Object.values(s.planes);
  assert.ok(tower.execute(s, p.id, { action: 'land', runway: rwy }).text);
  advanceUntil(tower, s, () => p.phase === 'rolling');
  assert.ok(
    tower.execute(s, p.id, {
      actions: [
        { action: 'exit', exit: exitName },
        ...exit.crossings.map(({ runway }) => ({
          action: 'cross' as const,
          runway,
        })),
        { action: 'handoffGround' },
      ],
    }).text,
  );
  advanceUntil(tower, s, () => p.groundRequest === 'taxi');
  assert.ok(
    tower.execute(s, p.id, { action: 'taxi', destination: 'B K A' }).text,
  );
  assert.ok(
    tower.execute(s, p.id, { action: 'holdShortTaxiway', destination: 'D' })
      .text,
  );
  tower.step(s, 10);
  advanceUntil(tower, s, () => p.groundSpeed === 0);
  const stopped: Point = [p.x, p.z];
  tower.step(s, 10);
  at(p, stopped);
  const alternative = 'B D A';
  assert.deepEqual(
    tower
      .actionOptions(p)
      .find(
        (option) =>
          'destination' in option && option.destination === alternative,
      ),
    {
      action: 'reviseTaxi',
      destination: alternative,
      via: 'D A',
      turn: { direction: 'left', taxiway: 'D' },
    },
  );
  const preview = tower.previewTaxi(p.id, alternative, p);
  assert.deepEqual(preview?.taxi[0], stopped);
  assert.deepEqual(preview?.crossings, []);
  const turn = sayCall(p.callsign) + ', turn left on Delta';
  const parsed = parseGround(turn, s.planes, mission, (p) =>
    tower.actionOptions(p, s),
  );
  assert.deepEqual(parsed, {
    id: p.id,
    action: 'reviseTaxi',
    destination: alternative,
  });
  assert.ok(tower.transmit(s, turn, parsed).text);
  assert.match(s.events.at(-1)!.text, /Taxi via Delta Al(?:ph|f)a/);
  advanceUntil(
    tower,
    s,
    () =>
      !tower
        .actionOptions(p)
        .some(
          (option) =>
            'action' in option &&
            option.action === 'reviseTaxi' &&
            option.destination === 'B K A',
        ),
  );
  assert.ok(
    tower.execute(s, p.id, { action: 'reviseTaxi', destination: 'B K A' })
      .error,
  );
  advanceUntil(tower, s, () => p.phase === 'parked');
  const parking = geometry
    .groundArrivalOptions(rwy, exitName, arrivalStand)
    .find(({ label }) => label === alternative)!
    .taxi.at(-1)!;
  at(p, parking);
  assert.equal(p.controller, 'ramp');
  assert.equal(s.conflicts, 0);
  assert.deepEqual(replayShift(tower, s.recording), s);
});

test('SFO departure amendment keeps the next runway crossing after an earlier crossing', () => {
  const id = 'UAL 55';
  const rwy = '28L';
  const departureStand = 'concourse-c';
  const mission = defineScenario({
    ...practice,
    active: Object.keys(practice.airport.directions),
    duration: 1200,
    traffic: [{ id, rwy, departureStand, due: 0, type: 'B739', color: '#fff' }],
  });
  const geometry = createAirportGeometry(mission.airport);
  const tower = createTower(mission);
  const s = tower.fresh('combined');
  tower.activate(s);
  const p = s.planes[id];
  advanceUntil(tower, s, () => p.groundRequest === 'taxi');
  assert.ok(
    tower.execute(s, id, { action: 'taxi', destination: 'A G L F C' }).text,
  );
  advanceUntil(tower, s, () => p.groundRequest === 'crossing');
  assert.equal(p.holdShortRunway, '01L');
  assert.ok(tower.execute(s, id, { action: 'contactTower' }).text);
  assert.ok(
    tower.execute(s, id, {
      actions: [
        { action: 'cross', runway: '01L' },
        { action: 'handoffGround' },
      ],
    }).text,
  );
  advanceUntil(
    tower,
    s,
    () => p.controller === 'ground' && p.phase === 'taxiIn',
  );
  const destination = 'A G L F F2';
  const preview = tower.previewTaxi(id, destination, p);
  assert.deepEqual(preview?.crossings, ['01R']);
  assert.equal(preview?.entry, 'F2');
  const route = geometry
    .groundDepartureOptions(departureStand, rwy)
    .find(({ label }) => label === destination)!;
  assert.ok(tower.execute(s, id, { action: 'reviseTaxi', destination }).text);
  advanceUntil(tower, s, () => p.groundRequest === 'crossing');
  assert.equal(p.holdShortRunway, '01R');
  at(p, route.taxi[route.crossings[1].from]);
  tower.step(s, 10);
  at(p, route.taxi[route.crossings[1].from]);
  assert.ok(tower.execute(s, id, { action: 'contactTower' }).text);
  assert.ok(
    tower.execute(s, id, {
      actions: [
        { action: 'cross', runway: '01R' },
        { action: 'handoffGround' },
      ],
    }).text,
  );
  advanceUntil(tower, s, () => p.groundRequest === 'tower');
  at(p, route.taxi.at(-1)!);
  assert.equal(s.conflicts, 0);
  assert.deepEqual(replayShift(tower, s.recording), s);
});
