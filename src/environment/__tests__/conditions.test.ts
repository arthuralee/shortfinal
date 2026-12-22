import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localConditions } from '../conditions.ts';

test('local sun moves east to west using the airport date, longitude and time zone', () => {
  const location = {
    latitude: 37.62,
    longitude: -122.38,
    timeZone: 'America/Los_Angeles',
  };
  const day = localConditions({ location }, '2026-09-30', 'fair');
  assert.equal(day(6 * 3600).daylight, 0);
  assert(day(7 * 3600).twilight > 0.8);
  assert(day(8 * 3600).sun[0] > 0.9);
  assert(day(13 * 3600).sun[2] > 0.5);
  assert(day(18 * 3600).sun[0] < -0.9);
  assert.equal(day(21 * 3600).daylight, 0);
  const south = localConditions(
    {
      location: { latitude: -34, longitude: 151, timeZone: 'Australia/Sydney' },
    },
    '2026-07-01',
    'fair',
  );
  assert(south(12 * 3600).sun[2] < 0);
  assert.equal(south(12 * 3600).daylight, 1);
});
test('simulated weather follows the shift clock with a portable fallback', () => {
  const rain = localConditions({}, '', 'rain');
  const fog = localConditions({}, '', 'fog');
  assert.deepEqual(rain(120), rain(120));
  assert(rain(120).rain > 0);
  assert(fog(120).visibility < rain(120).visibility);
  assert.equal(fog(120).rain, 0);
  assert.notEqual(fog(120).visibility, fog(360).visibility);
  for (let h = 0; h <= 24; h++) {
    const sky = rain(h * 3600);
    assert(Math.abs(Math.hypot(...sky.sun) - 1) < 1e-6);
    assert(sky.rain >= 0 && sky.rain <= 1);
  }
});
