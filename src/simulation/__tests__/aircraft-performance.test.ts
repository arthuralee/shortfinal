import assert from 'node:assert/strict';
import { test } from 'node:test';
import definitions from '#content/aircraft';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { sfo } from '../../airports/sfo/airport.ts';
import { practiceFlights } from '../../airports/sfo/scenarios/practice-traffic.ts';
import hour from '../../airports/sfo/scenarios/sfo-busy-hour.json' with { type: 'json' };
import day from '../../airports/sfo/scenarios/sfo-day.json' with { type: 'json' };
import { performanceFor } from '../../aircraft/performance.ts';

const observedTypes = new Set([
  ...day.operations.map(({ type }) => type),
  ...hour.operations.map(({ type }) => type),
  ...practiceFlights.map(({ type }) => type),
  ...definitions.map(({ type }) => type),
]);

test('recorded, practice and asset types have complete immutable performance', () => {
  const numericFields = [
    'approach',
    'rotation',
    'takeoffAccel',
    'brake',
    'taxi',
    'climb',
    'exitSpeed',
    'length',
    'wingspan',
  ];
  for (const type of [...observedTypes, 'AT72', 'DH8D']) {
    const perf = performanceFor(type, 1);
    assert.notEqual(perf.approach, 1, `missing performance for ${type}`);
    for (const field of numericFields) {
      assert(
        Number.isFinite(perf[field]) && perf[field] > 0,
        `${type} ${field}`,
      );
    }
    assert(perf.rotation >= perf.approach, type);
    assert(Object.isFrozen(perf), type);
  }
});

test('representative classes differ in speed, acceleration, dimensions and wake', () => {
  const atr = performanceFor('AT72');
  const dash = performanceFor('DH8D');
  const regional = performanceFor('E75L');
  const narrow = performanceFor('B738');
  const wide = performanceFor('A359');
  const superHeavy = performanceFor('A388');
  assert.deepEqual(performanceFor('ATR72'), atr);
  assert.deepEqual(performanceFor('Q400'), dash);
  assert(dash.approach > atr.approach && dash.length > atr.length);
  const classes = [atr, regional, narrow, wide, superHeavy];
  assert.deepEqual(
    classes.map(({ profile }) => profile),
    ['turboprop', 'regional', 'narrowbody', 'widebody', 'super'],
  );
  assert.deepEqual(
    classes.map(({ wake }) => wake),
    ['M', 'M', 'M', 'H', 'J'],
  );
  for (let i = 1; i < classes.length; i += 1) {
    assert(classes[i].approach > classes[i - 1].approach);
    assert(classes[i].rotation > classes[i - 1].rotation);
    assert(classes[i].wingspan > classes[i - 1].wingspan);
  }
  assert(narrow.takeoffAccel > wide.takeoffAccel);
  assert(wide.takeoffAccel > superHeavy.takeoffAccel);
});

test('aircraft with stand-in meshes retain their own variant dimensions', () => {
  for (const [stretched, shorter] of [
    ['A35K', 'A359'],
    ['B77W', 'B772'],
    ['B78X', 'B789'],
    ['CRJ9', 'CRJ2'],
  ]) {
    assert(performanceFor(stretched).length > performanceFor(shorter).length);
    assert(
      performanceFor(stretched).rotation > performanceFor(shorter).rotation,
    );
  }
  assert(performanceFor('B744').length < performanceFor('B748').length);
  assert(performanceFor('A332').length < performanceFor('A333').length);
});

test('every observed arrival type can stop before the last traced exit on its runway', () => {
  const { lane, arrivalExits } = createAirportGeometry(sfo);
  const arrivals = day.operations.filter(({ arrival }) => arrival);
  for (const operation of arrivals) {
    const { type, runway } = operation;
    const { approach, brake } = performanceFor(type);
    const lastExit = arrivalExits(runway).at(-1).exit[0][0];
    assert(
      approach ** 2 / (2 * brake) < lane(runway).threshold - lastExit,
      `${type} at ${runway}`,
    );
  }
});

test('missing and unknown names keep the prior dynamics and accept a mission approach speed', () => {
  const baseline = {
    approach: 64,
    rotation: 71,
    takeoffAccel: 3.3,
    brake: 1.9,
    taxi: 12,
    climb: 9,
    exitSpeed: 14,
    profile: 'narrowbody',
    wake: 'M',
    length: 37.57,
    wingspan: 34.1,
  };
  assert.deepEqual(performanceFor(undefined), baseline);
  const custom = performanceFor('unknown', 61);
  assert.deepEqual(custom, { ...baseline, approach: 61 });
  assert(!Reflect.set(custom, 'brake', 10));
  assert.deepEqual(performanceFor('constructor'), baseline);
  assert.equal(
    performanceFor('B772', 61).approach,
    performanceFor('B772').approach,
  );
});
