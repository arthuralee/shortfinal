import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { performanceFor } from '../../../aircraft/performance.ts';
import { parkedShadow } from '../../../render/parked-shadow.ts';
import { aircraftInstance, loadAircraft } from '../../../render/fleet.ts';
import { setAirfieldLightStands } from '../../../render/airfield-lights.ts';
import type { Point, Shift } from '../../../simulation/types.ts';
import type { Airport } from '../../types.ts';
import { parking, serviceRoutes } from './ramp-layout.ts';
import { elevationAt } from './terrain/sfo-terrain.ts';

function radialTexture() {
  const size = 32;
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const radius = Math.hypot((x + 0.5) / size - 0.5, (y + 0.5) / size - 0.5);
      const offset = 4 * (y * size + x);
      rgba.fill(255, offset, offset + 3);
      rgba[offset + 3] = 255 * Math.max(0, 1 - 2 * radius) ** 1.45;
    }
  }
  const texture = new T.DataTexture(rgba, size, size);
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

type BoxPart = [
  color: number,
  x: number,
  y: number,
  z: number,
  length: number,
  height: number,
  width: number,
];
const chassis = 0x363b42;
const windshield = 0x52717e;
const utilityWhite = 0xe0e4e2;
const baggageYellow = 0xe9b63c;

const tug: readonly BoxPart[] = [
  [chassis, 0, 0.65, 0, 4.2, 0.62, 2.12],
  [baggageYellow, 0.35, 1.04, 0, 3.55, 0.55, 1.98],
  [chassis, -0.54, 1.62, 0, 1.3, 0.83, 1.72],
  [windshield, 0.15, 1.65, 0, 0.16, 0.78, 1.67],
  [baggageYellow, -0.45, 2.13, 0, 1.65, 0.15, 1.78],
  [utilityWhite, 2.13, 0.93, -0.67, 0.13, 0.2, 0.36],
  [utilityWhite, 2.13, 0.93, 0.67, 0.13, 0.2, 0.36],
];
const truck: readonly BoxPart[] = [
  [chassis, 0, 0.84, 0, 7.05, 0.65, 2.35],
  [utilityWhite, 2.16, 1.75, 0, 2.22, 1.75, 2.33],
  [windshield, 3.29, 2.22, 0, 0.12, 0.66, 2.12],
  [utilityWhite, -1.25, 2.35, 0, 4.62, 2.38, 2.48],
  [baggageYellow, -1.25, 1.51, 0, 4.63, 0.18, 2.5],
];
const cart: readonly BoxPart[] = [
  [chassis, 0, 0.42, 0, 2.55, 0.25, 1.48],
  [utilityWhite, -0.05, 1.06, 0, 2.35, 1.28, 1.56],
  [baggageYellow, -0.05, 0.62, 0, 2.35, 0.12, 1.58],
  [chassis, 1.43, 0.43, 0, 0.48, 0.12, 0.18],
];

