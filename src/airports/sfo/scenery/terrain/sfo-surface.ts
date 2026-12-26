import * as T from 'three';

type SurfaceKind = 'asphalt' | 'concrete' | 'runway' | 'infield';

const dimension = 256;
const surfaceStates = new WeakMap<
  T.Scene,
  { wetness: T.IUniform<number>; texture?: T.DataTexture }
>();

function getSurfaceState(scene: T.Scene) {
  let state = surfaceStates.get(scene);
  if (!state) {
    state = { wetness: { value: 0 } };
    surfaceStates.set(scene, state);
  }
  return state;
}

export function setSurfaceWetness(scene: T.Scene, wetness: number) {
  getSurfaceState(scene).wetness.value = T.MathUtils.clamp(wetness, 0, 1);
}

function hash(x: number, y: number) {
  let value = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function noise(x: number, y: number, cells: number, seed: number) {
  const tx = (x * cells) / dimension;
  const ty = (y * cells) / dimension;
  const ix = Math.floor(tx);
  const iy = Math.floor(ty);
  const fx = tx - ix;
  const fy = ty - iy;
  const h = (px: number, py: number) =>
    hash((px % cells) + seed, (py % cells) + seed);
  const smooth = (f: number) => f * f * (3 - 2 * f);
  return T.MathUtils.lerp(
    T.MathUtils.lerp(h(ix, iy), h(ix + 1, iy), smooth(fx)),
    T.MathUtils.lerp(h(ix, iy + 1), h(ix + 1, iy + 1), smooth(fx)),
    smooth(fy),
  );
}

function surfaceTexture(anisotropy: number) {
  const data = new Uint8Array(dimension * dimension * 4);
  for (let y = 0; y < dimension; y++) {
    for (let x = 0; x < dimension; x++) {
      const offset = (y * dimension + x) * 4;
      const aggregate = hash(x + 1024, y + 1024);
      data[offset] = 255 * (aggregate * 0.6 + noise(x, y, 64, 12) * 0.4);
      data[offset + 1] =
        255 * (noise(x, y, 8, 34) * 0.7 + noise(x, y, 32, 56) * 0.3);
      data[offset + 2] =
        255 * (noise(x, y, 4, 78) * 0.64 + noise(x, y, 16, 90) * 0.36);
      data[offset + 3] = 255;
    }
  }
  const texture = new T.DataTexture(data, dimension, dimension);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(4, anisotropy);
  texture.needsUpdate = true;
  return texture;
}

const fragmentHeader = /* glsl */ `
  varying vec2 sfoSurfaceMetres;
  uniform float sfoWetness;
  float joint(float coordinate, float width) {
    float span = max(fwidth(coordinate), 0.0001);
    float distance = abs(fract(coordinate + 0.5) - 0.5);
    float coverage = 1.0 - smoothstep(width, width + span, distance);
    return coverage * min(1.0, width / span) * (1.0 - smoothstep(0.28, 0.85, span));
  }
`;

const surfaceDetail: Record<SurfaceKind, string> = {
  infield: /* glsl */ `
    vec2 wind = vec2(p.x + 0.52 * p.y, p.y - 0.52 * p.x);
    float drought = texture2D(bumpMap, wind / vec2(625.0, 355.0)).b;
    float grass = smoothstep(0.30, 0.73, drought * 0.65 + grain.b * 0.35);
    vec3 soil = mix(vec3(0.135, 0.143, 0.058), vec3(0.325, 0.244, 0.119), grass);
    float dust = smoothstep(0.60, 0.79, grain.g * 0.4 + grain.b * 0.6);
    diffuseColor.rgb *= mix(soil, vec3(0.31, 0.273, 0.193), dust) * (0.82 + grain.g * 0.35);
  `,
  asphalt: /* glsl */ `
    vec2 strips = vec2(0.884 * p.x + 0.468 * p.y, -0.468 * p.x + 0.884 * p.y);
    float age = texture2D(bumpMap, (floor(strips / vec2(81.0, 19.0)) + 0.5) / 256.0, -8.0).r;
    float repairs = smoothstep(0.55, 0.72, grain.b) * 0.48 + 0.76 * age;
    diffuseColor.rgb *= 1.12 + 0.28 * (grain.g - 0.5) - 0.35 * repairs;
  `,
  concrete: /* glsl */ `
    vec2 slabs = vec2(dot(p, vec2(0.884, 0.468)), dot(p, vec2(-0.468, 0.884))) / vec2(6.0, 5.4);
    float slab = texture2D(bumpMap, (floor(slabs) + 0.5) / 256.0, -8.0).r - 0.5;
    float gridFade = 1.0 - smoothstep(0.20, 0.9, max(fwidth(slabs.x), fwidth(slabs.y)));
    float joints = max(joint(slabs.x, 0.019), joint(slabs.y, 0.021));
    float sealed = smoothstep(0.49, 0.64, grain.g);
    diffuseColor.rgb *= 1.0 + (slab * 0.24 - joints * 0.46) * gridFade - sealed * 0.21;
  `,
  runway: /* glsl */ `
    float crossTrack = p.y - sfoRunwaySize.y * 0.5;
    float side = abs(crossTrack);

    float landingEnd = sfoRunwaySize.x - p.x;
    float touchdown = max(
      smoothstep(115.0, 230.0, p.x) * (1.0 - smoothstep(360.0, 720.0, p.x)),
      smoothstep(275.0, 430.0, landingEnd) * (1.0 - smoothstep(570.0, 970.0, landingEnd))
    );
    float streak = texture2D(bumpMap, vec2(p.x / 178.0, p.y / 10.2)).g;
    float trackCenter = 5.3 + (grain.b - 0.5) * 3.2;
    float tire = (1.0 - smoothstep(1.1, 5.5, abs(side - trackCenter))) * (0.35 + streak * 0.95);
    float rolling = (1.0 - smoothstep(7.5, 14.0, side)) * (0.12 + 0.16 * streak);
    float rubber = clamp(touchdown * tire * 0.83 + rolling, 0.0, 0.86);

    float pavingRuns = 1.0 + 0.32 * (grain.b - 0.5) + 0.17 * (streak - 0.5);
    float repairs = joint((crossTrack + 2.1) / 7.5, 0.014) * smoothstep(0.32, 0.53, grain.b);
    diffuseColor.rgb *= pavingRuns * (1.0 - 0.76 * rubber - 0.43 * repairs);
  `,
};

export function makeSfoSurfaceMaterial(
  scene: T.Scene,
  kind: SurfaceKind,
  anisotropy: number,
  runwaySize = new T.Vector2(1, 1),
) {
  const state = getSurfaceState(scene);
  const concrete = kind === 'concrete';
  const material = new T.MeshStandardMaterial({
    color: {
      concrete: 0xa8a399,
      asphalt: 0x84807b,
      runway: 0x55575a,
      infield: 0xffffff,
    }[kind],
    roughness: concrete ? 0.93 : 0.87,
    bumpMap: (state.texture ??= surfaceTexture(anisotropy)),
    bumpScale: concrete ? 0.11 : 0.19,
    depthWrite: true,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.sfoWetness = state.wetness;
    shader.uniforms.sfoRunwaySize = { value: runwaySize };
    shader.vertexShader =
      'varying vec2 sfoSurfaceMetres; uniform vec2 sfoRunwaySize;\n' +
      shader.vertexShader.replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        sfoSurfaceMetres = uv * sfoRunwaySize;
        vBumpMapUv = sfoSurfaceMetres / 12.7;`,
      );
    shader.fragmentShader =
      fragmentHeader +
      'uniform vec2 sfoRunwaySize;\n' +
      shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        vec2 p = sfoSurfaceMetres;
        vec3 grain = texture2D(bumpMap, p / vec2(27.5, 25.1)).rgb;
        grain.b = texture2D(bumpMap, vec2(p.x + p.y * 0.37, p.y) / 144.0).b;
        diffuseColor.rgb *= 1.0 + 0.33 * (grain.r - 0.5);
        ${surfaceDetail[kind]}
        float water = sfoWetness * mix(0.46, 1.0, smoothstep(0.38, 0.64, grain.b));
        roughnessFactor = mix(roughnessFactor, ${kind === 'infield' ? '0.86' : '0.24'}, water);
        diffuseColor.rgb *= 1.0 - 0.37 * water;
`,
      );
  };
  material.customProgramCacheKey = () => `sfo-pavement-${kind}`;
  return material;
}

export function makeSfoRoofMaterial(
  scene: T.Scene,
  anisotropy: number,
  span: number,
) {
  const state = getSurfaceState(scene);
  const material = new T.MeshStandardMaterial({
    color: 0xb7b8b3,
    roughness: 0.77,
    metalness: 0.04,
    bumpMap: (state.texture ??= surfaceTexture(anisotropy)),
    bumpScale: 0.22,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.sfoRoofSpan = { value: span };
    shader.vertexShader =
      'uniform float sfoRoofSpan; varying vec2 sfoSurfaceMetres;\n' +
      shader.vertexShader.replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        sfoSurfaceMetres = uv * sfoRoofSpan;
        vBumpMapUv = sfoSurfaceMetres / 9.3;`,
      );
    shader.fragmentShader =
      fragmentHeader +
      shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        vec2 roof = sfoSurfaceMetres;
        vec2 panel = vec2(dot(roof, vec2(0.884, 0.468)), dot(roof, vec2(-0.468, 0.884))) / vec2(7.2, 1.8);
        vec3 membrane = texture2D(bumpMap, roof / 15.4).rgb;
        float flashing = joint(panel.y, 0.04);
        float laps = joint(panel.x + 0.5 * mod(floor(panel.y), 2.0), 0.018);
        #ifdef USE_MAP
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * 0.48, 0.37);
        #else
          diffuseColor.rgb *= 0.48;
        #endif
        diffuseColor.rgb *= 1.0 + 0.40 * (membrane.g - 0.5) - 0.50 * flashing - 0.27 * laps;
        roughnessFactor += (membrane.b - 0.5) * 0.22;`,
      );
  };
  material.customProgramCacheKey = () => 'sfo-roof-membrane';
  sharpenSfoOrtho(material, span, span);
  return material;
}

export function sharpenSfoOrtho(
  material: T.MeshStandardMaterial,
  width: number,
  height: number,
) {
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.sfoOrthoTexel = {
      value: new T.Vector2(1 / width, 1 / height),
    };
    shader.fragmentShader =
      'uniform vec2 sfoOrthoTexel;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        #ifdef USE_MAP
          vec2 stepUV = max(sfoOrthoTexel, 0.6 * fwidth(vMapUv));
          vec3 mean = 0.25 * (
            texture2D(map, vMapUv + vec2(stepUV.x, 0.0)).rgb +
            texture2D(map, vMapUv - vec2(stepUV.x, 0.0)).rgb +
            texture2D(map, vMapUv + vec2(0.0, stepUV.y)).rgb +
            texture2D(map, vMapUv - vec2(0.0, stepUV.y)).rgb
          );
          vec3 contrast = clamp(sampledDiffuseColor.rgb - mean, -0.07, 0.07);
          diffuseColor.rgb = max(vec3(0.0), diffuseColor.rgb + diffuse * contrast * 0.38);
        #endif`,
      );
  };
  material.customProgramCacheKey = () => `${previousKey}-sfo-ortho-sharpen`;
}

export function fadeOrthoEdges(mat: T.MeshStandardMaterial) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 worldGround;\n' +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nworldGround=(modelMatrix * vec4(transformed,1.0)).xyz;',
      );
    const fade = `
   float bd=min(min(worldGround.x+3700.,2300.-worldGround.x),min(worldGround.z+2400.,1800.-worldGround.z));
   diffuseColor.rgb=mix(vec3(.10,.184,.219),diffuseColor.rgb,smoothstep(0.,440.,bd));`;
    shader.fragmentShader =
      'varying vec3 worldGround;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        '#include <map_fragment>\n' + fade,
      );
  };
  mat.customProgramCacheKey = () => 'sfo-ortho-edge-fade';
}
