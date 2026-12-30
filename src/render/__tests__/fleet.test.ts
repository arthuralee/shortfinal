import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { aircraftInstance, createFleetLoader } from '../fleet.ts';
import bankAssets from '../../airports/sfo/scenarios/sfo-bank-assets.json' with { type: 'json' };

test('paint instances reuse the real aircraft buffers without sharing mutable materials', async () => {
  const meshes = [],
    textures = [];
  const load = createFleetLoader(
    async (id) => {
      meshes.push(id);
      const bytes = readFileSync('public/models/equipment/' + id + '.glb');
      const gltf = await new GLTFLoader().parseAsync(
        Uint8Array.from(bytes).buffer,
        '',
      );
      return gltf.scene;
    },
    async (id) => {
      textures.push(id);
      const texture = new T.Texture<HTMLImageElement>();
      texture.name = id;
      return texture;
    },
  );
  const asset = bankAssets.UAL1243;
  const [ua, as, again] = await Promise.all([
    load(asset),
    load({ ...asset, livery: 'asa-b738' }),
    load(asset),
  ]);
  const first = (o) => o.getObjectByProperty('isMesh', true);
  assert.equal(ua, again);
  assert.deepEqual(meshes, ['b738-scimitar']);
  assert.deepEqual(textures.sort(), ['asa-b738', 'ual-b738']);
  assert.equal(first(ua).geometry, first(as).geometry);
  assert.notEqual(first(ua).material, first(as).material);
  assert.equal(first(ua).material.map.name, 'ual-b738');
  assert.equal(first(as).material.map.name, 'asa-b738');
  assert.equal(first(ua).material.map.flipY, false);
  const neutral = await load({ ...asset, livery: 'aca-a321' });
  assert.equal(first(neutral).material.map, null);
  assert.equal(neutral, await load({ ...asset, livery: 'unknown' }));
  assert.equal(first(ua).material.map.name, 'ual-b738');
  assert.equal(await load({ equipment: 'unknown' }), null);
  const [ge, pw] = await Promise.all([
    load(bankAssets.UAL507),
    load(bankAssets.UAL948),
  ]);
  assert.notEqual(first(ge).geometry, first(pw).geometry);
  assert.equal(first(ge).material.map, first(pw).material.map);
  assert.equal(textures.filter((x) => x === 'ual-b772').length, 1);
});

test('two lengths of aircraft can share a mesh without resizing the cached model', () => {
  const template = new T.Group();
  template.add(new T.Mesh(new T.BoxGeometry(60, 12, 60)));
  const a = aircraftInstance(template, { length: 68.28, wingspan: 60.12 });
  const b = aircraftInstance(template, { length: 56.72, wingspan: 60.12 });
  for (const [instance, length] of [
    [a, 68.28],
    [b, 56.72],
  ] as const) {
    const size = instance.bounds.getSize(new T.Vector3());
    assert(Math.abs(size.x - length) < 1e-6);
    assert(Math.abs(size.z - 60.12) < 1e-6);
    assert.equal(size.y, 12);
  }
  assert.deepEqual(template.scale.toArray(), [1, 1, 1]);
});

test('equipment with built-in paint shares its template and retains its original textures', async () => {
  const map = new T.Texture();
  let loads = 0;
  const load = createFleetLoader(
    async () => {
      loads++;
      const group = new T.Group();
      group.add(
        new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial({ map })),
      );
      return group;
    },
    async () => assert.fail('unexpected external paint'),
  );
  const equipment = 'jetblue-a320';
  const first = await load({ equipment });
  assert.equal(first.children[0].material.map, map);
  assert.equal(await load({ equipment, livery: 'ual-a320' }), first);
  assert.equal(loads, 1);
});

test('failed mesh and degraded paint can recover on the next request', async () => {
  const asset = bankAssets.UAL1243;
  let meshes = 0,
    paints = 0;
  const load = createFleetLoader(
    async () => {
      if (++meshes === 1) throw new Error('temporary geometry failure');
      const result = new T.Group();
      result.add(new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial()));
      return result;
    },
    async () => {
      if (++paints <= 2) throw new Error('temporary paint failure');
      return new T.Texture();
    },
  );
  assert.equal(await load(asset), null);
  const neutral = await load(asset);
  assert.equal(neutral.userData.livery, null);
  const recovered = await load(asset);
  assert.equal(recovered.userData.livery, asset.livery);
  assert.equal(await load(asset), recovered);
  assert.equal(meshes, 2);
  assert.equal(paints, 3);
});

test('fleet prefetch follows first usage, bounds concurrent work and drops queued loads when closed', async () => {
  const { createFleetPlan } = await import('../fleet-plan.ts');
  const fleet = Object.fromEntries(
    ['a', 'b', 'c', 'late', 'd', 'e', 'f'].map((id) => [
      id,
      { appearance: { equipment: id } },
    ]),
  );
  const loaded = [];
  const pending = [];
  const plan = createFleetPlan(
    {
      fleet,
      seeds: [
        ['late', '09', 800],
        ['b', '09', 80],
        ['c', '09', 90],
        ['a', '09', 0],
        ['a', '09', 70],
        ['d', '09', 121],
        ['e', '09', 125],
        ['f', '09', 126],
      ],
    },
    ({ equipment }) => {
      loaded.push(equipment);
      return new Promise((resolve) => pending.push(resolve));
    },
  );
  plan.advance(0);
  assert.deepEqual(loaded, ['a', 'b']);
  pending.shift()();
  await Promise.resolve();
  assert.deepEqual(loaded, ['a', 'b', 'c']);
  pending.splice(0).forEach((resolve) => resolve());
  await Promise.resolve();
  assert.deepEqual(loaded, ['a', 'b', 'c']);
  plan.advance(10);
  assert.deepEqual(loaded, ['a', 'b', 'c', 'd', 'e']);
  plan.close();
  pending.splice(0).forEach((resolve) => resolve());
  await Promise.resolve();
  plan.advance(900);
  assert.deepEqual(loaded, ['a', 'b', 'c', 'd', 'e']);
});

test('the network pool hands back slots after failures', async () => {
  const { limitRequests } = await import('../fleet-plan.ts');
  const run = limitRequests(4);
  let count = 0,
    peak = 0;
  const results = await Promise.allSettled(
    Array.from({ length: 30 }, (_, i) =>
      run(async () => {
        peak = Math.max(peak, ++count);
        await Promise.resolve();
        count--;
        if (i < 4) throw new Error('offline');
      }),
    ),
  );
  assert.equal(peak, 4);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 26);
});
