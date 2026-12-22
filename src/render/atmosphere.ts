import * as T from 'three';
import type { Conditions } from '../environment/conditions.ts';

const vertexShader = /* glsl */ `
  varying vec3 skyRay;

  void main() {
    skyRay = position;
    vec4 projected = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = projected.xyww;
  }
`;

const fragmentShader = /* glsl */ `
  #include <common>
  #include <dithering_pars_fragment>
  uniform sampler2D cloudNoise;
  uniform vec3 sunDirection;
  uniform vec3 horizonColor;
  uniform vec3 zenithColor;
  uniform vec2 drift;
  uniform float daylight;
  uniform float twilight;
  uniform float cover;
  uniform float rain;
  uniform float haze;
  varying vec3 skyRay;

  void main() {
    vec3 ray = normalize(skyRay);
    float elevation = max(ray.y, 0.0);
    float alignment = max(0.0, dot(ray, sunDirection));
    float warmth = 1.0 - smoothstep(0.04, 0.42, sunDirection.y);
    float sunlight = smoothstep(-0.02, 0.03, sunDirection.y);
    float horizon = exp(-elevation * 11.0);
    float overcast = smoothstep(0.52, 0.99, cover);
    vec3 sky = mix(horizonColor, zenithColor, pow(elevation, 0.39));
    sky += vec3(0.053, 0.099, 0.146) * daylight * haze * horizon * (1.0 - overcast);

    float glow = pow(alignment, 12.0) * exp(-elevation * 4.0);
    sky += vec3(0.92, 0.29, 0.063) * glow * twilight * (1.0 - overcast * 0.95);
    sky += vec3(0.16, 0.052, 0.035) * twilight * horizon * (1.0 - overcast);

    if (ray.y > 0.0) {
      float edge = max(fwidth(alignment), 0.000001);
      float disk = smoothstep(0.999982 - edge, 0.999995 + edge, alignment);
      vec3 sunTint = mix(vec3(1.0, 0.91, 0.69), vec3(1.0, 0.44, 0.13), warmth);
      float halo = pow(alignment, 500.0) * 0.33 + pow(alignment, 30.0) * 0.16;
      sky += sunTint * (disk * 1.1 + halo) * sunlight * (1.0 - overcast);

      if (daylight < 0.14) {
        vec2 grid = vec2(atan(ray.z, ray.x) * (704.0 / (2.0 * PI)), elevation * 245.0);
        vec2 cell = floor(grid);
        vec2 id = vec2(mod(cell.x, 704.0), cell.y);
        float brightness = rand(id + 17.0);
        vec2 center = vec2(rand(id + 43.0), rand(id + 67.0)) * 0.66 + 0.17;
        float spark = 1.0 - smoothstep(0.025, 0.20, length(fract(grid) - center));
        float night = (1.0 - smoothstep(0.0, 0.14, daylight)) * smoothstep(0.055, 0.22, elevation);
        sky += vec3(0.30, 0.36, 0.43) * spark * smoothstep(0.964, 1.0, brightness) * night;
      }

      // The denominator approximates the longer sightline to cloud bases near the horizon.
      vec2 high = ray.xz / (elevation + 0.10) * vec2(0.20, 0.34) - drift * 0.28;
      float ice = texture2D(cloudNoise, high + vec2(0.35, 0.58)).g;
      float veil = smoothstep(0.54, 0.74, ice) * smoothstep(0.004, 0.15, elevation);
      vec3 cirrus = mix(vec3(0.034, 0.047, 0.080), vec3(0.67, 0.73, 0.78), daylight);
      cirrus += vec3(0.32, 0.094, 0.043) * twilight * pow(alignment, 4.0);
      sky = mix(sky, cirrus, veil * (0.16 + cover * 0.20));

      vec2 low = ray.xz / (elevation + 0.044) * 0.17 - drift;
      vec2 lightShift = sunDirection.xz * 0.011;
      float mass = texture2D(cloudNoise, low).r;
      float facing = texture2D(cloudNoise, low + lightShift).r;
      float threshold = 0.66 - cover * 0.40;
      float cloud = smoothstep(threshold, threshold + 0.105, mass);
      float shade = clamp(0.69 + (mass - facing) * 5.3 - cloud * 0.24, 0.05, 1.0);
      vec3 underside = mix(vec3(0.022, 0.030, 0.047), vec3(0.30, 0.37, 0.42), daylight);
      vec3 highlights = mix(vec3(0.058, 0.070, 0.102), vec3(0.84, 0.88, 0.92), daylight);
      highlights += vec3(0.38, 0.075, 0.009) * twilight * (0.34 + pow(alignment, 4.0));
      vec3 cloudColor = mix(underside, highlights, shade * (1.0 - overcast * 0.39 - rain * 0.28));
      cloudColor = mix(cloudColor, horizonColor, horizon * 0.88);
      sky = mix(sky, cloudColor, cloud * smoothstep(0.001, 0.045, elevation));
    }

    // Match completely obscured scenery and the sky beneath the horizon.
    sky = mix(horizonColor, sky, smoothstep(-0.016, 0.031, ray.y));
    gl_FragColor = vec4(sky, 1.0);
    #include <colorspace_fragment>
    #include <dithering_fragment>
  }
`;

function lattice(x: number, y: number, salt: number) {
  const hash = Math.imul(x + 13, 0x1f123bb5) ^ Math.imul(y + salt, 0x05491333);
  return (Math.imul(hash ^ (hash >>> 13), 0x5bd1e995) >>> 0) / 0x100000000;
}

