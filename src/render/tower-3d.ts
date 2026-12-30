import { towerLens } from './tower-optics.ts';
import type { Aircraft, Point, Shift } from '../simulation/types.ts';
import type { Airport } from '../airports/types.ts';
import * as T from 'three';
import { aircraftInstance, loadAircraft } from './fleet.ts';
import { createAirportGeometry } from '../airports/geometry.ts';
import type { Conditions } from '../environment/conditions.ts';
import { createAtmosphere } from './atmosphere.ts';
import { createAirfieldLights } from './airfield-lights.ts';
import { aircraftMotion } from './aircraft-motion.ts';
import { sceneryFor, type World } from './scenery.ts';
import { standIn } from './stand-in.ts';
export { planFleet } from './fleet.ts';

import { renderer, resize } from './webgl.ts';
import {
  softShadow,
  lampTexture,
  point,
  setLights,
} from './aircraft-lights.ts';
const unavailable = () => ({ ready: false as const });
export function createTower3D(canvas: HTMLCanvasElement, airport: Airport) {
  const scene = sceneryFor(airport);
  if (!scene?.world) return unavailable();
  let r;
  try {
    r = renderer(canvas);
  } catch {
    return unavailable();
  }
  let lost = false;
  let disposed = false;
  const events = new AbortController();
  const fallback = standIn();

  canvas.addEventListener(
    'webglcontextlost',
    (e) => {
      e.preventDefault();
      lost = true;
    },
    { signal: events.signal },
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      lost = false;
    },
    { signal: events.signal },
  );
  const s = new T.Scene(),
    c = new T.PerspectiveCamera(42, 1, 3, 46000),
    objects = new Map();
  const atmosphere = createAtmosphere(s);
  const { lane } = createAirportGeometry(airport);
  let field: World | null = null;
  let fixtures: ReturnType<typeof createAirfieldLights> | undefined;
  scene
    .world(s, r, airport)
    .then((world) => {
      if (disposed) {
        world?.dispose();
        return;
      }
      if (!world) return;
      fixtures = createAirfieldLights(s, airport);
      field = world;
    })
    .catch((error) => console.warn('Tower scenery failed to load', error));
  const shadows = softShadow(),
    lights = lampTexture();

  const frustum = new T.Frustum(),
    viewProjection = new T.Matrix4();
  const labelProjector = new T.Vector3();
  const cameraBase = scene.camera ?? {
    x: airport.view.x,
    y: airport.view.height,
    z: airport.view.z,
  };
  function make(p: Aircraft) {
    const frame = new T.Group(),
      moving = new T.Group(),
      shadow = new T.Mesh(
        new T.PlaneGeometry(1, 1),
        new T.MeshBasicMaterial({
          map: shadows,
          transparent: true,
          depthWrite: false,
        }),
      );
    shadow.rotation.x = -Math.PI / 2;
    shadow.renderOrder = 2;
    frame.add(moving, shadow);
    s.add(frame);
    const nav = [
      point(0xff4635, lights),
      point(0x50edae, lights),
      point(0xfff2bc, lights),
      point(0xff4030, lights),
    ];
    for (const l of nav) moving.add(l);
    const item = {
      frame,
      moving,
      shadow,
      nav,
      mesh: null as T.Group | null,
      bounds: null as T.Box3 | null,
      appearance: p.appearance,
    };
    objects.set(p.id, item);
    function install(asset: T.Group) {
      if (item.mesh) moving.remove(item.mesh);
      const { mesh, bounds: b } = aircraftInstance(asset, p.motion?.perf);
      item.mesh = mesh;
      item.bounds = b;
      moving.add(mesh);
      nav[0].position.set(-3, 2, b.min.z + 0.2);
      nav[1].position.set(-3, 2, b.max.z - 0.2);
      nav[2].position.set(b.max.x * 0.83, 2.5, 0);
      nav[3].position.set(1, b.min.y + 5.2, 0);
      for (const l of nav) l.scale.setScalar(5);
    }
    install(fallback);
    loadAircraft(p).then((asset) => {
      if (asset && objects.get(p.id) === item) install(asset);
    });
    return item;
  }
  let paneCamera:
    Parameters<typeof import('./view-math.ts').cabMullions>[0] | null = null;
  return {
    ready: true as const,
    dispose() {
      disposed = true;
      events.abort();
      objects.clear();
      fixtures?.dispose();
      field?.dispose();
      atmosphere.dispose();
      shadows.dispose();
      lights.dispose();
      r.dispose();
      s.clear();
    },
    paneCamera: () => paneCamera,
    tag(p: Aircraft): Point | null {
      const { x, y, z } = labelProjector.set(p.x, p.y + 19, p.z).project(c);
      if (x > 1 || x < -1 || y > 1 || y < -1 || z > 1 || z < -1) return null;
      return [(x + 1) * 50, (1 - y) * 50];
    },
    render(
      state: Shift,
      conditions: Conditions,
      pan: number,
      zoom: number,
      track: string | null,
      tilt = 0,
    ) {
      if (lost || !field) return false;
      atmosphere.update(conditions);
      fixtures?.update(conditions);
      const size = resize(r, canvas, 3_200_000);
      if (!size) return false;
      const [w, h] = size;
      c.position.set(cameraBase.x, cameraBase.y, cameraBase.z);
      const target = track && state.planes[track];
      if (target)
        zoom = Math.min(
          24,
          zoom *
            Math.max(
              1,
              Math.min(
                4,
                c.position.distanceTo(
                  new T.Vector3(target.x, target.y, target.z),
                ) / 700,
              ),
            ),
        );
      const lens = towerLens(w, h, true);
      const focal = (target ? w * 0.49 : lens.focal) * zoom;
      const offsetX = target ? -w * 0.13 : 0,
        offsetY = target ? h * 0.065 : h / 2 - lens.cy;
      c.fov = (2 * Math.atan(h / (2 * focal)) * 180) / Math.PI;
      c.aspect = w / h;
      c.setViewOffset(w, h, offsetX, offsetY, w, h);
      const heading = target
        ? Math.atan2(target.x - cameraBase.x, cameraBase.z - target.z)
        : pan;
      const pitch = target
        ? Math.atan2(
            target.y + 4 - cameraBase.y,
            Math.hypot(target.x - cameraBase.x, target.z - cameraBase.z),
          )
        : tilt;
      paneCamera = {
        w,
        h,
        heading,
        tilt: pitch,
        focal,
        cx: w / 2 - offsetX,
        cy: h / 2 - offsetY,
      };
      if (target) c.lookAt(target.x, target.y + 4, target.z);
      else
        c.lookAt(
          cameraBase.x + Math.sin(pan) * 1000,
          cameraBase.y + Math.tan(tilt) * 1000,
          cameraBase.z - Math.cos(pan) * 1000,
        );
      c.updateMatrixWorld();
      frustum.setFromProjectionMatrix(
        viewProjection.multiplyMatrices(
          c.projectionMatrix,
          c.matrixWorldInverse,
        ),
      );
      field.update(state, conditions, frustum);
      for (const [id, o] of objects)
        if (!state.planes[id] || state.planes[id].appearance !== o.appearance) {
          s.remove(o.frame);
          o.shadow.geometry.dispose();
          o.shadow.material.dispose();
          for (const l of o.nav) l.material.dispose();
          objects.delete(id);
        }
      for (const p of Object.values(state.planes)) {
        const o = objects.get(p.id) || make(p);
        o.frame.visible =
          !!o.mesh &&
          p.phase !== 'parked' &&
          !(p.phase === 'departed' && p.y < 1);
        if (!o.frame.visible) continue;
        o.frame.position.set(p.x, p.y, p.z);
        const pose = aircraftMotion(
          p,
          state.t,
          conditions,
          lane(p.rwy).threshold,
        );
        o.moving.rotation.set(pose.bank, -p.heading, pose.pitch, 'YZX');
        const b = o.bounds;
        const gear = o.mesh.getObjectByName('landing-gear');
        if (gear) gear.visible = p.y < 18 || (p.phase === 'final' && p.y < 205);
        o.shadow.visible = pose.shadowOpacity > 0;
        o.shadow.position.set(pose.shadowX, -p.y + 0.17, pose.shadowZ);
        o.shadow.rotation.z = p.heading;
        o.shadow.scale.set(b.max.x - b.min.x + 9, b.max.z - b.min.z + 5, 1);
        o.shadow.material.opacity = pose.shadowOpacity;
        setLights(o.nav, pose);
      }
      r.render(s, c);
      return true;
    },
  };
}
export function createAircraftInspector(canvas: HTMLCanvasElement) {
  let r;
  try {
    r = renderer(canvas, true);
  } catch {
    return unavailable();
  }
  let lost = false;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    lost = true;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false;
  });
  const s = new T.Scene();
  const studioCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0.2, 650);
  s.add(new T.HemisphereLight(0xe5f2ff, 0xa5b3c6, 1.45));
  const keyLight = new T.DirectionalLight(0xfff0d9, 2.4);
  keyLight.position.set(46, 63, 38);
  s.add(keyLight);
  const rimLight = new T.DirectionalLight(0xc6e3fb, 1.65);
  rimLight.position.set(-22, 34, -75);
  s.add(rimLight);
  const environment = new T.TextureLoader()
    .loadAsync('/terrain/hangar-light.webp')
    .then((env) => {
      env.mapping = T.EquirectangularReflectionMapping;
      env.colorSpace = T.SRGBColorSpace;
      s.environment = env;
      s.environmentIntensity = 0.2;
      draw();
    })
    .catch(() => {});
  const shadow = new T.Mesh(
    new T.PlaneGeometry(70, 47),
    new T.MeshBasicMaterial({
      map: softShadow(),
      transparent: true,
      depthWrite: false,
      opacity: 0.74,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(-4, 0.045, -3);
  s.add(shadow);
  let current: T.Group | null = null,
    key: string | null = null,
    theta = 0.9,
    elevation = 0.24,
    magnification = 1;
  const draw = () => {
    if (!current || lost) return false;
    const size = resize(r, canvas, 1_200_000);
    if (!size) return false;
    const aspect = size[0] / size[1];
    const b: T.Box3 = current.userData.bounds;
    const { x, y, z } = b.getSize(new T.Vector3());
    const center = b.getCenter(new T.Vector3());
    const ux = Math.cos(theta),
      uz = Math.sin(theta),
      up = Math.sin(elevation),
      level = Math.cos(elevation);
    const width = Math.abs(uz) * x + Math.abs(ux) * z;
    const height =
      (Math.abs(ux) * x + Math.abs(uz) * z) * Math.abs(up) + y * level;
    studioCamera.right =
      (Math.max(width, height * aspect) * 0.63) / magnification;
    studioCamera.left = -studioCamera.right;
    studioCamera.top = studioCamera.right / aspect;
    studioCamera.bottom = -studioCamera.top;
    studioCamera.position.set(
      center.x + ux * level * 160,
      center.y + up * 160,
      center.z + uz * level * 160,
    );
    studioCamera.lookAt(center);
    studioCamera.updateProjectionMatrix();
    shadow.scale.set((b.max.x - b.min.x) / 60, (b.max.z - b.min.z) / 38, 1);
    r.render(s, studioCamera);
    return true;
  };
  return {
    ready: true as const,
    environment,
    async show(
      p: Pick<Aircraft, 'id' | 'appearance'> &
        Partial<Pick<Aircraft, 'motion'>>,
      angle = 0.93,
    ) {
      theta = angle;
      const identity = JSON.stringify([
        p.id,
        p.appearance,
        p.motion?.perf.length,
        p.motion?.perf.wingspan,
      ]);
      if (key === identity && current) return draw();
      key = identity;
      if (current) {
        s.remove(current);
        current = null;
      }
      const template = await loadAircraft(p);
      if (!template || key !== identity) return false;
      const { mesh, bounds } = aircraftInstance(template, p.motion?.perf);
      current = mesh;
      current.userData.bounds = bounds;
      s.add(current);
      return draw();
    },
    orbit(angle: number, tilt?: number, zoom = 1) {
      magnification = zoom;
      theta = angle;
      elevation = tilt ?? elevation;
      return draw();
    },
    draw,
  };
}
