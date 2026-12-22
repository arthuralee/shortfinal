import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Mesh, Scene, Vector2, Line3, Vector3 } from 'three';
import { performanceFor } from '../../../../aircraft/performance.ts';
import type { Point, Shift } from '../../../../simulation/types.ts';
import { sfo } from '../../airport.ts';
import { parking } from '../ramp-layout.ts';
import { createRamp } from '../ramp.ts';
import { SFO_APRON_PAVEMENT } from '../terrain/sfo-pavement.ts';
import { renderTerminals } from '../terrain/sfo-roofs.ts';

function inside([x, z]: Point, ring: number[][]) {
  return ring.reduce((hit, [ax, az], index) => {
    const [bx, bz] = ring[(index + 1) % ring.length];
    return az > z !== bz > z && x < ax + ((bx - ax) * (z - az)) / (bz - az)
      ? !hit
      : hit;
  }, false);
}

const centerlines = Object.values(sfo.ground!.segments).flatMap((route) =>
  route
    .slice(1)
    .map(
      ([x, z], index) =>
        new Line3(
          new Vector3(route[index][0], 0, route[index][1]),
          new Vector3(x, 0, z),
        ),
    ),
);
const sample = new Vector3();
const nearest = new Vector3();

function checkApron(point: Point) {
  assert.ok(
    SFO_APRON_PAVEMENT.some(([ring]) => inside(point, ring)),
    `Off apron at ${point}`,
  );
  assert.ok(
    !renderTerminals.some(({ footprint }) => inside(point, footprint)),
    `Inside building at ${point}`,
  );
  sample.set(point[0], 0, point[1]);
  assert.ok(
    centerlines.every(
      (line) =>
        line
          .closestPointToPoint(sample, true, nearest)
          .distanceToSquared(sample) >=
        33 ** 2,
    ),
    `Aircraft taxi or pushback at ${point}`,
  );
}

test('parked aircraft fit on the apron clear of terminal footprints and active centerlines', () => {
  for (const { center, heading, type } of parking) {
    const { length, wingspan } = performanceFor(type);
    const origin = new Vector2(...center);
    for (const fore of [-length / 2, -length / 4, 0, length / 4, length / 2]) {
      for (const side of [
        -wingspan / 2,
        -wingspan / 4,
        0,
        wingspan / 4,
        wingspan / 2,
      ]) {
        const position = new Vector2(fore, side)
          .rotateAround(new Vector2(), heading)
          .add(origin);
        checkApron(position.toArray());
      }
    }
  }
});

test('service vehicles stay on separate apron paths and use the supplied clock', () => {
  const scene = new Scene();
  const ramp = createRamp(scene, sfo);
  const tug = scene.getObjectByName('baggage tug')!;
  const truck = scene.getObjectByName('catering truck')!;
  ramp.update({ t: 0 } as Shift, 1);
  const start = tug.position.clone();
  for (let t = 0; t < 120; t += 0.5) {
    ramp.update({ t } as Shift, 1);
    for (const { position } of [tug, truck]) {
      checkApron([position.x, position.z]);
      for (const { center, heading, type } of parking) {
        const offset = new Vector2(
          position.x - center[0],
          position.z - center[1],
        );
        offset.rotateAround(new Vector2(), -heading);
        const { length, wingspan } = performanceFor(type);
        assert.ok(
          Math.abs(offset.x) > length / 2 + 4 ||
            Math.abs(offset.y) > wingspan / 2 + 4,
          `Service vehicle near parked aircraft at ${center}`,
        );
      }
    }
    assert.ok(tug.position.distanceTo(truck.position) > 8);
  }
  assert.ok(tug.position.distanceTo(start) > 1);
  ramp.update({ t: 0 } as Shift, 0);
  assert.deepEqual(tug.position, start);

  let disposed = false;
  assert.ok(tug instanceof Mesh);
  tug.geometry.addEventListener('dispose', () => {
    disposed = true;
  });
  ramp.dispose();
  assert.ok(disposed);
  assert.deepEqual(scene.children, []);
});
