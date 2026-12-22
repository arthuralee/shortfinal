import * as T from 'three';
import { apronFloodlights, makeApronPools } from './airfield-light-apron.ts';
import {
  apronFragment,
  apronVertex,
  pointFragment,
  pointVertex,
} from './airfield-light-shaders.ts';
import { createAirportGeometry } from '../airports/geometry.ts';
import type { Airport } from '../airports/types.ts';
import type { Conditions } from '../environment/conditions.ts';
import type { Point } from '../simulation/types.ts';
import { sceneryFor } from './scenery.ts';

const white = new T.Color(0xffefd7);
const approachWhite = new T.Color(0xfff4e9);
const amber = new T.Color(0xffcd76);
const red = new T.Color(0xff4938);
const green = new T.Color(0x52ffb4);
const taxiGreen = new T.Color(0x36ff9d);
const taxiBlue = new T.Color(0x4784ff);
const rampAmber = new T.Color(0xffd6a5);
const dark = new T.Color(0x000000);

const terrainByScene = new WeakMap<T.Scene, (x: number, z: number) => number>();
const rampsByScene = new WeakMap<T.Scene, readonly RampLightStand[]>();

interface RampLightStand {
  center: Point;
  heading: number;
}

export function setAirfieldLightStands(
  scene: T.Scene,
  stands: readonly RampLightStand[],
) {
  rampsByScene.set(scene, stands);
}

export function setAirfieldLightTerrain(
  scene: T.Scene,
  elevationAt: (x: number, z: number) => number,
) {
  terrainByScene.set(scene, elevationAt);
}

interface Lamp {
  position: Point;
  height: number;
  front: T.Color;
  back: T.Color;
  axis: Point;
  size: number;
  power: number;
}

function lamp(
  position: Point,
  front: T.Color,
  size: number,
  power: number,
  axis: Point = [0, 0],
  back = front,
  height = 0.65,
): Lamp {
  return { position, height, front, back, axis, size, power };
}

type AirportGeometry = ReturnType<typeof createAirportGeometry>;
type Lane = ReturnType<AirportGeometry['lane']>;

function directionalLights(geometry: AirportGeometry, lanes: Lane[]) {
  const runway: Lamp[] = [];
  const approach: Lamp[] = [];
  const thresholds = new Map<string, Point[]>();
  for (const lane of lanes) {
    const world = (along: number, across = 0) =>
      geometry.localToWorld(lane, [along, across]);
    const axis: Point = [lane.ux, lane.uz];
    const strip = thresholds.get(lane.pavement) ?? [];
    strip.push(world(lane.threshold));
    thresholds.set(lane.pavement, strip);
    const lamps = Math.max(5, Math.round(lane.halfWidth / 2.7));
    const atEnd = Math.abs(lane.len - lane.threshold) < 1;
    for (let i = 0; i <= lamps; i++) {
      const across = ((2 * i) / lamps - 1) * (lane.halfWidth - 2);
      runway.push(
        lamp(
          world(lane.threshold, across),
          green,
          1.05,
          0.92,
          axis,
          atEnd ? red : dark,
        ),
      );
    }
    const exits = lane.routes?.exits;
    if (exits && Object.keys(exits).length === 0) continue;
    for (let distance = 45; distance <= 630; distance += 45) {
      for (const across of [-3.5, 0, 3.5])
        approach.push(
          lamp(
            world(lane.threshold + distance, across),
            approachWhite,
            1.12,
            0.84,
            axis,
            dark,
            1.1,
          ),
        );
      if (distance === 315)
        for (const across of [-22, -15, -8, 8, 15, 22])
          approach.push(
            lamp(
              world(lane.threshold + distance, across),
              approachWhite,
              1.14,
              0.9,
              axis,
              dark,
              1.1,
            ),
          );
    }
  }
  return { runway, approach, thresholds };
}

