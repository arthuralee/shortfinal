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
      const texture = new T.Texture();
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
