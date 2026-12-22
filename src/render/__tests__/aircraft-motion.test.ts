import assert from 'node:assert/strict';
import { test } from 'node:test';
import { performanceFor } from '../../aircraft/performance.ts';
import type { Conditions } from '../../environment/conditions.ts';
import type { Aircraft } from '../../simulation/types.ts';
import { aircraftMotion } from '../aircraft-motion.ts';

const threshold = 3170;
const perf = performanceFor('B738');
const daylight: Conditions = {
  sun: [0.48, 0.8, -0.36],
  daylight: 1,
  twilight: 0,
  visibility: 20000,
  cloud: 0,
  rain: 0,
  windSpeed: 0,
  windDirection: 0,
  seconds: 43200,
};

function aircraft(
  phase: Aircraft['phase'],
  props: Partial<Aircraft> = {},
): Aircraft {
  const {
    x = threshold,
    y = 0,
    z = 0,
    heading = 0,
    spd = perf.approach,
    groundSpeed = 0,
  } = props;
  return {
    id: 'flight-a',
    callsign: 'AAL123',
    phase,
    color: '',
    rwy: '28R',
    type: 'B738',
    due: 0,
    controller: 'tower',
    ...props,
    x,
    y,
    z,
    heading,
    spd,
    groundSpeed,
    motion: { x, y, z, heading, spd, groundSpeed, perf, route: [] },
  };
}

const motion = (p: Aircraft, conditions = daylight, time = 0) =>
  aircraftMotion(p, time, conditions, threshold);

test('departure rotates through liftoff and settles into its climb across the phase boundary', () => {
  const before = motion(aircraft('rolling', { spd: perf.rotation - 5 }));
  const rotating = motion(aircraft('rolling', { spd: perf.rotation }));
  const speed = perf.rotation + 6;
  const liftoff = motion(aircraft('rolling', { spd: speed, y: 12 }));
  const switched = motion(aircraft('airborne', { spd: speed, y: 12 }));
  const climb = motion(aircraft('airborne', { spd: speed, y: 100 }));
  assert.equal(before.pitch, 0);
  assert.ok(rotating.pitch > 0 && rotating.pitch < liftoff.pitch);
  assert.equal(liftoff.pitch, switched.pitch);
  assert.ok(climb.pitch > 0 && climb.pitch < liftoff.pitch);
});

test('an arrival flares and lowers its nose after touchdown even while coasting', () => {
  const final = motion(aircraft('final', { y: 40, arrival: true }));
  const flare = motion(aircraft('final', { y: 4, arrival: true }));
  const contact = motion(aircraft('final', { arrival: true }));
  const touchdown = motion(aircraft('rolling', { arrival: true }));
  const lowering = motion(
    aircraft('rolling', { arrival: true, x: threshold - 80 }),
  );
  const rollout = motion(
    aircraft('rolling', { arrival: true, x: threshold - 220 }),
  );
  assert.ok(final.pitch < flare.pitch && flare.pitch < contact.pitch);
  assert.equal(contact.pitch, touchdown.pitch);
  assert.ok(lowering.pitch < touchdown.pitch && lowering.pitch > 0);
  assert.equal(rollout.pitch, 0);
});

test('crosswind banks the aircraft into the wind and reduces bank near runway contact', () => {
  const shortFinal = aircraft('final', { y: 6 });
  const wind = { ...daylight, windSpeed: 20, windDirection: 180 };
  const bank = motion(shortFinal, wind).bank;
  assert.ok(bank > 0);
  assert.equal(motion(shortFinal, { ...wind, windDirection: 0 }).bank, -bank);
  assert.equal(motion(aircraft('final', { y: 0 }), wind).bank, 0);
  assert.equal(motion(aircraft('final', { y: 100 }), wind).bank, 0);
});

test('lights use independent flight IDs for timing and grow stronger when daylight fades', () => {
  const a = aircraft('final');
  const b = aircraft('final', { id: 'flight-b' });
  const frames = (p: Aircraft) =>
    Array.from({ length: 100 }, (_, i) => motion(p, daylight, i * 0.02));
  const first = frames(a);
  const second = frames(b);
  assert.ok(first.some((frame) => frame.beacon && !frame.strobe));
  assert.ok(first.some((frame) => frame.strobe && !frame.beacon));
  assert.ok(first.some((frame, i) => frame.beacon !== second[i].beacon));
  assert.ok(first.some((frame, i) => frame.strobe !== second[i].strobe));
  assert.ok(
    frames(aircraft('taxi')).every((frame) => !frame.strobe && !frame.landing),
  );
  assert.ok(
    motion(a, { ...daylight, daylight: 0.2 }).lightScale > motion(a).lightScale,
  );
});

test('the aircraft shadow follows the sun and disappears above the runway or after dark', () => {
  const p = aircraft('final', { y: 40 });
  const day = motion(p);
  const opposite = motion(p, { ...daylight, sun: [-0.48, 0.8, 0.36] });
  assert.ok(day.shadowX < 0 && day.shadowZ > 0);
  assert.equal(day.shadowX, -opposite.shadowX);
  assert.equal(day.shadowZ, -opposite.shadowZ);
  assert.ok(day.shadowOpacity > 0);
  assert.equal(motion(aircraft('final', { y: 160 })).shadowOpacity, 0);
  const night: Conditions = { ...daylight, sun: [0, -1, 0], daylight: 0 };
  assert.equal(motion(p, night).shadowOpacity, 0);
  assert.ok(motion(aircraft('taxi'), night).shadowOpacity > 0);
});
