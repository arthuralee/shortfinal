import type { Point } from '../game/types.ts';
import type { SFO_RUNWAYS } from '../game/sfo.ts';
import * as T from 'three';
import { makeSfoSurfaceMaps } from './terrain/sfo-surface.ts';
import { SFO_TERMINALS } from './terrain/sfo-terminals.ts';
import { SFO_FAA_TERMINALS } from './terrain/sfo-faa-footprints.ts';
export const renderTerminals = [
  ...SFO_FAA_TERMINALS,
  ...SFO_TERMINALS.filter((b) => b.name.includes('parking')),
];
import { SFO_DETAIL } from './terrain/sfo-detail.ts';
import { SFO_ORTHO, elevationAt } from './terrain/sfo-terrain.ts';
const random = (i) => {
  const p = Math.sin(i * 89.273 + 14.17) * 23861.71;
  return p - Math.floor(p);
};
const flat = (w, h, y, mat, x, z) => {
  const o = new T.Mesh(new T.PlaneGeometry(w, h), mat);
  o.rotation.x = -Math.PI / 2;
  o.position.set(x, y, z);
  return o;
};
const canvasTexture = (w, h, draw) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
};
const lineData = (start: Point, end: Point) => {
  const dx = end[0] - start[0],
    dz = end[1] - start[1],
    length = Math.hypot(dx, dz),
    ux = dx / length,
    uz = dz / length;
  return {
    length,
    angle: Math.atan2(dz, dx),
    point: (d: number, side = 0): Point => [
      start[0] + ux * d - uz * side,
      start[1] + uz * d + ux * side,
    ],
  };
};
function sky(scene) {
  const sun = new T.Vector3(-0.4, 0.23, -0.88).normalize();
  const mist = new T.Color(0xa4becb);
  scene.fog = new T.FogExp2(mist, 0.000093);
  const sky = new T.Mesh(
    new T.SphereGeometry(35000, 32, 16),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: { sun: { value: sun } },
      vertexShader: `varying vec3 world; void main(){world=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `uniform vec3 sun; varying vec3 world;
  float h(vec2 a){return fract(sin(dot(a,vec2(12.9898,78.233)))*43758.5453);}
  float n(vec2 a){vec2 i=floor(a),f=fract(a);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
  void main(){
   vec3 d=normalize(world);float y=max(0.,d.y),v=max(0.,dot(d,sun));
   vec3 haze=vec3(.62,.69,.75),zen=vec3(.15,.30,.52);
   vec3 col=mix(haze,zen,pow(clamp(y*1.65,0.,1.),.46));
   col=mix(col,vec3(1.00,.66,.39),pow(v,10.)*.42*(1.-y*.7));
   float disk=smoothstep(.9997,.99991,v);
   col+=vec3(1.,.61,.28)*(pow(v,72.)*.23+disk*.8);
   vec2 uv=d.xz/(max(d.y,0.)+.14);uv=uv*vec2(3.,6.8);
   float c=.57*n(uv)+.23*n(uv*2.2)+.13*n(uv*4.3)+.07*n(uv*10.1);
   float cloud=smoothstep(.58,.81,c)*smoothstep(.02,.10,y)*(1.-smoothstep(.35,.72,y));
   col=mix(col,mix(vec3(.42,.49,.58),vec3(.94,.87,.80),smoothstep(.5,.8,c)),cloud*.49);
   gl_FragColor=vec4(col,1.);
  }`,
    }),
  );
  sky.frustumCulled = false;
  scene.add(sky);
  new T.TextureLoader().load(
    './terrain/qwantani-dusk.webp',
    (texture) => {
      texture.mapping = T.EquirectangularReflectionMapping;
      texture.colorSpace = T.SRGBColorSpace;
      scene.background = texture;
      scene.backgroundRotation.y = 1.1;
      scene.backgroundIntensity = 1.18;

      scene.remove(sky);
      sky.material.dispose();
      sky.geometry.dispose();
    },
    undefined,
    () => {},
  );
}
// Close paving detail is procedural and world-aligned so it stays sharp as the
// player zooms. Retain the ortho's stains/paint and let saturated markings and
// grass opt out. Keep the pattern out of the distance to avoid moiré.
const pavingDetail = `
 vec2 pp=worldGround.xz;
 float apron=smoothstep(-1570.,-1430.,pp.x)*(1.-smoothstep(-480.,-360.,pp.x))
             *smoothstep(-350.,-240.,pp.y)*(1.-smoothstep(790.,925.,pp.y));
 vec3 base=diffuseColor.rgb;
 float chroma=max(max(base.r,base.g),base.b)-min(min(base.r,base.g),base.b);
 vec2 panel=vec2(pp.x*.866+pp.y*.5,-pp.x*.5+pp.y*.866);
 vec2 cell=floor(panel/7.3),f=abs(fract(panel/7.3+.5)-.5)*7.3;
 float w=max(0.07,max(fwidth(panel.x),fwidth(panel.y)));
 float seams=(1.-smoothstep(.045,.045+w,min(f.x,f.y)))* (1.-smoothstep(.2,1.3,w));
 float tone=fract(sin(dot(cell,vec2(17.31,63.17)))*2346.81)-.5;
 float gain=1.+apron*(1.-smoothstep(.025,.095,chroma))*(tone*.10-seams*.14);
 diffuseColor.rgb*=gain;
`;
function orthoDetails(mat, outside = false) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 worldGround;\n' +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nworldGround=(modelMatrix * vec4(transformed,1.0)).xyz;',
      );
    const fade = outside
      ? `
   float bd=min(min(worldGround.x+3700.,2300.-worldGround.x),min(worldGround.z+2400.,1800.-worldGround.z));
   diffuseColor.rgb=mix(vec3(.10,.184,.219),diffuseColor.rgb,smoothstep(0.,440.,bd));`
      : '';
    shader.fragmentShader =
      'varying vec3 worldGround;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        '#include <map_fragment>\n' + pavingDetail + fade,
      );
  };
  mat.customProgramCacheKey = () =>
    outside ? 'sfo-ortho-paving-fade' : 'sfo-ortho-paving-detail';
}
function ground(scene, renderer) {
  const floorMat = new T.MeshStandardMaterial({
    color: 0x557781,
    roughness: 0.82,
    metalness: 0.01,
  });
  scene.add(flat(34000, 34000, -1.7, floorMat, 0, 0));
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
    orthoDetails(mat, true);
    const patch = new T.Mesh(geo, mat);
    patch.rotation.x = -Math.PI / 2;
    patch.position.set(x, -0.35, z);
    scene.add(patch);
    loading.push(
      tiles
        .loadAsync(t.url)
        .then((map) => {
          map.colorSpace = T.SRGBColorSpace;
          map.anisotropy = renderer.capabilities.getMaxAnisotropy();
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
  for (const t of SFO_DETAIL) {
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
        map.anisotropy = renderer.capabilities.getMaxAnisotropy();
        const mat = new T.MeshStandardMaterial({
          map,
          color: 0xc4c5bd,
          roughness: 0.96,
          metalness: 0,
          transparent: true,
          depthWrite: false,
        });
        orthoDetails(mat);
        const detail = new T.Mesh(geo, mat);
        detail.rotation.x = -Math.PI / 2;
        detail.position.set(x, -0.315, z);
        detail.renderOrder = -2;
        scene.add(detail);
      })
      .catch(() => geo.dispose());
  }
  // Feather the modeled distant skyline into the bay haze instead of drawing
  // a fully opaque segmented polygon in front of the sky.
  const geometry = new T.BufferGeometry(),
    far = [],
    opacity = [];
  const farRadius = 15700,
    segments = 480;
  for (let k = 0; k < segments; k++) {
    const a = (k / segments) * 2 * Math.PI,
      b = ((k + 1) / segments) * 2 * Math.PI;
    const h = (u) =>
      100 +
      Math.pow(Math.max(0, Math.sin(u * 4.3) + 0.45 * Math.sin(u * 14)), 2) *
        120 +
      Math.max(0, Math.cos(u + 2.7)) * 380;
    const point = (u, y) => [
      Math.cos(u) * farRadius,
      y,
      Math.sin(u) * farRadius,
    ];
    for (const [lo, hi, fa, fb] of [
      [-18, 0.65, 0.38, 0.36],
      [0.65, 1, 0.36, 0.17],
      [1, 1.16, 0.17, 0],
    ]) {
      const y = (u, f) => (f < 0 ? f : h(u) * f);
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
  scene.add(
    new T.Mesh(
      geometry,
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        vertexShader:
          'attribute float mistAlpha; varying float haze; void main(){haze=mistAlpha;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
        fragmentShader:
          'varying float haze; void main(){gl_FragColor=vec4(.43,.53,.59,haze);}',
      }),
    ),
  );
  return Promise.all(loading).then((p) => p.every((x) => x !== false));
}
function runwayDetail(
  scene: T.Scene,
  renderer: T.WebGLRenderer,
  runways: typeof SFO_RUNWAYS,
  paths: Point[][],
) {
  const surface = makeSfoSurfaceMaps(T);
  const mark = new T.MeshBasicMaterial({
    color: 0xe5e1d3,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const blue: number[] = [],
    whites: number[] = [],
    approach: number[] = [],
    yellow: number[] = [];
  const paint = new T.InstancedMesh(
    new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new T.MeshStandardMaterial({
      color: 0xdbd8c9,
      roughness: 0.98,
      transparent: true,
      opacity: 0.64,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
    600,
  );
  paint.count = 0;
  const pose = new T.Object3D();
  const stripe = (d, along, side, len, width) => {
    const [x, z] = d.point(along, side);
    pose.position.set(x, 0.21, z);
    pose.rotation.y = -d.angle;
    pose.scale.set(len, 1, width);
    pose.updateMatrix();
    paint.setMatrixAt(paint.count++, pose.matrix);
  };

  const append = (parent, list, material) => {
    const shape = new T.BufferGeometry();
    shape.setAttribute('position', new T.Float32BufferAttribute(list, 3));
    parent.add(new T.Points(shape, material));
  };
  for (const [label, { start, end }] of Object.entries(runways)) {
    const d = lineData(start, end);
    // The orthophoto supplies the actual markings. This shallow detail layer
    // adds runway aggregate and rubber, preserving the real painted geometry.
    const asphaltMat = new T.MeshStandardMaterial({
      color: 0x919598,
      map: surface.map.clone(),
      normalMap: surface.normalMap.clone(),
      opacity: 0.25,
      transparent: true,
      depthWrite: false,
      roughness: surface.roughness,
    });
    for (const m of [asphaltMat.map, asphaltMat.normalMap]) {
      m.repeat.set(d.length / 23, 3);
      m.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    }
    const [cx, cz] = d.point(d.length / 2);
    const road = flat(d.length, 60, 0.035, asphaltMat, cx, cz);
    road.rotation.set(-Math.PI / 2, 0, -d.angle);
    scene.add(road);
    const stain = new T.MeshBasicMaterial({
      color: 0x111413,
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
    });
    for (const k of [100, d.length - 400])
      for (const side of [-5, 5]) {
        const [x, z] = d.point(k + 120, side),
          tire = flat(205, 1.4, 0.132, stain, x, z);
        tire.rotation.set(-Math.PI / 2, 0, -d.angle);
        scene.add(tire);
      }
    for (let q = 40; q < d.length - 20; q += 57)
      for (const side of [-31.1, 31.1]) {
        const [x, z] = d.point(q, side);
        whites.push(x, 0.28, z);
      }
    for (let q = 80; q < 440; q += 42) {
      const [x, z] = d.point(d.length + q);
      approach.push(x, 0.46, z);
      if (q === 206 || q === 332)
        for (const k of [-17, -9, 9, 17]) {
          const [a, b] = d.point(d.length + q, k);
          approach.push(a, 0.49, b);
        }
    }
    // Crisp simulated paint sits above the aerial photo. As with the airport
    // geometry, these are visual cues rather than a survey of every marking.
    for (let q = 122; q < d.length - 165; q += 62) stripe(d, q, 0, 36, 0.88);
    for (const side of [-28.5, 28.5])
      stripe(d, d.length / 2, side, d.length - 145, 0.8);
    if (label.startsWith('28')) {
      const threshold = d.length - 340;
      for (const side of [-19, -15, -11, -7, 7, 11, 15, 19])
        stripe(d, threshold - 23, side, 27, 1.65);
      for (const side of [-12, 12]) stripe(d, threshold - 322, side, 40, 4.0);
    }
    // Sparse runway cards on the painted asphalt stay readable from a close tower zoom.
    const stamp = canvasTexture(256, 96, (g, w, h) => {
      g.font = 'bold 62px Arial';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#f6f1df';
      g.fillText(label.replace(/^0/, ''), w / 2, h / 2);
    });
    const signMat = mark.clone();
    signMat.map = stamp;
    signMat.opacity = 0.55;
    const [nr, nz] = d.point(d.length - 124);
    const symbol = flat(16, 18, 0.15, signMat, nr, nz);
    symbol.rotation.set(-Math.PI / 2, 0, -d.angle - Math.PI / 2);
    scene.add(symbol);
  }
  for (const seg of paths) {
    for (let j = 1; j < seg.length; j++) {
      const d = lineData(seg[j - 1], seg[j]);
      if (d.length < 2) continue;
      for (let q = 8; q < d.length - 6; q += 24) {
        for (const side of [-12, 12]) {
          const [x, z] = d.point(q, side);
          blue.push(x, 0.2, z);
        }
        const [x, z] = d.point(q);
        yellow.push(x, 0.21, z);
      }
      const [x, z] = d.point(d.length / 2);
      const pavement = new T.MeshStandardMaterial({
        color: 0x565b5b,
        transparent: true,
        opacity: 0.42,
        roughness: 0.96,
        depthWrite: false,
      });
      const taxi = flat(d.length + 2, 24, 0.095, pavement, x, z);
      taxi.rotation.set(-Math.PI / 2, 0, -d.angle);
      scene.add(taxi);
    }
  }
  paint.computeBoundingSphere();
  paint.renderOrder = 3;
  scene.add(paint);
  const glow = canvasTexture(64, 64, (g, w, h) => {
    const k = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    k.addColorStop(0, '#ffffffff');
    k.addColorStop(0.25, '#ffffffca');
    k.addColorStop(0.6, '#ffffff27');
    k.addColorStop(1, '#ffffff00');
    g.fillStyle = k;
    g.fillRect(0, 0, w, h);
  });
  for (const [list, color, size, opacity] of [
    [whites, 0xffeaca, 6, 0.88],
    [approach, 0xffe7b8, 7, 0.8],
    [blue, 0x7aa8ff, 5, 0.9],
    [yellow, 0xa8e488, 3, 0.62],
  ] as const) {
    append(
      scene,
      list,
      new T.PointsMaterial({
        map: glow,
        color,
        size,
        transparent: true,
        opacity,
        depthWrite: false,
        blending: T.AdditiveBlending,
        sizeAttenuation: true,
      }),
    );
  }
}
export const SFO_ROOF = {
  url: '/terrain/sfo-terminal-roofs.webp',
  xMin: -1940,
  xMax: -660,
  zMin: -350,
  zMax: 930,
};
export function roofUv(x: number, z: number): Point {
  const { xMin, xMax, zMin, zMax } = SFO_ROOF;
  return [(x - xMin) / (xMax - xMin), (zMax - z) / (zMax - zMin)];
}
function buildings(scene, renderer) {
  const roofPattern = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#828585';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 7100; i++) {
      const x = (i * 59) % 128,
        y = ~~(random(i * 57) * 128);
      g.fillStyle = random(i * 11) > 0.5 ? '#ededee18' : '#42474622';
      g.fillRect(x, y, 1 + random(i) * 2, 1);
    }
    for (let i = 0; i < 128; i += 21) {
      g.fillStyle = '#505c6144';
      g.fillRect(i, 0, 1, h);
      g.fillRect(0, i, w, 1);
    }
  });
  roofPattern.wrapS = roofPattern.wrapT = T.RepeatWrapping;
  roofPattern.repeat.set(0.11, 0.11);
  const roof = new T.MeshStandardMaterial({
    color: 0xd0d3d2,
    map: roofPattern,
    roughness: 0.74,
    metalness: 0.04,
    side: T.DoubleSide,
  });
  const texturedRoof = new T.MeshStandardMaterial({
    color: 0xd1cfcb,
    roughness: 0.82,
    metalness: 0.04,
  });
  const fascia = new T.MeshStandardMaterial({
    color: 0x9f9f98,
    roughness: 0.76,
  });
  const roofMeshes = [];
  new T.TextureLoader().load(
    SFO_ROOF.url,
    (map) => {
      map.colorSpace = T.SRGBColorSpace;
      map.anisotropy = renderer.capabilities.getMaxAnisotropy();
      texturedRoof.map = map;
      texturedRoof.needsUpdate = true;
      for (const mesh of roofMeshes) mesh.material[0] = texturedRoof;
    },
    undefined,
    () => {},
  );
  const facade = new T.MeshStandardMaterial({
    color: 0x85888c,
    metalness: 0.09,
    roughness: 0.76,
  });
  const glass = new T.MeshStandardMaterial({
    color: 0x344b5c,
    metalness: 0.35,
    roughness: 0.25,
    emissive: 0x536269,
    emissiveIntensity: 0.24,
    side: T.DoubleSide,
  });
  const windowMat = new T.MeshStandardMaterial({
    color: 0xffdfbb,
    emissive: 0xf5bb7f,
    emissiveIntensity: 0.36,
    roughness: 0.58,
    side: T.DoubleSide,
  });
  const vents = new T.MeshStandardMaterial({
    color: 0x62686a,
    roughness: 0.89,
  });
  const equipment = new T.MeshStandardMaterial({
    color: 0xb8b8ae,
    roughness: 0.71,
  });
  const skylight = new T.MeshStandardMaterial({
    color: 0x627b85,
    metalness: 0.32,
    roughness: 0.38,
  });
  const bridge = new T.MeshStandardMaterial({
    color: 0xa3acaf,
    roughness: 0.76,
  });
  const rubber = new T.MeshStandardMaterial({
    color: 0x282d32,
    roughness: 0.92,
  });
  const amber = new T.MeshStandardMaterial({ color: 0xbba13d, roughness: 0.7 });
  const gearGlass = new T.MeshStandardMaterial({
    color: 0x4d6976,
    metalness: 0.2,
    roughness: 0.35,
  });
  const roofFrame = new T.MeshStandardMaterial({
    color: 0x666f74,
    roughness: 0.67,
  });
  const glassGeom = new T.PlaneGeometry(1, 1);
  const round = new T.CylinderGeometry(0.5, 0.5, 1, 10).rotateX(Math.PI / 2);
  const shadeMap = canvasTexture(64, 64, (g, w) => {
    const ink = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    ink.addColorStop(0, '#161723b3');
    ink.addColorStop(0.45, '#1617236a');
    ink.addColorStop(1, '#16172300');
    g.fillStyle = ink;
    g.fillRect(0, 0, w, w);
  });
  const shade = new T.MeshBasicMaterial({
    map: shadeMap,
    transparent: true,
    depthWrite: false,
    opacity: 0.48,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const shadePlane = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const cube = new T.BoxGeometry(1, 1, 1),
    batches = new Map(),
    temp = new T.Object3D();
  const batch = (g, m, x, y, z, len, hei, wide, angle) => {
    const key = g.uuid + '|' + m.uuid;
    if (!batches.has(key)) batches.set(key, { g, m, transforms: [] });
    temp.position.set(x, y, z);
    temp.scale.set(len, hei, wide);
    temp.rotation.y = -angle;
    temp.updateMatrix();
    batches.get(key).transforms.push(temp.matrix.clone());
  };
  const place = (mat, x, y, z, len, hei, wide, angle) => {
    batch(cube, mat, x, y, z, len, hei, wide, angle);
  };
  for (const [idx, b] of renderTerminals.entries()) {
    const outline = b.footprint,
      ring = outline.map(([x, z]) => new T.Vector2(x, -z)),
      shape = new T.Shape(ring);
    for (const ring of b.holes ?? [])
      shape.holes.push(new T.Path(ring.map(([x, z]) => new T.Vector2(x, -z))));
    const geo = new T.ExtrudeGeometry(shape, {
      depth: b.height,
      bevelEnabled: false,
    });
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position,
      uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++)
      uv.setXY(i, ...roofUv(pos.getX(i), pos.getZ(i)));
    const shell = new T.Mesh(geo, [roof, facade]);
    roofMeshes.push(shell);
    scene.add(shell);
    // Keep every corner of an equipment bank inside the traced silhouette.
    const contains = (x, z) =>
      outline.reduce((hit, [ax, az], j) => {
        const [bx, bz] = outline[(j + 1) % outline.length];
        return az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax
          ? !hit
          : hit;
      }, false);
    if (!b.name.includes('parking')) {
      let bank = 0;
      for (
        let x = Math.floor(Math.min(...outline.map((v) => v[0])) / 34) * 34;
        x < Math.max(...outline.map((v) => v[0]));
        x += 34
      ) {
        for (
          let z = Math.floor(Math.min(...outline.map((v) => v[1])) / 29) * 29;
          z < Math.max(...outline.map((v) => v[1]));
          z += 29
        ) {
          const seed = idx * 131 + bank++ * 19;
          if (random(seed) < 0.7) continue;
          if (
            ![
              [-9, -6],
              [9, -6],
              [-9, 6],
              [9, 6],
              [0, 0],
            ].every(([a, k]) => contains(x + a, z + k))
          )
            continue;
          if (random(seed + 1) < 0.44) {
            place(vents, x, b.height + 0.3, z, 15, 0.62, 6, 0);
            place(skylight, x, b.height + 0.73, z, 13, 0.45, 4.5, 0);
          } else {
            place(vents, x, b.height + 0.2, z, 11.8, 0.4, 5, 0);
            for (const dx of [-3.6, 0, 3.6]) {
              place(equipment, x + dx, b.height + 1.03, z, 2.9, 1.28, 3.8, 0);
              place(vents, x + dx, b.height + 1.73, z, 2.12, 0.1, 2.83, 0);
            }
          }
        }
      }
    }
    for (let j = 0; j < outline.length; j++) {
      const a = outline[j],
        q = outline[(j + 1) % outline.length],
        d = lineData(a, q);
      if (d.length < 0.6) continue;
      const [lipX, lipZ] = d.point(d.length * 0.5);
      place(
        fascia,
        lipX,
        b.height - 0.06,
        lipZ,
        d.length + 0.12,
        0.48,
        0.36,
        d.angle,
      );
      if (d.length < 11) continue;
      const side = contains(...d.point(d.length * 0.5, 0.8)) ? -1 : 1;
      for (let k = 5; k < d.length - 4; k += 5.5) {
        const [x, z] = d.point(k, 0.16 * side);
        for (const y of [b.height * 0.43, b.height * 0.65]) {
          batch(
            glassGeom,
            random(idx * 876 + j * 51 + k * y) > 0.84 ? windowMat : glass,
            x,
            y,
            z,
            4.85,
            2.65,
            1,
            d.angle,
          );
        }
      }
      const [x, z] = d.point(d.length * 0.31, -8 * side);
      if (j % 3 === 0)
        place(vents, x, b.height + 1.3, z, 7.8, 2.6, 4.5, d.angle);
      if (b.boarding && d.length > 42 && random(idx * 54 + j) > 0.18)
        for (let k = 19; k < d.length - 12; k += 36) {
          if (
            [6, 14, 22].some((offset) => contains(...d.point(k, offset * side)))
          )
            continue;
          const out = d.angle + (side * Math.PI) / 2;
          const draw = (mat, along, offset, y, l, h, w, axis = out) => {
            const [x, z] = d.point(k + along, offset * side);
            place(mat, x, y, z, l, h, w, axis);
          };
          // Terminal rotunda, two telescoping tunnels, articulated wheel bogie,
          // glazing and dark accordion bumper at the parked aircraft end.
          draw(bridge, 0, 2.3, 5.55, 6.2, 3.85, 5.1);
          draw(bridge, 0, 9.2, 5.4, 11.6, 3.35, 3.4);
          draw(fascia, 0, 16.0, 5.24, 8.2, 2.97, 2.9);
          draw(roofFrame, 0, 11.65, 3.73, 15.5, 0.4, 3.08);
          draw(roofFrame, 0, 15.5, 2.2, 1.1, 4.4, 1.5);
          draw(bridge, 0, 15.5, 0.68, 1.95, 0.56, 3.2);
          for (const along of [-1.35, 1.35]) {
            const [tx, tz] = d.point(k + along, 15.5 * side);
            batch(round, rubber, tx, 0.54, tz, 1.05, 1.05, 0.45, out);
          }
          for (const along of [-1.73, 1.73]) {
            for (let offset = 5.2; offset < 14; offset += 1.85)
              draw(gearGlass, along, offset, 5.77, 1.5, 1.04, 0.08);
          }
          draw(bridge, 1.5, 21.32, 5.28, 4.1, 3.44, 4.55, d.angle);
          draw(rubber, 3.86, 21.32, 5.25, 0.67, 3.05, 3.46, d.angle);
          draw(gearGlass, 1.19, 23.4, 5.72, 2.52, 1.45, 0.11, d.angle);
          const [sx, sz] = d.point(k + 2, 12 * side);
          batch(
            shadePlane,
            shade,
            sx,
            elevationAt(sx, sz) + 0.045,
            sz,
            34,
            1,
            13,
            out,
          );
          // Park ground equipment near the building, never on the active taxi route.
          if (random(idx * 82 + j * 59 + k) < 0.62) {
            const y = 0.06;
            draw(equipment, 10, 5, y + 0.69, 3.6, 1.04, 1.87, d.angle);
            draw(amber, 11.26, 5, y + 1.34, 1.08, 0.47, 1.58, d.angle);
            draw(gearGlass, 11.48, 5, y + 1.1, 0.8, 0.38, 1.6, d.angle);
            for (const along of [8.8, 11.3])
              for (const offset of [4.15, 5.85])
                draw(
                  rubber,
                  along,
                  offset,
                  y + 0.38,
                  0.69,
                  0.69,
                  0.43,
                  d.angle,
                );
            for (let cart = 0; cart < 3; cart++) {
              const along = 6.7 - cart * 2.23;
              draw(bridge, along, 6.9, y + 0.44, 1.9, 0.44, 1.36, d.angle);
              draw(roofFrame, along, 6.9, y + 0.95, 1.77, 0.63, 1.14, d.angle);
              for (const offset of [6.35, 7.45])
                draw(rubber, along, offset, y + 0.26, 0.46, 0.46, 0.2, d.angle);
            }
          }
        }
    }
  }
  for (const { g, m, transforms } of batches.values()) {
    const list = new T.InstancedMesh(g, m, transforms.length);
    transforms.forEach((pose, i) => list.setMatrixAt(i, pose));
    scene.add(list);
  }
}
export function buildSfoWorld(
  scene: T.Scene,
  renderer: T.WebGLRenderer,
  { runways, paths }: { runways: typeof SFO_RUNWAYS; paths: Point[][] },
) {
  sky(scene);
  const ready = ground(scene, renderer);
  runwayDetail(scene, renderer, runways, paths);
  buildings(scene, renderer);
  return ready;
}
