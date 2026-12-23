import assert from 'node:assert/strict';
import { test } from 'node:test';
import { valleyExpansion } from '../../certification/fixtures/valley.ts';
import { practice } from '../../airports/sfo/scenarios/practice.scenario.ts';
import { createTower } from '../../simulation/tower.ts';
import {
  framePoints,
  onFinal,
  selectedPoints,
  surfacePresets,
} from '../radar-focus.ts';
import { surfaceMap } from '../surface-radar.ts';
import { radarProjection } from '../view-math.ts';

test('radar presets use the active directions, queues and stands of each airport', () => {
  const valley = surfacePresets(valleyExpansion);
  assert.deepEqual(
    valley.map((p) => p.label),
    ['09', '18', '27'],
  );
  assert.deepEqual(valley[0].points[0], [0, 0]);
  assert.deepEqual(valley[2].points[0], [1550, 0]);
  assert.deepEqual(valley[1].points[0], [750, 300]);
  const { airport } = practice;
  const presets = surfacePresets({
    airport,
    active: ['28R', '01L', '28L', '01R'],
  });
  assert.deepEqual(
    presets.map((p) => p.label),
    ['01s', '28s', 'Terminal'],
  );
  assert.ok(presets[0].points.some(([x, z]) => x === -716 && z === 1362));
  assert.ok(presets[0].points.some(([x, z]) => x === -882 && z === 1187));
  const { bounds } = surfaceMap(airport);
  for (const { points } of presets)
    for (const [w, h] of [
      [350, 165],
      [520, 271],
      [642, 530],
    ]) {
      const frame = framePoints(w, h, bounds, points, 260);
      assert.ok(frame.zoom > 1);
      const { sx, sz } = radarProjection(w, h, bounds, frame);
      for (const [x, z] of points)
        assert.ok(sx(x) > 0 && sx(x) < w && sz(z) > 0 && sz(z) < h);
    }
});

test('arrival buttons use runway threshold distance and preserve opaque identities', () => {
  const { airport } = valleyExpansion;
  const s = createTower(practice).fresh();
  const base = s.planes['SINGAPORE 32'];
  const planes = Object.fromEntries(
    [4, 1, 3, 2].map((n) => [
      'id' + n,
      { ...base, id: 'id' + n, rwy: '09', x: 170 - 1852 * n, z: 0 },
    ]),
  );
  const arrivals = onFinal(airport, {
    ...planes,
    other: s.planes['UNITED 234'],
  });
  assert.deepEqual(
    arrivals.map(({ plane, nm }) => [plane.id, nm]),
    [
      ['id1', 1],
      ['id2', 2],
      ['id3', 3],
    ],
  );
  assert.deepEqual(selectedPoints(airport, 'air', planes.id1), [
    [-1682, 0],
    [170, 0],
  ]);
  assert.deepEqual(selectedPoints(airport, 'surface', planes.id1), [[170, 0]]);
});
