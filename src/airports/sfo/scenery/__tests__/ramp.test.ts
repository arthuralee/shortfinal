import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  Box3,
  BoxGeometry,
  Frustum,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Scene,
  Vector2,
  Line3,
  Vector3,
} from 'three';
import { equipment, resolveAppearance } from '../../../../aircraft/catalog.ts';
import { elevationAt } from '../terrain/sfo-terrain.ts';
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

test('each stand has compatible paint or a complete embedded model', () => {
  for (const { appearance } of parking) {
    assert.deepEqual(resolveAppearance(appearance), appearance);
    assert(appearance.livery || equipment[appearance.equipment].embedded);
  }
});

test('parked jets load once in view, sit on the apron and leave shared fleet resources intact', async () => {
  const scene = new Scene();
  const stand = parking[0];
  const [x, z] = stand.center;
  const asset = new Group();
  const body = new Mesh(new BoxGeometry(5, 4, 7));
  const gear = new Mesh(new BoxGeometry(0.04, 1, 0.04));
  gear.name = 'landing-gear';
  gear.position.set(1, -2.5, 0);
  asset.add(body, gear);
  let disposed = false;
  for (const resource of [body.geometry, ...[body.material].flat()])
    resource.addEventListener('dispose', () => {
      disposed = true;
    });
  const calls: unknown[] = [];
  const ramp = createRamp(scene, sfo, async (request) => {
    calls.push(request.appearance);
    return asset;
  });
  const view = new Frustum();
  view.intersectsSphere = (sphere) =>
    sphere.center.x === x && sphere.center.z === z;
  const state = { t: 0 } as Shift;
  assert.equal(calls.length, 0);
  ramp.update(state, 1, view);
  ramp.update(state, 1, view);
  await Promise.resolve();
  assert.deepEqual(calls, [stand.appearance]);
  const frame = scene.getObjectByName('Parked ' + stand.appearance.livery)!;
  assert.equal(frame.rotation.y, -stand.heading);
  const wheel = frame.getObjectByName('landing-gear')!;
  assert(wheel && wheel !== gear);
  const shadow = frame.children[1];
  assert(shadow instanceof InstancedMesh);
  const instance = new Matrix4();
  shadow.getMatrixAt(shadow.count - 1, instance);
  const projected = new Vector3().setFromMatrixPosition(instance);
  const wheelCenter = frame.worldToLocal(wheel.getWorldPosition(new Vector3()));
  assert(Math.abs(projected.x - wheelCenter.x) < 1e-5);
  assert(Math.abs(projected.z - wheelCenter.z) < 1e-5);
  const jet = frame.children[0];
  assert.notEqual(jet, asset);
  assert.equal(asset.position.y, 0);
  assert.equal(asset.scale.x, 1);
  assert(
    Math.abs(new Box3().setFromObject(jet).min.y - elevationAt(x, z)) < 1e-6,
  );
  const size = new Box3().setFromObject(jet.clone()).getSize(new Vector3());
  assert(Math.abs(size.x - performanceFor(stand.type).length) < 1e-5);
  assert(Math.abs(size.z - performanceFor(stand.type).wingspan) < 1e-5);
  ramp.dispose();
  assert(!disposed);
  assert.equal(scene.children.length, 0);
});

test('missing models and late loads leave no parked plane or stray shadow', async () => {
  const scene = new Scene();
  let release: (model: Group) => void;
  const delayed = new Promise<Group>((resolve) => {
    release = resolve;
  });
  const ramp = createRamp(scene, sfo, async ({ appearance }) =>
    appearance === parking[0].appearance ? delayed : null,
  );
  const view = new Frustum();
  view.intersectsSphere = () => true;
  ramp.update({ t: 0 } as Shift, 1, view);
  await Promise.resolve();
  const parked = scene.children.find(
    (child) => child.name === 'Parked aircraft',
  )!;
  assert.deepEqual(parked.children, []);
  ramp.dispose();
  release!(new Group());
  await delayed;
  await Promise.resolve();
  assert.deepEqual(parked.children, []);
  assert.equal(scene.children.length, 0);
});