function noiseAt(x: number, y: number, period: number, salt: number) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const ni = (i + 1) % period;
  const nj = (j + 1) % period;
  return T.MathUtils.lerp(
    T.MathUtils.lerp(lattice(i, j, salt), lattice(ni, j, salt), u),
    T.MathUtils.lerp(lattice(i, nj, salt), lattice(ni, nj, salt), u),
    v,
  );
}

function makeCloudNoise() {
  const size = 256;
  const data = new Uint8Array(size * size * 2);
  const octaves = [
    [4, 0.49],
    [8, 0.23],
    [16, 0.13],
    [32, 0.08],
    [64, 0.05],
    [128, 0.02],
  ] as const;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let cumulus = 0;
      let cirrus = 0;
      for (const [period, amplitude] of octaves) {
        const scale = period / size;
        cumulus += noiseAt(x * scale, y * scale, period, 89) * amplitude;
        cirrus += noiseAt(x * scale, y * scale, period, 127) * amplitude;
      }
      const offset = (y * size + x) * 2;
      data[offset] = Math.round(cumulus * 255);
      data[offset + 1] = Math.round(cirrus * 255);
    }
  }
  // Baking the fractal fields keeps far-horizon sampling stable at every zoom.
  const texture = new T.DataTexture(data, size, size, T.RGFormat);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createAtmosphere(scene: T.Scene) {
  const mix = T.MathUtils.lerp;
  const smoothstep = T.MathUtils.smoothstep;
  const cloudNoise = makeCloudNoise();
  const sun = new T.DirectionalLight(0xffead3, 2.3);
  const ambient = new T.HemisphereLight(0xbddcfa, 0x716b65, 1.52);
  const fog = new T.FogExp2(0xb5c7d1, 0.00009);
  scene.fog = fog;
  const horizonNight = new T.Color(0x2c394d);
  const horizonDay = new T.Color(0xb5c7d1);
  const horizonRain = new T.Color(0xa7afb5);
  const zenithNight = new T.Color(0x101a31);
  const zenithDusk = new T.Color(0x45628a);
  const zenithDay = new T.Color(0x3682c1);
  const zenithRain = new T.Color(0x75808b);
  const sunDay = new T.Color(0xfff4e5);
  const sunDusk = new T.Color(0xffb35f);
  const ambientDay = new T.Color(0xbddcfa);
  const ambientNight = new T.Color(0x91a8dc);
  const ambientRain = new T.Color(0xd6dfed);
  const uniforms = {
    cloudNoise: { value: cloudNoise },
    sunDirection: { value: new T.Vector3(-0.4, 0.25, -0.88).normalize() },
    horizonColor: { value: fog.color },
    zenithColor: { value: zenithDay.clone() },
    drift: { value: new T.Vector2(0.12, 0.38) },
    daylight: { value: 1 },
    twilight: { value: 0 },
    cover: { value: 0.28 },
    rain: { value: 0 },
    haze: { value: 0.1 },
  };
  const dome = new T.Mesh(
    new T.SphereGeometry(1, 24, 12),
    new T.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms,
      fog: false,
      depthWrite: false,
      side: T.BackSide,
      toneMapped: false,
      dithering: true,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = Number.MAX_SAFE_INTEGER;
  scene.add(dome, ambient, sun);
  let lastSeconds: number | undefined;

  return {
    update(conditions: Conditions) {
      const {
        daylight,
        twilight,
        visibility,
        cloud,
        rain,
        windSpeed,
        windDirection,
        seconds,
      } = conditions;
      const direction = uniforms.sunDirection.value.set(...conditions.sun);
      const overcast = smoothstep(cloud, 0.55, 1);
      const horizonTint = Math.max(overcast * 0.45, rain);
      fog.color
        .copy(horizonNight)
        .lerp(horizonDay, daylight)
        .lerp(horizonRain, horizonTint * daylight);
      fog.density = T.MathUtils.clamp(1.65 / visibility, 0.000108, 0.006);
      uniforms.zenithColor.value
        .copy(zenithNight)
        .lerp(zenithDay, daylight)
        .lerp(zenithDusk, twilight * 0.72)
        .lerp(zenithRain, Math.max(overcast, rain) * daylight);
      uniforms.daylight.value = daylight;
      uniforms.twilight.value = twilight;
      uniforms.cover.value = cloud;
      uniforms.rain.value = rain;
      uniforms.haze.value = 1 - smoothstep(visibility, 1600, 16000);
      const heading = T.MathUtils.degToRad(windDirection);
      const elapsed = Math.max(0, seconds - (lastSeconds ?? seconds));
      const distance = (windSpeed * 0.514444 * elapsed) / 10500;
      uniforms.drift.value.x -= Math.sin(heading) * distance;
      uniforms.drift.value.y += Math.cos(heading) * distance;
      lastSeconds = seconds;
      sun.position.copy(direction).multiplyScalar(1000);
      sun.color.copy(sunDusk).lerp(sunDay, smoothstep(direction.y, 0, 0.46));
      sun.intensity =
        mix(1.45, 2.45, smoothstep(direction.y, 0.0, 0.48)) *
        smoothstep(direction.y, -0.018, 0.095) *
        (1 - overcast * 0.85) *
        (1 - rain * 0.38);
      ambient.color
        .copy(ambientNight)
        .lerp(ambientDay, daylight)
        .lerp(ambientRain, overcast * daylight);
      ambient.intensity =
        mix(0.47, 1.62, daylight) + 0.15 * overcast * daylight;
    },
    dispose() {
      scene.remove(dome, ambient, sun);
      if (scene.fog === fog) scene.fog = null;
      dome.geometry.dispose();
      dome.material.dispose();
      cloudNoise.dispose();
    },
  };
}
