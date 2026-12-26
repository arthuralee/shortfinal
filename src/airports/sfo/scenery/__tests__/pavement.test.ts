import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Scene } from 'three';
import { GroundPaint, reciprocal } from '../../../../render/ground-paint.ts';
import { createAirportGeometry } from '../../../geometry.ts';
import { sfo } from '../../airport.ts';
import { infields } from '../terrain/sfo-infields.ts';
import {
  makeSfoSurfaceMaterial,
  setSurfaceWetness,
} from '../terrain/sfo-surface.ts';
import type { Point } from '../../../../simulation/types.ts';

test('solid pavement, runway and infield share wetness and one detail texture per scene', () => {
  const scene = new Scene();
  const surfaces = (['concrete', 'asphalt', 'runway', 'infield'] as const).map(
    (kind) => makeSfoSurfaceMaterial(scene, kind, 8),
  );
  setSurfaceWetness(scene, 0.8);
  for (const surface of surfaces) {
    assert.equal(surface.transparent, false);
    assert.equal(surface.depthWrite, true);
    assert.equal(surface.bumpMap, surfaces[0].bumpMap);
    const shader = {
      uniforms: {},
      vertexShader: '',
      fragmentShader: '#include <roughnessmap_fragment>',
    };
    surface.onBeforeCompile(shader);
    assert.equal(shader.uniforms.sfoWetness.value, 0.8);
  }
  assert.equal(new Set(surfaces.map((s) => s.color.getHex())).size, 4);
});

function inside([x, z]: Point, ring: Point[]) {
  return ring.reduce((hit, [ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length];
    return az > z !== bz > z && x < ax + ((bx - ax) * (z - az)) / (bz - az)
      ? !hit
      : hit;
  }, false);
}

test('infields fill the center of the runway grid and stay off each taxi trace', () => {
  const g = createAirportGeometry(sfo);
  const between: Point = [0, 0];
  const midpoints = Object.values(sfo.pavements).map(({ start, end }) =>
    start.map((x, i) => (x + end[i]) / 2),
  );
  for (const [x, z] of midpoints) {
    between[0] += x / 4;
    between[1] += z / 4;
  }
  assert.ok(
    infields.some((ring) => inside(between, ring)),
    String(between),
  );
  for (const path of [
    ...g.taxiPaths(),
    ...Object.values(sfo.ground.segments),
  ]) {
    for (let i = 1; i < path.length; i++) {
      const [x, z] = path[i - 1],
        dx = path[i][0] - x,
        dz = path[i][1] - z;
      const n = Math.ceil(Math.hypot(dx, dz) / 5);
      for (let j = 0; j <= n; j++) {
        const point: Point = [x + (dx * j) / n, z + (dz * j) / n];
        assert.ok(!infields.some((ring) => inside(point, ring)), String(point));
      }
    }
  }
});

test('paint keeps its width and upward winding through a bend with repeated points', () => {
  const paint = new GroundPaint();
  paint.stripe(
    [
      [1, 0],
      [2, 0],
      [2, 0],
      [2, 1],
    ],
    0xffffff,
    0.2,
  );
  const { geometry } = paint.mesh('line', 0, 1);
  assert.equal(geometry.index.count, 12);
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) assert.equal(normal.getY(i), 1);
  assert.ok(Math.abs(geometry.getAttribute('position').getZ(0) + 0.1) < 1e-6);
  assert.equal(reciprocal('28R'), '10L');
  assert.equal(reciprocal('01L'), '19R');
  assert.equal(reciprocal('18C'), '36C');
});
