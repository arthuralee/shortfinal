import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { certifyAirport } from '../content.ts';
import { airport, valleyDepartureEntries } from '../fixtures/valley.ts';

function valleyApron() {
  const field = airport();
  field.ground = {
    stands: {
      north: { pushback: 'push', departures: { '27': ['east'] } },
    },
    segments: {
      push: [
        [1000, 160],
        [1000, 100],
      ],
      spine: [
        [1000, 100],
        [1200, 100],
      ],
      east: [
        [1200, 100],
        [1460, 100],
      ],
      bypass: [
        [1200, 100],
        [1300, 180],
        [1460, 100],
      ],
    },
    turns: { push: ['spine'], spine: ['east'] },
  };
  return field;
}

test('a coincident endpoint cannot authorize a turn on an alternate or staging path', () => {
  const field = valleyApron();
  const ground = field.ground!;
  certifyAirport(field);
  const alternate = { start: 'spine', entries: ['bypass'] };
  ground.stands.north.departures['27'].push('bypass');
  assert.equal(createAirportGeometry(field).groundPaths().length, 1);
  ground.staging = { '27': alternate };
  assert.throws(
    () => createAirportGeometry(field).groundDeparture(undefined, '27'),
    /No ground departure route/,
  );
  ground.turns.spine.push('bypass');
  assert.throws(
    () => createAirportGeometry(field).groundPaths(),
    /Missing taxiway/,
  );
  ground.taxiways = { spine: ['A'], east: ['A'], bypass: ['B'] };
  assert.equal(createAirportGeometry(field).groundPaths().length, 3);
  alternate.entries.push('east');
  const geometry = createAirportGeometry(field);
  assert.deepEqual(
    geometry.groundDepartureOptions(undefined, '27').map((r) => r.label),
    ['A', 'A B'],
  );
  assert.deepEqual(
    geometry.groundDepartureOptions('north', '27').map((r) => r.segments),
    geometry.groundDepartureOptions(undefined, '27').map((r) => r.segments),
  );
  certifyAirport(field);
});

test('certification checks unused links, pushback direction and segment geometry', () => {
  const field = valleyApron();
  const ground = field.ground!;
  ground.turns.bypass = ['spine'];
  assert.throws(() => certifyAirport(field), /Disconnected ground segment/);
  ground.turns.bypass = ['missing'];
  assert.throws(() => certifyAirport(field), /Disconnected ground segment/);
  ground.segments.loop = [
    [1460, 100],
    [1000, 160],
  ];
  ground.turns.bypass = ['loop'];
  ground.turns.loop = ['push'];
  assert.throws(() => certifyAirport(field), /Disconnected ground segment/);
  delete ground.turns.loop;
  ground.segments.loop = [
    [1460, 100],
    [1460, 100],
  ];
  assert.throws(() => certifyAirport(field), /Invalid ground segment/);
});

test('even an unused segment must stay outside the wider reciprocal protection area', () => {
  const field = valleyApron();
  const ground = field.ground!;
  ground.segments.bypass[1] = [1300, 62];
  certifyAirport(field);
  ground.segments.bypass[1] = [1300, 60];
  assert.throws(() => certifyAirport(field), /Unmarked ground crossing.*09/);
  ground.crossings = { bypass: '27' };
  assert.throws(() => certifyAirport(field), /Invalid ground crossing.*27/);
});

test('one marked crossing cannot authorize a second traversal of the same runway', () => {
  const field = valleyApron();
  const ground = field.ground!;
  ground.segments.bypass = [
    [1200, 100],
    [1200, -100],
    [1460, -100],
    [1460, 100],
  ];
  ground.crossings = { bypass: '27' };
  assert.throws(() => certifyAirport(field), /Repeated ground crossing.*27/);
});

test('departure routing skips loops and stops at the first authorized queue join', () => {
  const field = valleyApron();
  const ground = field.ground!;
  ground.segments.out = [
    [1200, 100],
    [1200, 250],
  ];
  ground.segments.back = [
    [1200, 250],
    [1200, 100],
  ];
  ground.turns.spine.push('out');
  ground.turns.out = ['back'];
  ground.turns.back = ['east', 'out'];
  ground.segments.after = [
    [1460, 100],
    [1600, 100],
  ];
  ground.turns.east = ['after'];
  ground.stands.north.departures['27'].push('after');
  const routes = createAirportGeometry(field).groundDepartureOptions(
    'north',
    '27',
  );
  assert.equal(routes.length, 1);
  assert.deepEqual(routes[0].taxi, [
    [1000, 100],
    [1200, 100],
    [1460, 100],
  ]);
});

test('alternate paths require complete, distinct, well-formed taxiway names', () => {
  const field = valleyApron();
  const ground = field.ground!;
  ground.turns.spine.push('bypass');
  ground.stands.north.departures['27'].push('bypass');
  ground.taxiways = { spine: ['A'], east: ['A'] };
  const options = () =>
    createAirportGeometry(field).groundDepartureOptions('north', '27');
  assert.throws(options, /Missing taxiway designations on bypass/);
  ground.taxiways.bypass = ['A'];
  assert.throws(options, /Ambiguous taxi route/);
  ground.taxiways.bypass = ['A B'];
  assert.throws(options, /Invalid taxiway designation/);
  ground.taxiways.bypass = ['A', 'B'];
  assert.deepEqual(
    options().map((r) => r.label),
    ['A', 'A B'],
  );
  ground.queueTaxiways = { '27': 'B C' };
  assert.throws(options, /Invalid queue taxiway/);
  delete ground.queueTaxiways;
  ground.queueExtensions = { '99': ['C'] };
  assert.throws(options, /Invalid queue extension/);
});

test('certification checks names, queue segments and centerline alignment for every entry', () => {
  const field = valleyDepartureEntries();
  const routes = field.directions['27'].routes!;
  const alternate = routes.alternateEntries!.N2;
  certifyAirport(field);
  for (const name of [undefined, 'N2', 'Z 1']) {
    routes.entry.name = name;
    assert.throws(() => certifyAirport(field), /Invalid runway layout/);
  }
  routes.entry.name = 'Z';
  alternate.line = [];
  assert.throws(() => certifyAirport(field), /Invalid runway layout/);
  alternate.line = [[1230, 14]];
  assert.throws(() => certifyAirport(field), /Invalid runway positions/);
  alternate.line = [[1230, 0]];
  // The endpoints are clear but the path between them cuts across the runway.
  alternate.queue = [[1200, -100]];
  assert.throws(
    () => certifyAirport(field),
    /departure queue enters runway 27.*N2/,
  );
});
