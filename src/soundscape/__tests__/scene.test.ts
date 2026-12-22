import assert from 'node:assert/strict';
import { test } from 'node:test';
import { performanceFor } from '../../aircraft/performance.ts';
import type { Aircraft, Shift } from '../../simulation/types.ts';
import {
  audibleAircraft,
  engineSound,
  MAX_AIRCRAFT_VOICES,
  weatherGains,
} from '../scene.ts';

const view = { x: 100, z: 200, y: 65 };

function plane(overrides: Partial<Aircraft> = {}): Aircraft {
  const p = {
    x: 500,
    z: 200,
    y: 0,
    heading: 0,
    spd: 30,
    groundSpeed: 30,
    ...overrides,
  };
  return {
    id: 'opaque-flight',
    due: 0,
    color: 'white',
    rwy: '09',
    controller: 'tower',
    callsign: 'GN1',
    type: 'B738',
    phase: 'rolling',
    ...p,
    motion: { ...p, route: [], perf: performanceFor(p.type ?? 'B738') },
  };
}

test('pans with the tower view and centers a plane along the line of sight', () => {
  assert.ok(engineSound(plane(), view, 0)!.pan > 0.8);
  assert.ok(Math.abs(engineSound(plane(), view, Math.PI / 2)!.pan) < 1e-9);
  assert.ok(engineSound(plane(), view, Math.PI)!.pan < -0.8);
});

test('absorbs higher frequencies and lowers volume with distance and altitude', () => {
  const nearby = engineSound(plane(), view, 0)!;
  const far = engineSound(plane({ x: 2200 }), view, 0)!;
  const high = engineSound(plane({ y: 1200 }), view, 0)!;
  assert.ok(far.cutoff < nearby.cutoff);
  assert.ok(far.gain < nearby.gain);
  assert.ok(high.cutoff < nearby.cutoff);
  assert.ok(high.gain < nearby.gain);
  assert.equal(engineSound(plane({ x: 100_000 }), view, 0), undefined);
  assert.equal(engineSound(plane({ phase: 'parked' }), view, 0), undefined);
});

test('spools up for takeoff and tames pitched harmonics for reverse thrust', () => {
  const taxi = engineSound(plane({ phase: 'taxiIn', spd: 8 }), view, 0)!;
  const takeoff = engineSound(plane({ spd: 63 }), view, 0)!;
  const reverse = engineSound(plane({ spd: 63, arrival: true }), view, 0)!;
  const slowRoll = engineSound(plane({ spd: 19, arrival: true }), view, 0)!;
  assert.ok(takeoff.pitch > taxi.pitch);
  assert.ok(takeoff.gain > taxi.gain);
  assert.ok(reverse.gain > slowRoll.gain);
  assert.ok(reverse.noise > takeoff.noise);
  assert.ok(reverse.tone < takeoff.tone);
  assert.ok(engineSound(plane({ type: 'AT72' }), view, 0)!.tone > taxi.tone);
});

test('raises pitch as a moving aircraft approaches', () => {
  const toward = engineSound(plane({ heading: Math.PI, spd: 70 }), view, 0)!;
  const away = engineSound(plane({ heading: 0, spd: 70 }), view, 0)!;
  assert.ok(toward.pitch > away.pitch);
});

test('caps simultaneous engines and retains equally loud incumbents by flight ID', () => {
  const planes = Object.fromEntries(
    Array.from({ length: MAX_AIRCRAFT_VOICES + 2 }, (_, index) => {
      const id = 'flight-' + index;
      return [id, plane({ id })];
    }),
  );
  const results = audibleAircraft(
    { planes } as Shift,
    view,
    0,
    new Set(['flight-' + (MAX_AIRCRAFT_VOICES + 1)]),
  );
  assert.equal(results.length, MAX_AIRCRAFT_VOICES);
  assert.equal(results[0].id, 'flight-' + (MAX_AIRCRAFT_VOICES + 1));
  assert.equal(new Set(results.map(({ id }) => id)).size, results.length);
});

test('bounds the weather mix and keeps faint room tone on a still day', () => {
  const clear = weatherGains({ rain: 0, windSpeed: 0 });
  const windy = weatherGains({ rain: 0, windSpeed: 11 });
  const storm = weatherGains({ rain: 1, windSpeed: 36 });
  assert.equal(clear.rain, 0);
  assert.ok(clear.wind > 0);
  assert.ok(windy.wind > clear.wind);
  assert.ok(storm.rain > 0);
  assert.ok(storm.wind > windy.wind);
  assert.deepEqual(weatherGains({ rain: 40, windSpeed: 100 }), storm);
  assert.deepEqual(weatherGains({ rain: -1, windSpeed: NaN }), clear);
});
