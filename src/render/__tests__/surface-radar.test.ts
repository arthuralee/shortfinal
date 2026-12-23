import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { valleyExpansion } from '../../certification/fixtures/valley.ts';
import type { Point } from '../../simulation/types.ts';
import sfoScenery from '../../airports/sfo/scenery/index.ts';
import { setScenery } from '../scenery.ts';
import { radarProjection } from '../view-math.ts';
import { runwayDiagram } from '../runway-diagram.ts';
import { surfaceMap } from '../surface-radar.ts';

test('surface map frames the airfield and draws the traced arrival crossing connectors', () => {
  const { airport, bounds } = valleyExpansion;
  const map = surfaceMap(airport);
  assert.equal(surfaceMap(airport), map);
  assert.ok(map.bounds.xMax - map.bounds.xMin < bounds.xMax - bounds.xMin);

  const geometry = createAirportGeometry(airport);
  const runway = geometry.lane('27');
  const exit = geometry.arrivalExits('27')[0];
  assert.equal(exit.crossings.length, 2);
  const connectors = exit.crossings.flatMap(({ points }) =>
    points.map((point) => geometry.localToWorld(runway, point)),
  );
  const { lines, g } = recordingContext();
  map.radar({
    g,
    sx: (x) => x,
    sz: (z) => z,
    w: 500,
    h: 200,
    edge: '',
    secondary: '',
  });
  const tracedExit = lines.find((points) =>
    connectors.every(([x, z]) =>
      points.some((point) => point[0] === x && point[1] === z),
    ),
  );
  assert.ok(tracedExit);
  assert.deepEqual(
    tracedExit.at(-1),
    geometry.localToWorld(runway, exit.ground[0]),
  );
});

function recordingContext() {
  const names = new Set<string>();
  const lines: Point[][] = [];
  const paths = {
    beginPath() {
      lines.push([]);
    },
    lineTo(x: number, y: number) {
      lines.at(-1)!.push([x, y]);
    },
    closePath() {},
    fill() {},
    stroke() {},
    fillRect() {},
    moveTo() {},
    fillText(name: string) {
      names.add(name);
    },
    strokeText() {},
    save() {},
    restore() {},
  };
  return { g: paths as unknown as CanvasRenderingContext2D, lines, names };
}

test('Surface draws the registered SFO pavement and names at phone and desktop sizes', () => {
  const { airport, surface } = sfoScenery;
  const basic = surfaceMap(airport);
  setScenery(airport, sfoScenery);
  const map = surfaceMap(airport);
  assert.notEqual(map, basic);
  assert.equal(surfaceMap(airport), map);
  const ends = runwayDiagram(airport).flatMap(({ left, right }) => [
    left,
    right,
  ]);
  for (const [w, h] of [
    [360, 174],
    [480, 234],
  ]) {
    const { g, lines, names } = recordingContext();
    const { sx, sz } = radarProjection(w, h, map.bounds);
    map.radar({ g, sx, sz, w, h, edge: '', secondary: '' });
    for (const polygon of surface.taxiways) {
      const projected = polygon.flat().map(([x, z]) => [sx(x), sz(z)]);
      assert.ok(
        projected.every(([x, y]) => x >= 0 && x <= w && y >= 0 && y <= h),
      );
      assert.ok(
        lines.some(
          (path) =>
            path.length === projected.length &&
            path.every(
              ([x, y], i) => x === projected[i][0] && y === projected[i][1],
            ),
        ),
        'missing taxiway pavement',
      );
    }
    for (const name of [...ends, 'A', 'C', 'D', 'F', 'G', 'L'])
      assert.ok(names.has(name), name);
  }
  const { g, names } = recordingContext();
  const w = 480,
    h = 234;
  const [, x, z] = surface.labels.find(([name]) => name === 'B3')!;
  const zoom = 4;
  const { sx, sz } = radarProjection(w, h, map.bounds, { zoom });
  const p = radarProjection(w, h, map.bounds, {
    zoom,
    dx: 0.5 - sx(x) / w,
    dy: 0.5 - sz(z) / h,
  });
  map.radar({ g, ...p, w, h, edge: '', secondary: '' });
  assert.ok(names.has('B3'));
});
