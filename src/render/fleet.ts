import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  equipmentUrl,
  legacyModelUrl,
  liveryUrl,
  resolveAppearance,
  type Appearance,
} from '../game/fleet.ts';
import type { FlightStrip } from '../game/types.ts';

function cached<T>(load: (id: string) => Promise<T>) {
  const pending = new Map<string, Promise<T>>();
  return (id: string) => {
    if (!pending.has(id)) pending.set(id, load(id));
    return pending.get(id)!;
  };
}
const gltf = new GLTFLoader(),
  images = new T.TextureLoader();
async function geometry(url: string) {
  const scene = (await gltf.loadAsync(url)).scene;
  scene.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    o.castShadow = true;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (m instanceof T.MeshStandardMaterial) {
        m.roughness = Math.max(0.37, m.roughness || 0.4);
        m.envMapIntensity = 0.28;
        if (m.map) m.map.anisotropy = 12;
      }
    }
  });
  return scene;
}
export function createFleetLoader(
  loadMesh = (id: string) => geometry(equipmentUrl(id)),
  loadPaint = (id: string) => images.loadAsync(liveryUrl(id)),
) {
  const mesh = cached(loadMesh);
  const paint = cached(async (id) => {
    const texture = await loadPaint(id);
    texture.flipY = false;
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = 12;
    return texture;
  });
  const template = cached(async (key) => {
    const [id, skin] = key.split('/');
    const [base, map] = await Promise.all([
      mesh(id),
      skin ? paint(skin).catch(() => null) : null,
    ]);
    const model = base.clone(true);
    // Instances share immutable buffers. Materials belong to one paint only.
    model.traverse((o) => {
      if (!(o instanceof T.Mesh)) return;
      const tint = (m: T.MeshStandardMaterial) => {
        const copy = m.clone();
        copy.map = map;
        if (!map) copy.color.set(0xbac2c9);
        return copy;
      };
      o.material = Array.isArray(o.material)
        ? o.material.map(tint)
        : tint(o.material);
    });
    model.userData.livery = map ? skin : null;
    return model;
  });
  return (asset: Appearance) => {
    const choice = resolveAppearance(asset);
    if (!choice) return Promise.resolve(null);
    return template(choice.equipment + '/' + (choice.livery ?? '')).catch(
      () => null,
    );
  };
}
const resolve = createFleetLoader();
const legacy = cached((id: string) =>
  geometry(legacyModelUrl(id)).catch(() => null),
);
export function loadAircraft(
  p: Pick<FlightStrip, 'appearance' | 'legacyModel'>,
) {
  if (p.appearance) return resolve(p.appearance);
  return p.legacyModel ? legacy(p.legacyModel) : Promise.resolve(null);
}
// Resize the instance only. Different aircraft types can share a stand-in mesh.
export function aircraftInstance(
  template: T.Group,
  performance?: Pick<
    import('../game/aircraft-performance.ts').AircraftPerformance,
    'length' | 'wingspan'
  >,
) {
  const mesh = template.clone(true);
  const bounds = new T.Box3().setFromObject(mesh);
  if (performance && !bounds.isEmpty()) {
    const { x, z } = bounds.getSize(new T.Vector3());
    if (x && z) {
      mesh.scale.x *= performance.length / x;
      mesh.scale.z *= performance.wingspan / z;
      bounds.setFromObject(mesh);
    }
  }
  return { mesh, bounds };
}

export async function prepareFleet(assets: Appearance[]) {
  return (
    await Promise.all(
      assets.map(async (asset) => {
        const model = await resolve(asset);
        return (
          model &&
          (!asset.livery || model.userData.livery === asset.livery) &&
          !new T.Box3().setFromObject(model).isEmpty()
        );
      }),
    )
  ).every(Boolean);
}
