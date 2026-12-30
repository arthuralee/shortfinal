import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../../certification/fixtures/lake.ts';
import {
  scenario as valleyScenario,
  valleyDepartureEntries,
  valleyFlights,
} from '../../../certification/fixtures/valley.ts';
import { createAirportGeometry } from '../../../airports/geometry.ts';
import { defineScenario, type Scenario } from '../../../scenarios/scenario.ts';
import { replayShift } from '../../replay/recording.ts';
import { createTower } from '../../tower.ts';
import type { Point } from '../../types.ts';
import { rankTaxiRoutes, taxiCrossingActivity } from '../recommendations.ts';

const direct = {
  label: 'A',
  taxi: [
    [0, 0],
    [1000, 0],
  ] as Point[],
};
const bypass = {
  label: 'B',
  taxi: [
    [0, 0],
    [300, -100],
    [700, -100],
    [1000, 0],
  ] as Point[],
};

test('taxi recommendations account for distance, turns, crossing delays and nearby traffic', () => {
  assert.equal(rankTaxiRoutes([bypass, direct], [])[0], direct);
  const rightAngle = {
    taxi: [
      [0, 0],
      [150, 0],
      [150, 150],
    ] as Point[],
  };
  const zigzag = {
    taxi: [
      [0, 0],
      [75, 0],
      [75, 75],
      [150, 75],
      [150, 150],
    ] as Point[],
  };
  assert.equal(rankTaxiRoutes([zigzag, rightAngle], [])[0], rightAngle);
  assert.equal(
    rankTaxiRoutes([{ ...direct, crossings: ['09'] }, bypass], [])[0],
    bypass,
  );
  const use09 = taxiCrossingActivity({
    active: ['09'],
    airport: {
      ...sampleDefinition.airport,
      directions: {
        ...sampleDefinition.airport.directions,
        '27': { pavement: '09', reverse: true },
      },
    },
  });
  assert.equal(use09('27'), true);
  const closeAlternatives = {
    taxi: [
      [0, 0],
      [1750, 0],
    ] as Point[],
  };
  const reciprocal = { ...direct, crossings: [{ runway: '27' }] };
  assert.equal(
    rankTaxiRoutes([reciprocal, closeAlternatives], [])[0],
    reciprocal,
  );
  assert.equal(
    rankTaxiRoutes([reciprocal, closeAlternatives], [], use09)[0],
    closeAlternatives,
  );
  const traffic: Point[][] = [
    [[500, 0]],
    [
      [700, 200],
      [700, 40],
    ],
  ];
  for (const path of traffic)
    assert.equal(rankTaxiRoutes([direct, bypass], [path])[0], bypass);
  assert.deepEqual(
    rankTaxiRoutes([direct, bypass], traffic.toReversed()),
    rankTaxiRoutes([bypass, direct], traffic),
  );
  assert.deepEqual(
    rankTaxiRoutes([{ ...direct, label: 'Z' }, direct], [])[0],
    direct,
  );
});

function lakeRoutes(includeTraffic: boolean): Scenario {
  const flight = {
    ...sampleDefinition.traffic[1],
    due: 5,
    departureStand: 's1',
  };
  return {
    ...sampleDefinition,
    traffic: includeTraffic
      ? [
          {
            ...sampleDefinition.traffic[1],
            id: 'second-flight',
            callsign: 'United 77',
          },
          flight,
        ]
      : [flight],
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
            exits: {},
          },
        },
      },
      ground: {
        stands: { s1: { pushback: 'push', departures: { '09': ['join'] } } },
        staging: { '09': { start: 'stage', entries: ['join'] } },
        segments: {
          push: [
            [2200, -460],
            [2100, -320],
          ],
          direct: [
            [2100, -320],
            [1300, -320],
          ],
          stage: [
            [1300, -320],
            [300, -320],
          ],
          bypass: [
            [2100, -320],
            [1700, -420],
            [700, -420],
            [300, -320],
          ],
          join: [
            [300, -320],
            [150, -180],
            [90, -10],
          ],
        },
        turns: {
          push: ['direct', 'bypass'],
          direct: ['stage'],
          stage: ['join'],
          bypass: ['join'],
        },
        taxiways: { direct: ['A'], stage: ['A'], bypass: ['B'], join: ['C'] },
      },
    },
  };
}

