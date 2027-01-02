import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localConditions } from '../../../../environment/conditions.ts';
import { createShiftHost } from '../../../../session/shift-host.ts';
import { createTower } from '../../../../simulation/tower.ts';
import { replayShift } from '../../../../simulation/replay/recording.ts';
import rainstorm from '../rainstorm.scenario.ts';

test('Rainstorm uses each operator’s paint on the shared 737 MAX 8 model', () => {
  const flights = Object.values(rainstorm.fleet);
  const appearance = (flight: string) =>
    flights.find((row) => row.flight === flight)?.appearance;
  assert.deepEqual(appearance('ACA563'), {
    equipment: 'b38m',
    livery: 'aca-b38m',
  });
  assert.deepEqual(appearance('UAL1827'), {
    equipment: 'b38m',
    livery: 'ual-b38m',
  });
});

test('December 27 traffic keeps its runway assignments and the reported drop in visibility', () => {
  const { airport, date, start, seeds, weatherReports, fleet } = rainstorm;
  const counts = new Map<string, number>();
  for (const [id, rwy] of seeds) {
    const key = (fleet[id].arrival ? 'arrival ' : 'departure ') + rwy;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  assert.deepEqual(Object.fromEntries(counts), {
    'arrival 19L': 6,
    'arrival 19R': 5,
    'departure 10L': 10,
    'departure 10R': 5,
  });
  const observe = localConditions(airport, date, 'fair', weatherReports);
  const change = 14 * 3600 + 31 * 60;
  for (const t of [start, change - 0.05]) {
    const c = observe(t);
    assert.deepEqual(
      [c.windDirection, c.windSpeed, c.visibility],
      [160, 11, 6 * 1609.344],
    );
    assert(c.rain > 0);
  }
  const c = observe(change);
  assert.deepEqual(
    [c.windDirection, c.windSpeed, c.report?.gust, c.visibility],
    [140, 13, 21, 2.5 * 1609.344],
  );
  const speeds = Array.from(
    { length: 60 },
    (_, i) => observe(change + i).windSpeed,
  );
  assert(Math.max(...speeds) > 20 && Math.max(...speeds) <= 21);
  assert.deepEqual(observe(change), c);
  assert.equal(localConditions(airport, date, 'fair')(change).rain, 0);
});

test('a departure conflict names active 10L even when the protected strip uses 28R', () => {
  const tower = createTower(rainstorm);
  const shift = tower.fresh();
  while (shift.t < 60 && Object.keys(shift.planes).length < 2)
    tower.step(shift, 0.05);
  const departures = Object.values(shift.planes);
  assert.deepEqual(
    departures.map((p) => p.rwy),
    ['10L', '10L'],
  );
  // Stage overlapping takeoff rolls, still well outside the separation limit.
  for (const [i, plane] of departures.entries()) {
    plane.phase = 'rolling';
    plane.clear = 'takeoff';
    Object.assign(plane.motion, {
      x: 3100 - i * 350,
      y: 0,
      z: 0,
      spd: 30,
      route: [],
    });
  }
  tower.step(shift, 0.05);
  assert.equal(shift.conflicts, 1);
  assert.match(shift.events.at(-1)!.text, /Runway 10L conflict/);
});

test('Rainstorm can clear all 26 movements by transcript and replay the six Mike crossings', () => {
  const tower = createTower(rainstorm);
  const host = createShiftHost(tower, 'combined', undefined, 12);
  host.start();
  const crossed = new Set<string>();
  while (host.playing) {
    host.advance(2);
    for (const p of Object.values(host.view.planes)) {
      if (p.phase === 'crossing') {
        assert.equal(p.rwy, '19L');
        assert.equal(p.crossingRunway, '19R');
        assert.equal(p.exitName, 'M');
        crossed.add(p.id);
      }
    }
    const { frequency, transmission } = host.hint();
    if (!frequency || !transmission) continue;
    const result = host
      .connect(frequency, 'local')
      .send({ transcript: transmission });
    assert.equal(result.error, undefined, transmission);
  }
  assert.equal(crossed.size, 6);
  assert.equal(host.view.moved, 26);
  assert.equal(host.view.conflicts, 0);
  const replay = replayShift(tower, host.view.recording);
  assert.equal(replay.moved, 26);
  assert.deepEqual(replay.planes, host.view.planes);
});