function pavementLights(airport: Airport, thresholds: Map<string, Point[]>) {
  const runway: Lamp[] = [];
  for (const [id, { start, end, width = 45 }] of Object.entries(
    airport.pavements,
  )) {
    const dx = end[0] - start[0];
    const dz = end[1] - start[1];
    const length = Math.hypot(dx, dz);
    if (!length) continue;
    const axis: Point = [dx / length, dz / length];
    const world = (along: number, across = 0): Point => [
      start[0] + axis[0] * along - axis[1] * across,
      start[1] + axis[1] * along + axis[0] * across,
    ];
    const farColor = (remaining: number, i: number) =>
      remaining < 300 || (remaining < 900 && i % 2 === 0) ? red : white;
    const edges = Math.ceil(length / 53);
    for (let i = 1; i < edges; i++) {
      const q = (i / edges) * length;
      for (const across of [-width / 2, width / 2])
        runway.push(
          lamp(
            world(q, across),
            q < 475 ? amber : white,
            1.02,
            0.78,
            axis,
            length - q < 475 ? amber : white,
          ),
        );
    }
    const centers = Math.ceil(length / 29);
    for (let i = 1; i < centers; i++) {
      const q = (i / centers) * length;
      runway.push(
        lamp(
          world(q),
          farColor(q, i),
          0.85,
          0.55,
          axis,
          farColor(length - q, i),
        ),
      );
    }
    for (const [q, facing] of [
      [0, axis],
      [length, [-axis[0], -axis[1]]],
    ] as [number, Point][]) {
      const [x, z] = world(q);
      if (
        thresholds.get(id)?.some(([tx, tz]) => Math.hypot(tx - x, tz - z) < 1)
      )
        continue;
      const row = Math.max(5, Math.round(width / 5.4));
      for (let i = 0; i <= row; i++)
        runway.push(
          lamp(
            world(q, ((2 * i) / row - 1) * (width / 2 - 2)),
            red,
            1.04,
            0.86,
            facing,
            dark,
          ),
        );
    }
  }
  return runway;
}

function groundLights(
  airport: Airport,
  paths: Point[][],
  stands: readonly RampLightStand[],
) {
  const apron = stands.map(({ center: [x, z], heading }) => {
    const noseX = Math.cos(heading);
    const noseZ = Math.sin(heading);
    return lamp(
      [x + noseX * 31 - noseZ * 13, z + noseZ * 31 + noseX * 13],
      rampAmber,
      1.48,
      0.92,
      [-noseX, -noseZ],
      rampAmber,
      21,
    );
  });
  if (airport.ground) {
    const pushbacks = new Set(
      Object.values(airport.ground.stands).map(({ pushback }) => pushback),
    );
    for (const [id, path] of Object.entries(airport.ground.segments)) {
      if (!pushbacks.has(id)) paths.push(path);
    }
    for (const id of pushbacks) {
      const [stand, away] = airport.ground.segments[id] ?? [];
      if (!stand || !away) continue;
      const dx = away[0] - stand[0];
      const dz = away[1] - stand[1];
      const length = Math.hypot(dx, dz);
      if (!length) continue;
      const position: Point = [
        stand[0] - (dx * 13 + dz * 16) / length,
        stand[1] + (dx * 16 - dz * 13) / length,
      ];
      if (
        apron.some(
          ({ position: [x, z] }) =>
            Math.hypot(position[0] - x, position[1] - z) < 62,
        )
      )
        continue;
      apron.push(
        lamp(
          position,
          rampAmber,
          1.35,
          0.83,
          [dx / length, dz / length],
          rampAmber,
          14,
        ),
      );
    }
  }
  return apron;
}

function taxiLights(
  geometry: AirportGeometry,
  lanes: Lane[],
  paths: Point[][],
) {
  const taxi: Lamp[] = [];
  const occupied = new Set<string>();
  const addTaxi = (p: Point, color: T.Color, size: number, power: number) => {
    if (
      lanes.some((lane) => {
        const [along, across] = geometry.worldToLocal(lane, p);
        return (
          along > -10 &&
          along < lane.len + 10 &&
          Math.abs(across) < lane.halfWidth + 4
        );
      })
    )
      return;
    const cell = `${Math.round(p[0] / 7)},${Math.round(p[1] / 7)}`;
    if (occupied.has(cell)) return;
    occupied.add(cell);
    taxi.push(lamp(p, color, size, power, [0, 0], color, 0.43));
  };
  for (const path of paths) {
    let next = 14;
    let sample = 0;
    for (let i = 1; i < path.length; i++) {
      const [x, z] = path[i - 1];
      const [endX, endZ] = path[i];
      const dx = endX - x;
      const dz = endZ - z;
      const length = Math.hypot(dx, dz);
      for (; next < length; next += 29, sample++) {
        const p: Point = [x + (dx * next) / length, z + (dz * next) / length];
        addTaxi(p, taxiGreen, 0.86, 0.55);
        if (sample % 2 === 0 && next > 4 && next < length - 4) {
          for (const offset of [-9, 9])
            addTaxi(
              [p[0] - (dz * offset) / length, p[1] + (dx * offset) / length],
              taxiBlue,
              1.03,
              0.82,
            );
        }
      }
      next -= length;
    }
  }
  return taxi;
}