function coloredPart(geometry: T.BufferGeometry, hex: number) {
  const color = new T.Color(hex);
  const colors = new Float32Array(geometry.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
  return geometry;
}

function serviceModel(
  parts: readonly BoxPart[],
  wheelbase: number,
  track: number,
  wheel: number,
) {
  const pieces = parts.map(([color, x, y, z, length, height, width]) =>
    coloredPart(
      new T.BoxGeometry(length, height, width).translate(x, y, z),
      color,
    ),
  );
  for (const x of [-wheelbase / 2, wheelbase / 2]) {
    for (const z of [-track / 2, track / 2]) {
      pieces.push(
        coloredPart(
          new T.CylinderGeometry(wheel, wheel, 0.24, 8)
            .rotateX(Math.PI / 2)
            .translate(x, wheel, z),
          0x21242a,
        ),
      );
    }
  }
  const geometry = mergeGeometries(pieces);
  for (const piece of pieces) piece.dispose();
  return geometry;
}

function servicePath(waypoints: Point[]) {
  return new T.CatmullRomCurve3(
    waypoints.map(([x, z]) => new T.Vector3(x, elevationAt(x, z) + 0.12, z)),
    true,
  );
}

export function createRamp(
  scene: T.Scene,
  airport: Airport,
  load = loadAircraft,
) {
  setAirfieldLightStands(scene, parking);
  const group = new T.Group();
  group.name = airport.code + ' apron traffic and parked aircraft';
  const surface = new T.MeshStandardMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    roughness: 0.81,
  });
  const gradient = radialTexture();
  const shadowMaterial = new T.MeshBasicMaterial({
    map: gradient,
    color: 0x1b242c,
    transparent: true,
    depthWrite: false,
    opacity: 0.44,
  });
  const shadowGeometry = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  // Fleet instances share their geometry, materials and textures with live flights.
  const parked = new T.Group();
  parked.name = 'Parked aircraft';
  scene.add(parked);
  const pending = new Map(
    parking.map((stand) => {
      const [x, z] = stand.center;
      const { length, wingspan } = performanceFor(stand.type);
      return [
        stand,
        new T.Sphere(
          new T.Vector3(x, elevationAt(x, z), z),
          Math.hypot(length, wingspan) / 2,
        ),
      ];
    }),
  );
  function loadVisible(view: T.Frustum) {
    for (const [stand, bounds] of pending) {
      if (!view.intersectsSphere(bounds)) continue;
      pending.delete(stand);
      void load(stand).then((template) => {
        if (!template || !parked.parent) return;
        const dimensions = performanceFor(stand.type);
        const { mesh, bounds: box } = aircraftInstance(template, dimensions);
        const frame = new T.Group();
        frame.name =
          'Parked ' + (stand.appearance.livery ?? stand.appearance.equipment);
        frame.position.copy(bounds.center);
        frame.rotation.y = -stand.heading;
        mesh.position.y -= box.min.y;
        frame.add(
          mesh,
          parkedShadow(mesh, dimensions, shadowGeometry, shadowMaterial),
        );
        parked.add(frame);
      });
    }
  }

  const tugGeometry = serviceModel(tug, 2.55, 1.9, 0.47);
  const truckGeometry = serviceModel(truck, 4.57, 2.12, 0.58);
  const cartGeometry = serviceModel(cart, 1.62, 1.35, 0.34);
  function addVehicleShadow(vehicle: T.Mesh, length: number, width: number) {
    const contact = new T.Mesh(shadowGeometry, shadowMaterial);
    contact.position.set(0.22, 0.06, 0.31);
    contact.scale.set(length, 1, width);
    contact.renderOrder = 2;
    vehicle.add(contact);
  }
  const vehicles = serviceRoutes.map(({ vehicle, waypoints, speed, phase }) => {
    const path = servicePath(waypoints);
    const baggage = vehicle === 'baggage tug';
    const cab = new T.Mesh(baggage ? tugGeometry : truckGeometry, surface);
    cab.name = vehicle;
    addVehicleShadow(cab, baggage ? 5.2 : 8.6, 3.8);
    const lamp = new T.Sprite(
      new T.SpriteMaterial({
        map: gradient,
        color: 0xff991f,
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    lamp.position.set(baggage ? -0.55 : 2.38, baggage ? 2.38 : 2.81, 0);
    lamp.scale.setScalar(3.1);
    cab.add(lamp);
    const trailers = baggage
      ? [new T.Mesh(cartGeometry, surface), new T.Mesh(cartGeometry, surface)]
      : [];
    for (const trailer of trailers) addVehicleShadow(trailer, 3.4, 2.9);
    group.add(cab, ...trailers);
    return {
      cab,
      lamp,
      trailers,
      path,
      meters: path.getLength(),
      speed,
      phase,
    };
  });
  scene.add(group);

  const position = new T.Vector3();
  const direction = new T.Vector3();
  function move(
    object: T.Object3D,
    path: T.CatmullRomCurve3,
    progress: number,
  ) {
    path.getPointAt(T.MathUtils.euclideanModulo(progress, 1), position);
    path.getTangentAt(T.MathUtils.euclideanModulo(progress, 1), direction);
    object.position.copy(position);
    object.rotation.y = -Math.atan2(direction.z, direction.x);
  }

  return {
    update(state: Shift, daylight: number, view?: T.Frustum) {
      if (view) loadVisible(view);
      shadowMaterial.opacity = 0.29 + 0.3 * daylight;
      for (const {
        cab,
        lamp,
        trailers,
        path,
        meters,
        speed,
        phase,
      } of vehicles) {
        const time = state.t + phase;
        const progress = (time * speed) / meters;
        move(cab, path, progress);
        trailers.forEach((trailer, index) =>
          move(trailer, path, progress - (4 + index * 3.2) / meters),
        );
        const flash = time % 1.25 < 0.18;
        lamp.material.opacity = flash ? 1 : 0.24;
        lamp.scale.setScalar(flash ? 2.5 + 2.6 * (1 - daylight) : 1.22);
      }
    },
    dispose() {
      parked.removeFromParent();
      parked.traverse((part) => {
        if (part instanceof T.InstancedMesh) part.dispose();
      });
      parked.clear();
      pending.clear();
      shadowMaterial.dispose();
      group.removeFromParent();
      const geometries = new Set<T.BufferGeometry>();
      const materials = new Set<T.Material>();
      group.traverse((object) => {
        if (object instanceof T.Mesh) geometries.add(object.geometry);
        if (object instanceof T.Mesh || object instanceof T.Sprite)
          materials.add(object.material);
      });
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      gradient.dispose();
      group.clear();
    },
  };
}
