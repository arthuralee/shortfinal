import assert from 'node:assert/strict';
import { test } from 'node:test';
import { valleyDepartureEntries } from '../../certification/fixtures/valley.ts';
import { createAirportGeometry } from '../geometry.ts';

test('Valley routes through an alternate queue join to reach its named default', () => {
  const geometry = createAirportGeometry(valleyDepartureEntries());
  const [standard, alternate] = geometry.groundDepartureOptions('north', '27');
  assert.deepEqual(geometry.departureEntries('27'), ['Z', 'N2']);
  assert.deepEqual(geometry.departureEntries('09'), []);
  assert.equal(geometry.groundDeparture('north', '27'), standard);
  assert.deepEqual([standard.entry, alternate.entry], ['Z', 'N2']);
  assert.deepEqual([standard.label, alternate.label], ['B Z', 'B N2']);
  assert.deepEqual(standard.segments, ['inner', 'end']);
  assert.deepEqual(alternate.segments, ['inner']);
  assert.ok(alternate.length < standard.length);
  assert.deepEqual(geometry.departureQueue('27').at(-1), standard.taxi.at(-1));
  assert.deepEqual(
    geometry.departureQueue('27', 'N2').at(-1),
    alternate.taxi.at(-1),
  );
  assert.equal(
    geometry.lineEntry(geometry.lane('27'), undefined, 'N2').at(-1)![0],
    1230,
  );
});

test('Valley rejects a missing default route or a misassigned queue join', () => {
  const field = valleyDepartureEntries();
  field.ground!.stands.north.departures['27'] = ['inner'];
  assert.throws(
    () => createAirportGeometry(field).groundPaths(),
    /No ground departure route/,
  );
  field.ground!.departureEntries!['27'].inner = 'Z';
  assert.throws(
    () => createAirportGeometry(field),
    /Invalid departure entry join/,
  );
});
