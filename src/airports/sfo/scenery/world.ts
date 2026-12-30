import { buildings } from './buildings.ts';
export { roofUv } from './buildings.ts';
import type { Airport } from '../../types.ts';
import * as T from 'three';
import type { World } from '../../../render/scenery.ts';
import { setAirfieldLightTerrain } from '../../../render/airfield-lights.ts';
import { createRamp } from './ramp.ts';
import {
  setSurfaceWetness,
  sharpenSfoOrtho,
  fadeOrthoEdges,
} from './terrain/sfo-surface.ts';

export { renderTerminals, SFO_ROOF } from './terrain/sfo-roofs.ts';
import { SFO_AIRFIELD_UPDATE } from './terrain/sfo-airfield-update.ts';
import { SFO_DETAIL } from './terrain/sfo-detail.ts';
import { SFO_ORTHO, elevationAt } from './terrain/sfo-terrain.ts';
import { buildPavement } from './terrain/pavement.ts';
function ground(scene: T.Scene, renderer: T.WebGLRenderer) {
  const floorMat = new T.MeshStandardMaterial({
    color: 0x557781,
    roughness: 0.82,
    metalness: 0.01,
  });
  const bay = new T.Mesh(new T.PlaneGeometry(34000, 34000), floorMat);
  bay.rotation.x = -Math.PI / 2;
  bay.position.y = -1.7;
  scene.add(bay);
  const tiles = new T.TextureLoader(),
    loading = [];
  for (const t of SFO_ORTHO) {
    const w = t.xMax - t.xMin,
      h = t.zMax - t.zMin;
    const geo = new T.PlaneGeometry(w, h, 100, 140),
      v = geo.attributes.position;
    const x = (t.xMin + t.xMax) / 2,
      z = (t.zMin + t.zMax) / 2;
    for (let i = 0; i < v.count; i++)
      v.setZ(i, elevationAt(x + v.getX(i), z - v.getY(i)));
    geo.computeVertexNormals();
    const mat = new T.MeshStandardMaterial({
      color: 0xc4c5bd,
      roughness: 0.96,
      metalness: 0,
    });
    // Fade the texture into the surrounding bay at the outer perimeter,
    // not at the shared tile seam. Useful at shallow tower viewing angles.
    fadeOrthoEdges(mat);
    sharpenSfoOrtho(mat, t.width, t.height);
    const patch = new T.Mesh(geo, mat);
    patch.rotation.x = -Math.PI / 2;
    patch.position.set(x, -0.35, z);
    scene.add(patch);
    loading.push(
      tiles
        .loadAsync(t.url)
        .then((map) => {
          map.colorSpace = T.SRGBColorSpace;
          map.anisotropy = Math.min(
            8,
            renderer.capabilities.getMaxAnisotropy(),
          );
          mat.map = map;
          mat.needsUpdate = true;
        })
        .catch(() => {
          mat.color.set(0x707b68);
          return false;
        }),
    );
  }
  // Native higher-zoom ortho is a progressive refinement, not a
  // prerequisite for WebGL. Pre-feathered edges avoid visible seams in play.
  for (const t of [...SFO_DETAIL, SFO_AIRFIELD_UPDATE]) {
    const w = t.xMax - t.xMin,
      h = t.zMax - t.zMin,
      x = (t.xMin + t.xMax) / 2,
      z = (t.zMin + t.zMax) / 2;
    const geo = new T.PlaneGeometry(w, h, Math.ceil(w / 24), Math.ceil(h / 24)),
      v = geo.attributes.position;
    for (let i = 0; i < v.count; i++)
      v.setZ(i, elevationAt(x + v.getX(i), z - v.getY(i)));
    geo.computeVertexNormals();
    tiles
      .loadAsync(t.url)
      .then((map) => {
        map.colorSpace = T.SRGBColorSpace;
        map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        const mat = new T.MeshStandardMaterial({
          map,
          color: 0xc4c5bd,
          roughness: 0.96,
          metalness: 0,
          transparent: true,
          depthWrite: false,
        });
        sharpenSfoOrtho(mat, t.width, t.height);
        const detail = new T.Mesh(geo, mat);
        detail.rotation.x = -Math.PI / 2;
        detail.position.set(x, -0.315, z);
        // Draw the refresh over the earlier imagery regardless of load order.
        detail.renderOrder = t === SFO_AIRFIELD_UPDATE ? -1 : -2;
        scene.add(detail);
      })
      .catch(() => geo.dispose());
  }
  // Feather the modeled skyline into the bay haze.
  const geometry = new T.BufferGeometry(),
    far = [],
    opacity = [];
  const farRadius = 15700,
    segments = 480;
  for (let k = 0; k < segments; k++) {
    const a = (k / segments) * 2 * Math.PI,
      b = ((k + 1) / segments) * 2 * Math.PI;
    const h = (u: number) =>
      100 +
      Math.pow(Math.max(0, Math.sin(u * 4) + 0.45 * Math.sin(u * 14)), 2) *
        120 +
      Math.max(0, Math.cos(u + 2.7)) * 380;
    const point = (u: number, y: number) => [
      Math.cos(u) * farRadius,
      y,
      Math.sin(u) * farRadius,
    ];
    for (const [lo, hi, fa, fb] of [
      [-18, 0.65, 0.38, 0.36],
      [0.65, 1, 0.36, 0.17],
      [1, 1.16, 0.17, 0],
    ]) {
      const y = (u: number, f: number) => (f < 0 ? f : h(u) * f);
      far.push(
        ...point(a, y(a, lo)),
        ...point(b, y(b, lo)),
        ...point(a, y(a, hi)),
        ...point(a, y(a, hi)),
        ...point(b, y(b, lo)),
        ...point(b, y(b, hi)),
      );
      opacity.push(fa, fa, fb, fb, fa, fb);
    }
  }
  geometry.setAttribute('position', new T.Float32BufferAttribute(far, 3));
  geometry.setAttribute('mistAlpha', new T.Float32BufferAttribute(opacity, 1));
  const hillOpacity = { value: 0.7 };
  const hills = new T.Mesh(
    geometry,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      uniforms: { hillOpacity },
      vertexShader:
        'attribute float mistAlpha; varying float haze; void main(){haze=mistAlpha;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader:
        'varying float haze; uniform float hillOpacity; void main(){gl_FragColor=vec4(.042,.066,.096,haze*hillOpacity);}',
    }),
  );
  hills.name = 'Distant hills';
  scene.add(hills);
  return {
    ready: Promise.all(loading).then((p) => p.every((x) => x !== false)),
    updateVisibility(visibility: number) {
      hills.visible = visibility > 10_000;
      hillOpacity.value =
        0.7 * T.MathUtils.smoothstep(visibility, 10_000, 16_000);
    },
  };
}
export async function buildSfoWorld(
  scene: T.Scene,
  renderer: T.WebGLRenderer,
  airport: Airport,
): Promise<World | null> {
  setAirfieldLightTerrain(scene, elevationAt);
  const terrain = ground(scene, renderer);
  const signs = buildPavement(
    scene,
    renderer.capabilities.getMaxAnisotropy(),
    airport,
  );
  buildings(scene, renderer);
  if (!(await terrain.ready)) {
    signs.dispose();
    return null;
  }
  const ramp = createRamp(scene, airport);
  return {
    update(state, conditions, view) {
      signs.update(conditions.daylight);
      setSurfaceWetness(scene, conditions.rain);
      terrain.updateVisibility(conditions.visibility);
      ramp.update(state, conditions.daylight, view);
    },
    dispose: () => {
      signs.dispose();
      ramp.dispose();
    },
  };
}
