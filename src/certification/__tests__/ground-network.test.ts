import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { certifyAirport } from '../content.ts';
import { airport } from '../fixtures/valley.ts';

function valleyApron() {
  const field = airport();
  field.ground = {
    stands: {
      north: { pushback: 'push', departures: { '27': [['spine', 'east']] } },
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
  const alternate = ['spine', 'bypass'];
  ground.stands.north.departures['27'].push(alternate);
  assert.throws(
    () => certifyAirport(field),
    /Forbidden ground turn.*spine to bypass/,
  );
  ground.stands.north.departures['27'].pop();
  ground.staging = { '27': alternate };
  assert.throws(
    () => createAirportGeometry(field).groundDeparture(undefined, '27'),
    /Forbidden ground turn/,
  );
  ground.turns.spine.push('bypass');
  assert.equal(createAirportGeometry(field).groundPaths().length, 2);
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
