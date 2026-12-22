import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import { airport } from '../../certification/fixtures/valley.ts';
import type { Conditions } from '../../environment/conditions.ts';
import {
  createAirfieldLights,
  setAirfieldLightStands,
  setAirfieldLightTerrain,
} from '../airfield-lights.ts';

const night: Conditions = {
  sun: [1, -0.2, 0],
  daylight: 0,
  twilight: 0,
  visibility: 3200,
  cloud: 0.65,
  rain: 0.4,
  windSpeed: 8,
  windDirection: 260,
  seconds: 80000,
};

function points(scene: T.Scene, name: string) {
  const object = scene.getObjectByName(name);
  assert.ok(object instanceof T.Points);
  assert.ok(object.material instanceof T.ShaderMaterial);
  return { geometry: object.geometry, uniforms: object.material.uniforms };
}

test('displaced reciprocal thresholds and ends use the same pavement with opposing beams', () => {
  const scene = new T.Scene();
  setAirfieldLightTerrain(scene, () => 5);
  const lights = createAirfieldLights(scene, airport());
  const { geometry } = points(scene, 'Airfield runway');
  const position = geometry.getAttribute('position');
  const front = geometry.getAttribute('litFront');
  const facing = geometry.getAttribute('facing');
  const inspectRow = (x: number, axis: number, color: 'red' | 'green') => {
    let lamps = 0;
    for (let i = 0; i < position.count; i++) {
      if (position.getX(i) !== x || Math.abs(position.getZ(i)) > 21) continue;
      lamps++;
      assert.equal(facing.getX(i), axis);
      assert.equal(front.getX(i) > front.getY(i), color === 'red');
      assert.ok(Math.abs(position.getY(i) - 5.65) < 1e-6);
    }
    assert.equal(lamps, 9);
  };
  inspectRow(0, 1, 'red');
  inspectRow(170, -1, 'green');
  inspectRow(1440, 1, 'green');
  inspectRow(1550, -1, 'red');
  assert.ok(
    points(scene, 'Airfield approach').geometry.getAttribute('position').count >
      0,
  );
  assert.ok(
    points(scene, 'Airfield taxi').geometry.getAttribute('position').count > 0,
  );
  lights.dispose();
});

test('lighting responds to darkness and visibility, and restores terminal windows on disposal', () => {
  const scene = new T.Scene();
  const windows = new T.MeshStandardMaterial({ emissiveIntensity: 0.36 });
  windows.name = 'terminal-window-light';
  scene.add(new T.Mesh(new T.PlaneGeometry(), windows));
  const lights = createAirfieldLights(scene, airport());
  const group = scene.getObjectByName('Airfield lighting');
  const { uniforms } = points(scene, 'Airfield runway');
  assert.ok(group);
  lights.update({ ...night, daylight: 1 });
  assert.ok(uniforms.dusk.value > 0.4);
  assert.ok(windows.emissiveIntensity > 0.36);
  lights.update({ ...night, daylight: 1, visibility: 16000 });
  assert.ok(uniforms.dusk.value < 0.1);
  assert.equal(windows.emissiveIntensity, 0.36);
  lights.update({ ...night, daylight: 0.3 });
  assert.ok(uniforms.dusk.value > 0 && uniforms.dusk.value < 1);
  lights.update(night);
  assert.equal(group.visible, true);
  assert.equal(uniforms.dusk.value, 1);
  assert.equal(uniforms.visibility.value, 3200);
  assert.equal(uniforms.wet.value, 0.4);
  assert.ok(windows.emissiveIntensity > 1);
  lights.dispose();
  assert.equal(windows.emissiveIntensity, 0.36);
  assert.equal(group.parent, null);
});

test('registered gates get ramp pools and physical floodlights that switch off in clear daylight', () => {
  const scene = new T.Scene();
  setAirfieldLightStands(scene, [
    { center: [100, 100], heading: 0 },
    { center: [250, 100], heading: 0 },
  ]);
  const lights = createAirfieldLights(scene, airport());
  const pool = scene.getObjectByName('Airfield apron pools');
  assert.ok(pool instanceof T.Mesh);
  assert.equal(pool.geometry.getAttribute('position').count, 2 * 9 * 9);
  const floodlight = scene.getObjectByName('Apron floodlight');
  assert.ok(floodlight instanceof T.PointLight);
  lights.update(night);
  assert.equal(floodlight.visible, true);
  assert.ok(floodlight.intensity > 0);
  lights.update({ ...night, daylight: 1, visibility: 16000 });
  assert.equal(floodlight.visible, false);
  assert.equal(floodlight.intensity, 0);
  lights.dispose();
});
