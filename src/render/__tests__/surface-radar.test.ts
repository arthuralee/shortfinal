import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { valleyExpansion } from '../../certification/fixtures/valley.ts';
import type { Point } from '../../simulation/types.ts';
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
    fillText() {},
  };
  map.radar({
    g: paths as unknown as CanvasRenderingContext2D,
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
