import * as T from 'three';
import type { Point } from '../simulation/types.ts';

interface ApronLamp {
  position: Point;
  axis: Point;
  height: number;
}

export function makeApronPools(
  lights: ApronLamp[],
  elevation: (x: number, z: number) => number,
  material: T.ShaderMaterial,
) {
  const vertices: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const {
    position: [x, z],
    axis: [ux, uz],
  } of lights) {
    const offset = vertices.length / 3;
    const steps = 8;
    for (let row = 0; row <= steps; row++) {
      for (let column = 0; column <= steps; column++) {
        const u = column / steps;
        const v = row / steps;
        const along = v * 140 - 20;
        const across = (u - 0.5) * 122;
        const px = x + along * ux - across * uz;
        const pz = z + along * uz + across * ux;
        vertices.push(px, Math.max(0, elevation(px, pz)) + 0.32, pz);
        uvs.push(u, v);
        if (row === steps || column === steps) continue;
        const a = offset + row * (steps + 1) + column;
        const b = a + steps + 1;
        indices.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  const pool = new T.Mesh(geometry, material);
  pool.name = 'Airfield apron pools';
  pool.renderOrder = 4;
  return pool;
}

export function apronFloodlights(
  ramps: ApronLamp[],
  origin: { x: number; z: number },
  elevation: (x: number, z: number) => number,
) {
  const distance = ([x, z]: Point) => Math.hypot(x - origin.x, z - origin.z);
  const lights: T.PointLight[] = [];
  for (const {
    position: [x, z],
    height,
  } of ramps.toSorted((a, b) => distance(a.position) - distance(b.position))) {
    if (
      lights.some(
        ({ position }) => Math.hypot(position.x - x, position.z - z) < 120,
      )
    )
      continue;
    const light = new T.PointLight(0xffdfb6, 0, 155, 2);
    light.visible = false;
    light.name = 'Apron floodlight';
    light.position.set(x, Math.max(0, elevation(x, z)) + height, z);
    lights.push(light);
    if (lights.length === 4) break;
  }
  return lights;
}
