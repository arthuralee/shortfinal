import { recordedAppearance } from '../../airports/sfo/scenarios/recorded-appearance.ts';
import assets from '../../airports/sfo/scenarios/sfo-bank-assets.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { test } from 'node:test';
import hour from '../../airports/sfo/scenarios/sfo-busy-hour.json' with { type: 'json' };

test('evening bank fixture preserves the complete recorded airline-traffic scope', () => {
  const a = hour.operations;
  assert.equal(a.length, 76);
  assert.equal(hour.sourceCount, a.length + hour.excludedCategories.B);
  assert.equal(a.filter((f) => f.arrival).length, 41);
  assert.equal(new Set(a.map((f) => f.operation)).size, 76);
  assert.equal(new Set(a.map((f) => f.flight)).size, 76);
  assert.equal(new Set(a.map((f) => f.carrier)).size, 17);
  assert.equal(new Set(a.map((f) => f.type)).size, 22);
  assert.equal(new Set(a.map((f) => f.carrier + ':' + f.type)).size, 35);
  assert.equal(
    hour.pairs.reduce((n, p) => n + p.operations, 0),
    76,
  );
  assert(
    a.every(
      (f) =>
        f.second >= 17 * 3600 &&
        f.second < 18 * 3600 &&
        ['J', 'R'].includes(f.category) &&
        f.flight.startsWith(f.carrier),
    ),
  );
  assert.deepEqual(
    Object.fromEntries(
      Object.keys(hour.runways).map((r) => [
        r,
        {
          arrivals: a.filter((f) => f.runway === r && f.arrival).length,
          departures: a.filter((f) => f.runway === r && !f.arrival).length,
        },
      ]),
    ),
    {
      '01L': { arrivals: 0, departures: 11 },
      '01R': { arrivals: 0, departures: 16 },
      '28L': { arrivals: 19, departures: 5 },
      '28R': { arrivals: 22, departures: 3 },
    },
  );
});

test('the full day independently reproduces every verified evening aircraft variant', () => {
  for (const { operation, flight, carrier, type } of hour.operations) {
    assert.deepEqual(
      recordedAppearance(operation, carrier, type),
      assets[flight],
      flight,
    );
  }
});
