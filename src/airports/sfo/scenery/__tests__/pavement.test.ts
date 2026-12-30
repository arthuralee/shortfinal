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

import {
  taxiLayout,
  roundedPath,
  paintTaxiways,
} from '../../../../render/taxi-markings.ts';
import { sceneryLines } from '../terrain/sfo-paint.ts';
import { valleyDepartureEntries } from '../../../../certification/fixtures/valley.ts';
import { signLayout } from '../../../../render/taxi-signs.ts';
import { signSite } from '../terrain/borders.ts';
import {
  SFO_TAXI_PAVEMENT,
  SFO_APRON_PAVEMENT,
} from '../terrain/sfo-pavement.ts';
import { SFO_SERVICE_APRON } from '../terrain/sfo-service-apron.ts';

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
      uniforms: {} as Record<string, { value: number }>,
      vertexShader: '',
      fragmentShader: '#include <roughnessmap_fragment>',
    };
    surface.onBeforeCompile(
      shader as Parameters<typeof surface.onBeforeCompile>[0],
      {} as import('three').WebGLRenderer,
    );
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
    between[0] += x / midpoints.length;
    between[1] += z / midpoints.length;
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
  assert.ok(Math.abs(geometry.getAttribute('uv').getY(0) - 0.2) < 1e-6);
  assert.equal(reciprocal('28R'), '10L');
  assert.equal(reciprocal('01L'), '19R');
  assert.equal(reciprocal('18C'), '36C');
});

test('SFO entries and crossings share one hold bar facing each runway approach', () => {
  const { holds, paths } = taxiLayout(sfo);
  const g = createAirportGeometry(sfo);
  for (const [runway, entry] of [
    ['28L', 'F2'],
    ['28L', 'C'],
    ['01L', undefined],
    ['01R', undefined],
    ['28R', undefined],
  ] as const) {
    const hold = g.departureQueue(runway, entry).at(-1)!;
    const matches = holds.filter(
      (h) =>
        h.runway === runway &&
        Math.hypot(h.origin[0] - hold[0], h.origin[1] - hold[1]) < 1,
    );
    assert.equal(matches.length, 1, runway + ' ' + entry);
    if (entry) assert.equal(matches[0].taxiway, entry);
  }
  for (const [name, runway] of [
    ['G', '01R'],
    ['F', '01L'],
    ['C', '28L'],
    ['D', '28L'],
    ['T', '28L'],
  ]) {
    const pair = holds.filter((h) => h.taxiway === name && h.runway === runway);
    assert.equal(pair.length, 2, name);
    assert.equal(pair[0].legend, pair[1].legend.split('–').reverse().join('–'));
    for (const mark of pair) {
      const lane = g.lane(runway);
      const across = (p: Point) => Math.abs(g.worldToLocal(lane, p)[1]);
      assert.ok(across(mark.origin) > lane.halfWidth);
      assert.ok(across(mark.point(3)) < across(mark.origin));
    }
  }
  for (const mesh of paintTaxiways(paths, holds)) {
    for (const a of Object.values(mesh.geometry.attributes))
      assert.ok(a.array.every(Number.isFinite));
  }
});

test('alternate entry paint projects through runway-local geometry at another airport', () => {
  const { holds } = taxiLayout(valleyDepartureEntries());
  assert.deepEqual(
    holds.map((h) => [h.taxiway, h.origin]),
    [
      [undefined, [675, 255]],
      ['Z', [1460, 100]],
      ['N2', [1260, 100]],
    ],
  );
});

test('supplementary centerline paint stays clear of dry infields', () => {
  for (const [name, trace] of Object.entries(sceneryLines)) {
    const points = roundedPath(trace);
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1],
        dx = points[i][0] - x,
        dz = points[i][1] - z;
      const n = Math.ceil(Math.hypot(dx, dz) / 3);
      for (let j = 0; j <= n; j++) {
        const point: Point = [x + (dx * j) / n, z + (dz * j) / n];
        assert.ok(
          !infields.some((ring) => inside(point, ring)),
          name + ' ' + point,
        );
      }
    }
  }
});

test('signs are placed clear of the strips, taxiways, stands and each other', () => {
  const { holds } = taxiLayout(sfo, sceneryLines);
  const boards = signLayout(sfo, holds, signSite(sfo));
  assert.ok(
    boards.some(
      (b) => b.mandatory && b.location === 'F2' && b.label.includes('28L'),
    ),
  );
  assert.ok(boards.some((b) => !b.mandatory && /[←→]/.test(b.label)));
  const pavement = [
    ...SFO_TAXI_PAVEMENT,
    ...SFO_APRON_PAVEMENT,
    ...SFO_SERVICE_APRON,
  ];
  const g = createAirportGeometry(sfo);
  for (const [
    i,
    {
      position: [x, z],
      axis: { dx, dz },
      label,
    },
  ] of boards.entries()) {
    for (const b of boards.slice(0, i))
      assert.ok(Math.hypot(b.position[0] - x, b.position[1] - z) >= 10, label);
    for (const offset of [-2.5, 0, 2.5]) {
      const p: Point = [x - dz * offset, z + dx * offset];
      for (const polygon of pavement) {
        assert.ok(
          !polygon.reduce(
            (hit, ring) => hit !== inside(p, ring as Point[]),
            false,
          ),
          label + ' ' + p,
        );
      }
      for (const runway of ['01L', '01R', '28L', '28R']) {
        const lane = g.lane(runway);
        const [along, across] = g.worldToLocal(lane, p);
        assert.ok(
          along < 0 || along > lane.len || Math.abs(across) > lane.halfWidth,
          label,
        );
      }
    }
  }
  assert.equal(signLayout(sfo, holds, () => false).length, 0);
});