test('automated Ground chooses the less congested departure at Lake and replays its route', () => {
  for (const traffic of [false, true]) {
    const tower = createTower(defineScenario(lakeRoutes(traffic)));
    const shift = tower.fresh();
    tower.activate(shift);
    while (shift.t < 70) tower.step(shift, 1);
    const aircraft = shift.planes['UAL 77'];
    assert.equal(aircraft.phase, 'taxiIn');
    assert.equal(aircraft.taxiRoute, traffic ? 'B C' : undefined);
    assert.equal(shift.recording.commands.length, 0);
    assert.deepEqual(replayShift(tower, shift.recording), shift);
  }
});

test('Valley departures use the default entry unless cleared via the shorter intersection', () => {
  const airport = valleyDepartureEntries();
  const rwy = '27';
  const geometry = createAirportGeometry(airport);
  const paths = geometry.groundDepartureOptions('north', rwy);
  const alternate = paths.find(({ entry }) => entry === 'N2')!;
  assert(alternate.length < paths[0].length);

  const departure = {
    ...valleyFlights[1],
    rwy,
    due: 0,
    departureStand: 'north',
  };
  const tower = createTower(valleyScenario(airport, [departure]));
  const { id } = departure;
  const automatic = tower.fresh();
  while (automatic.planes[id]?.phase !== 'holding' && !automatic.finished)
    tower.step(automatic, 0.5);
  const defaultDeparture = automatic.planes[id];
  assert.equal(defaultDeparture.phase, 'holding');
  assert.equal(defaultDeparture.departureEntry, 'Z');
  assert.deepEqual([defaultDeparture.x, defaultDeparture.z], [1460, 100]);
  assert.equal(automatic.recording.commands.length, 0);
  assert.deepEqual(replayShift(tower, automatic.recording), automatic);

  const combined = tower.fresh('combined');
  while (combined.planes[id]?.groundRequest !== 'taxi' && !combined.finished)
    tower.step(combined, 0.5);
  const aircraft = combined.planes[id];
  assert.equal<string>(aircraft.groundRequest, 'taxi');
  assert.equal(tower.previewTaxi(id, 'B N2')!.entry, 'N2');
  assert(tower.command(combined, id, 'taxi', 'B N2').text);
  while (aircraft.groundRequest !== 'tower' && !combined.finished)
    tower.step(combined, 0.5);
  assert.equal(aircraft.groundRequest, 'tower');
  assert.equal(aircraft.departureEntry, 'N2');
  assert.deepEqual([aircraft.x, aircraft.z], [1260, 100]);
  assert(tower.command(combined, id, 'contactTower').text);
  assert(tower.command(combined, id, 'lineup').text);
  while (aircraft.phase !== 'lined' && !combined.finished)
    tower.step(combined, 0.5);
  assert.equal(aircraft.phase, 'lined');
  assert.deepEqual([aircraft.x, aircraft.z], [1230, 0]);
  assert.deepEqual(replayShift(tower, combined.recording), combined);
});

test('a staged departure starts moving on its selected route', () => {
  const scenario = lakeRoutes(false);
  const ground = scenario.airport.ground!;
  ground.staging = { '09': { start: 'stem', entries: ['join'] } };
  ground.segments.stem = [
    [2300, -320],
    [2100, -320],
  ];
  ground.segments.otherPush = [
    [1300, -320],
    [1300, -210],
  ];
  ground.segments.otherLead = [
    [1300, -210],
    [300, -320],
  ];
  ground.turns.stem = ['direct', 'bypass'];
  ground.turns.otherPush = ['otherLead'];
  ground.turns.otherLead = ['join'];
  ground.taxiways!.stem = ['S'];
  ground.taxiways!.otherLead = ['D'];
  ground.stands.s2 = { pushback: 'otherPush', departures: { '09': ['join'] } };
  const template = sampleDefinition.traffic[1];
  scenario.traffic = [
    {
      ...template,
      id: 'second-flight',
      callsign: 'United 77',
      departureStand: 's2',
    },
    { ...template, due: 5 },
  ];
  const tower = createTower(defineScenario(scenario));
  const shift = tower.fresh();
  while (shift.t < 5) tower.step(shift, 1);
  const aircraft = shift.planes[template.id];
  assert.equal(aircraft.taxiRoute, 'S B C');
  const geometry = createAirportGeometry(scenario.airport);
  assert.deepEqual(
    aircraft.motion.route,
    tower
      .previewTaxi(aircraft.id, aircraft.taxiRoute)!
      .taxi.slice(1)
      .map((point) => geometry.worldToLocal(geometry.lane('09'), point)),
  );
});