function makeLayout(airport: Airport, stands: readonly RampLightStand[]) {
  const geometry = createAirportGeometry(airport);
  const lanes = Object.keys(airport.directions).map(geometry.lane);
  const { runway, approach, thresholds } = directionalLights(geometry, lanes);
  const paths = geometry.taxiPaths();
  const apron = groundLights(airport, paths, stands);
  return {
    runway: [...runway, ...pavementLights(airport, thresholds)],
    approach,
    taxi: taxiLights(geometry, lanes, paths),
    apron,
  };
}

function makePoints(
  name: string,
  lights: Lamp[],
  elevation: (x: number, z: number) => number,
  material: T.ShaderMaterial,
) {
  const positions: number[] = [];
  const front: number[] = [];
  const back: number[] = [];
  const axes: number[] = [];
  const settings: number[] = [];
  for (const {
    position: [x, z],
    height,
    front: a,
    back: b,
    axis,
    size,
    power,
  } of lights) {
    positions.push(x, Math.max(0, elevation(x, z)) + height, z);
    front.push(a.r, a.g, a.b);
    back.push(b.r, b.g, b.b);
    axes.push(...axis);
    settings.push(size, power);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('litFront', new T.Float32BufferAttribute(front, 3));
  geometry.setAttribute('litBack', new T.Float32BufferAttribute(back, 3));
  geometry.setAttribute('facing', new T.Float32BufferAttribute(axes, 2));
  geometry.setAttribute('lamp', new T.Float32BufferAttribute(settings, 2));
  const points = new T.Points(geometry, material);
  points.name = `Airfield ${name}`;
  points.renderOrder = 5;
  return points;
}

export function createAirfieldLights(scene: T.Scene, airport: Airport) {
  const layout = makeLayout(airport, rampsByScene.get(scene) ?? []);
  const elevation = terrainByScene.get(scene) ?? (() => 0);
  const group = new T.Group();
  group.name = 'Airfield lighting';
  const origin = sceneryFor(airport).camera ?? airport.view;
  const floodlights = apronFloodlights(layout.apron, origin, elevation);
  for (const light of floodlights) group.add(light);
  const windowMaterials = new Map<T.MeshStandardMaterial, number>();
  scene.traverse((object) => {
    if (!(object instanceof T.Mesh)) return;
    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];
    for (const material of materials) {
      if (
        material instanceof T.MeshStandardMaterial &&
        material.name === 'terminal-window-light'
      )
        windowMaterials.set(material, material.emissiveIntensity);
    }
  });
  const uniforms = {
    dusk: { value: 0 },
    apronPower: { value: 0 },
    pixelRatio: { value: 1 },
    visibility: { value: 20000 },
    wet: { value: 0 },
  };
  const material = new T.ShaderMaterial({
    uniforms,
    vertexShader: pointVertex,
    fragmentShader: pointFragment,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    toneMapped: false,
  });
  const materials = [material];
  for (const [name, lights] of Object.entries(layout)) {
    if (!lights.length) continue;
    const points = makePoints(name, lights, elevation, material);
    points.onBeforeRender = (r) => {
      uniforms.pixelRatio.value = r.getPixelRatio();
    };
    group.add(points);
  }
  if (layout.apron.length) {
    const poolMaterial = new T.ShaderMaterial({
      uniforms,
      vertexShader: apronVertex,
      fragmentShader: apronFragment,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      blending: T.AdditiveBlending,
      toneMapped: false,
    });
    group.add(makeApronPools(layout.apron, elevation, poolMaterial));
    materials.push(poolMaterial);
  }
  scene.add(group);
  return {
    update(conditions: Conditions) {
      const dusk = 1 - T.MathUtils.smoothstep(conditions.daylight, 0.06, 0.74);
      const lowVisibility =
        1 - T.MathUtils.smoothstep(conditions.visibility, 2300, 7200);
      uniforms.dusk.value = Math.max(dusk, 0.075 + lowVisibility * 0.72);
      uniforms.apronPower.value = Math.max(dusk, lowVisibility * 0.28);
      uniforms.visibility.value = Math.max(200, conditions.visibility);
      uniforms.wet.value = conditions.rain;
      for (const light of floodlights) {
        light.visible = uniforms.apronPower.value > 0.025;
        light.intensity = uniforms.apronPower.value * 4800;
      }
      for (const [window, original] of windowMaterials)
        window.emissiveIntensity = original + uniforms.apronPower.value * 2.7;
    },
    dispose() {
      group.removeFromParent();
      for (const object of group.children) {
        if (object instanceof T.Points || object instanceof T.Mesh)
          object.geometry.dispose();
      }
      for (const shader of materials) shader.dispose();
      for (const [window, original] of windowMaterials)
        window.emissiveIntensity = original;
    },
  };
}
