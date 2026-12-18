import { liveries, resolveAppearance } from '../game/fleet.ts';
import type { WorldPoint } from './types.ts';
// Original facet meshes in aircraft-local coordinates: forward, starboard, up.
// Carrier markings are painted onto mesh geometry rather than screen sprites.
const palette = {
  UNITED: {
    word: 'UNITED',
    body: '#f1f2f4',
    belly: '#c1c7ce',
    fin: '#1049a1',
    ink: '#123878',
    engine: '#154ba0',
    motif: 'globe',
  },
  JETBLUE: {
    word: 'jetBlue',
    body: '#f1f4f5',
    belly: '#172f56',
    fin: '#153a69',
    ink: '#174783',
    engine: '#17386a',
    motif: 'tiles',
  },
  DELTA: {
    word: 'DELTA',
    body: '#f3f2f2',
    belly: '#243753',
    fin: '#172b54',
    ink: '#1d355a',
    engine: '#283c5c',
    motif: 'delta',
  },
  AMERICAN: {
    word: 'American',
    body: '#dae0e5',
    belly: '#adb9c6',
    fin: '#dde5e8',
    ink: '#233b57',
    engine: '#b1bcc8',
    motif: 'flag',
  },
  ALASKA: {
    word: 'Alaska',
    body: '#eef2f4',
    belly: '#c7cfd7',
    fin: '#164761',
    ink: '#163952',
    engine: '#f3f3ed',
    motif: 'alaska',
  },
  SINGAPORE: {
    word: 'SINGAPORE AIRLINES',
    body: '#f5f3ef',
    belly: '#d9e0e6',
    fin: '#172e56',
    ink: '#183856',
    engine: '#e1e5e7',
    motif: 'bird',
  },
  SOUTHWEST: {
    word: 'Southwest',
    body: '#285bbd',
    belly: '#1b46a4',
    fin: '#2b55a7',
    ink: '#f0f5ff',
    engine: '#2351b2',
    motif: 'sunset',
  },
  SPEEDBIRD: {
    word: 'BRITISH AIRWAYS',
    body: '#f4f4f5',
    belly: '#203961',
    fin: '#f2f3f5',
    ink: '#1f3150',
    engine: '#223d65',
    motif: 'flag',
  },
  LUFTHANSA: {
    word: 'Lufthansa',
    body: '#f6f5f1',
    belly: '#c1c7ce',
    fin: '#152c4c',
    ink: '#152c4c',
    engine: '#d3d9df',
    motif: 'gold',
  },
  CATHAY: {
    word: 'CATHAY PACIFIC',
    body: '#eff2f1',
    belly: '#becdd0',
    fin: '#136a69',
    ink: '#217470',
    engine: '#e3eae9',
    motif: 'brush',
  },
};
const defaults = {
  word: '',
  body: '#e3e9ec',
  belly: '#b2c0cc',
  fin: '#163b61',
  ink: '#24456c',
  engine: '#bcc8d0',
  motif: 'none',
};
const profiles = {
  regional: [30, 25, 1.5],
  narrow: [39, 35.8, 1.93],
  stretch: [44.5, 35.8, 1.97],
  widebody: [64, 62, 2.86],
  heavy: [73, 65, 3.1],
};
const marks = {
  UNITED: 'narrow',
  JETBLUE: 'narrow',
  DELTA: 'regional',
  AMERICAN: 'stretch',
  ALASKA: 'stretch',
  SINGAPORE: 'widebody',
  SOUTHWEST: 'narrow',
  SPEEDBIRD: 'heavy',
  LUFTHANSA: 'widebody',
  CATHAY: 'heavy',
};
const cache = new Map();
const shade = (hex, light) => {
  const n = parseInt(hex.slice(1), 16),
    c = (i) => Math.min(255, Math.round(((n >> i) & 255) * light));
  return 'rgb(' + c(16) + ',' + c(8) + ',' + c(0) + ')';
};
function lighting([a, b, c]) {
  const v = b.map((x, i) => x - a[i]),
    w = c.map((x, i) => x - a[i]);
  const n = [
    v[1] * w[2] - v[2] * w[1],
    v[2] * w[0] - v[0] * w[2],
    v[0] * w[1] - v[1] * w[0],
  ];
  const m = Math.hypot(...n) || 1;
  return (
    0.79 + 0.21 * Math.max(-0.4, (-0.27 * n[0] - 0.39 * n[1] + 0.88 * n[2]) / m)
  );
}
export function aircraftMesh(carrier, type = marks[carrier] ?? 'narrow') {
  type =
    {
      A359: 'widebody',
      A35K: 'heavy',
      B77W: 'heavy',
      B789: 'widebody',
      B738: 'narrow',
      B739: 'stretch',
      A321: 'stretch',
      A320: 'narrow',
      E75L: 'regional',
    }[type] ?? type;
  const key = carrier + '|' + type;
  if (cache.has(key)) return cache.get(key);
  const l = palette[carrier] ?? defaults,
    [length, span, radius] = profiles[type] ?? profiles.narrow;
  const f = length / 39,
    r = span / 35.8,
    u = radius / 1.93,
    R = radius;
  const faces = [],
    labels = [],
    shadow = [];
  const face = (pts, color, layer = 0, lit = false) =>
    faces.push({
      pts,
      color: lit ? shade(color, lighting(pts)) : color,
      layer,
    });
  const Q = (x, z, y) => [x * f, z * r, y * u];
  const F = (pts: WorldPoint[], c, layer = 0, lit = false) =>
    face(
      pts.map((v) => Q(...v)),
      c,
      layer,
      lit,
    );
  function tube(stations, divisions, colors, offset = [0, 0], base = 0) {
    const ring = ([x, rr, yy], i) =>
      Q(
        x,
        offset[0] + Math.sin((i / divisions) * Math.PI * 2) * rr,
        offset[1] + yy + Math.cos((i / divisions) * Math.PI * 2) * rr,
      );
    for (let j = 1; j < stations.length; j++)
      for (let i = 0; i < divisions; i++) {
        const a = stations[j - 1],
          b = stations[j];
        face(
          [ring(a, i), ring(b, i), ring(b, i + 1), ring(a, i + 1)],
          colors(i, j),
          base,
          true,
        );
      }
  }
  const y = 2.92;
  const body = [
    [19.5, 0.06, y - 0.27],
    [18.75, 0.8, y - 0.08],
    [16.5, 1.49, y],
    [13.8, 1.93, y],
    [-12.5, 1.93, y],
    [-16, 1.35, y + 0.26],
    [-19.5, 0.06, y + 0.67],
  ];
  tube(body, 16, (i) => (i >= 5 && i <= 10 ? l.belly : l.body));
  // Thin swept wing volumes with separate flaps, leading edge and winglets.
  for (const s of [-1, 1]) {
    const pt = (x: number, z: number, y: number): WorldPoint => [x, s * z, y];
    const wing = [
      pt(5.5, 1.4, 2.75),
      pt(-4.1, 13.5, 3.28),
      pt(-7.35, 17.8, 3.73),
      pt(-8.75, 17.8, 3.61),
      pt(-7.25, 12.25, 3.16),
      pt(-7.2, 1.42, 2.52),
    ];
    F(wing, '#aab7c5');
    F(
      [
        pt(5.5, 1.4, 2.75),
        pt(-4.1, 13.5, 3.28),
        pt(-7.35, 17.8, 3.73),
        pt(-6.65, 13.25, 3.46),
        pt(3.8, 2.2, 2.98),
      ],
      '#c6d0d8',
      1,
    );
    F(
      [
        pt(-6.3, 2.15, 2.57),
        pt(-6.38, 11.4, 3.15),
        pt(-7.24, 12.08, 3.17),
        pt(-7.15, 2.18, 2.55),
      ],
      '#8294a7',
      2,
    );
    F(
      [
        pt(-7.6, 17.52, 3.7),
        pt(-8.48, 18.04, 5.38),
        pt(-9.11, 18.09, 5.31),
        pt(-8.73, 17.8, 3.62),
      ],
      l.fin,
      1,
    );
    F(
      [
        pt(-12.75, 0.48, 4.05),
        pt(-16.9, 6.8, 4.47),
        pt(-18.3, 6.7, 4.4),
        pt(-18.05, 0.58, 4.02),
      ],
      '#adbac5',
    );
    // Twin turbofans with intake rings, shaded interiors and dark exhausts.
    const ez = s * 5.15;
    tube(
      [
        [3.85, 0.99, 1.85],
        [3.3, 1.31, 1.85],
        [1.1, 1.32, 1.84],
        [-1.6, 0.99, 1.84],
      ],
      12,
      (i, j) => (j === 1 ? '#aab7c1' : l.engine),
      [ez, 0],
    );
    tube(
      [
        [3.86, 0.78, 1.85],
        [3.72, 0, 1.85],
      ],
      12,
      (i) => (i % 2 ? '#263747' : '#34475a'),
      [ez, 0],
      1,
    );
    tube(
      [
        [-1.61, 0.76, 1.84],
        [-1.65, 0, 1.84],
      ],
      12,
      () => '#303940',
      [ez, 0],
      1,
    );

    // Cabin glazing, door outlines and side-mounted titles.
    for (let x = -11.8; x < 12.1; x += 0.79)
      if (!(x > 9.2 && x < 10.7)) {
        F(
          [
            [x, s * 1.895, 3.43],
            [x + 0.31, s * 1.895, 3.43],
            [x + 0.31, s * 1.869, 3.61],
            [x, s * 1.869, 3.61],
          ],
          '#485a69',
          2,
        );
      }
    F(
      [
        [17.35, s * 1.16, 3.72],
        [16.38, s * 1.43, 4.15],
        [14.12, s * 1.42, 4.23],
        [14.52, s * 1.69, 3.8],
      ],
      '#263949',
      2,
    );
    F(
      [
        [17.22, s * 1.18, 3.76],
        [16.37, s * 1.46, 4.12],
        [15.64, s * 1.49, 4.16],
        [15.78, s * 1.56, 3.78],
      ],
      '#4a647c',
      3,
    );
    if (l.motif === 'bird') {
      F(
        [
          [14, s * 1.93, 2.88],
          [-12.45, s * 1.93, 2.88],
          [-12.45, s * 1.91, 3.27],
          [14, s * 1.91, 3.27],
        ],
        '#1b365d',
        2,
      );
      F(
        [
          [14, s * 1.93, 2.88],
          [-12.45, s * 1.93, 2.88],
          [-12.45, s * 1.93, 2.99],
          [14, s * 1.93, 2.99],
        ],
        '#cf9a41',
        3,
      );
    }
    labels.push({
      word: l.word,
      color: l.ink,
      from: Q(-0.7, s * 1.945, l.motif === 'bird' ? 3.95 : 3.2),
      to: Q(12.85, s * 1.945, l.motif === 'bird' ? 3.95 : 3.2),
      side: s,
    });
    const a = s * 0.19;
    const fin: WorldPoint[] = [
      [-10.15, a, 4.6],
      [-15.45, a, 9.08],
      [-17.91, a, 9.0],
      [-19.12, a, 4.13],
    ];
    F(fin, l.fin, 1);
    if (l.motif === 'globe') {
      F(
        [
          [-11.54, a, 4.84],
          [-15.52, a, 8.78],
          [-17.96, a, 8.7],
          [-18.78, a, 4.3],
        ],
        '#3983c3',
        2,
      );
      for (let i = 0; i < 4; i++) {
        const h = 4.8 + 0.92 * i,
          lead = -11.9 - 1.02 * i,
          tail = -18.64 + 0.23 * i;
        F(
          [
            [lead, a, h],
            [tail, a, h - 0.15],
            [tail, a, h - 0.31],
            [lead + 0.24, a, h - 0.15],
          ],
          '#83bddf',
          3,
        );
      }
      for (let i = 0; i < 3; i++) {
        const x = -13.2 - 1.75 * i;
        F(
          [
            [x, a, 4.67],
            [x - 2.43 + 0.66 * i, a, 8.47],
            [x - 2.68 + 0.66 * i, a, 8.43],
            [x - 0.24, a, 4.62],
          ],
          '#83bddf',
          3,
        );
      }
    } else if (l.motif === 'tiles') {
      for (let i = 0; i < 6; i++) {
        const x = -18.42 + i * 0.48,
          y = 4.6 + i * 0.46;
        F(
          [
            [x, a, y],
            [x - 0.31, a, y + 1.76],
            [x + 0.02, a, y + 2.06],
            [x + 0.51, a, y + 0.34],
          ],
          ['#4faed0', '#859ad3', '#4f77b2'][i % 3],
          2,
        );
      }
    } else if (l.motif === 'delta') {
      F(
        [
          [-14.88, a, 6.95],
          [-17.91, a, 8.87],
          [-18.81, a, 4.69],
        ],
        '#b81936',
        2,
      );
      F(
        [
          [-14.88, a, 6.95],
          [-18.66, a, 4.69],
          [-17.77, a, 6.16],
        ],
        '#e53d4b',
        3,
      );
    } else if (l.motif === 'flag' || l.motif === 'sunset') {
      for (let i = 0; i < 7; i++) {
        const h = 4.6 + i * 0.59,
          left = -11.62 - i * 0.67,
          right = -18.8 + i * 0.14;
        F(
          [
            [left, a, h],
            [right, a, h - 0.11],
            [right + 0.07, a, h + 0.19],
            [left - 0.34, a, h + 0.31],
          ],
          (l.motif === 'sunset'
            ? ['#e44336', '#ffb746']
            : ['#2078b6', '#c63248'])[i % 2],
          2,
        );
      }
    } else if (l.motif === 'alaska' || l.motif === 'brush') {
      F(
        [
          [-12.9, a, 5.43],
          [-17.3, a, 8.6],
          [-18.05, a, 7.8],
          [-17.51, a, 6.95],
          [-18.31, a, 5.48],
          [-15.96, a, 6.2],
        ],
        l.motif === 'alaska' ? '#86cc4c' : '#f2f8f6',
        2,
      );
    } else if (l.motif === 'bird') {
      // Swept gold bird mark on the dark-blue tail.
      F(
        [
          [-17.85, a, 6.12],
          [-17.38, a, 5.65],
          [-13.8, a, 6.4],
          [-15.6, a, 6.94],
          [-15.18, a, 7.71],
          [-15.74, a, 8.24],
          [-16.31, a, 7.02],
        ],
        '#e3b45e',
        2,
      );
      F(
        [
          [-17.63, a, 6.28],
          [-17.78, a, 6.64],
          [-16.37, a, 7.46],
          [-16.07, a, 7.34],
          [-16.36, a, 6.85],
        ],
        '#edbd69',
        3,
      );
    } else if (l.motif === 'gold') {
      F(
        [
          [-16.0, a, 7.62],
          [-16.3, a, 8.15],
          [-17.17, a, 8.05],
          [-17.44, a, 7.5],
          [-17.04, a, 6.95],
          [-16.36, a, 7.05],
        ],
        '#e7ba43',
        2,
      );
    }
  }
  shadow.push(
    Q(19.5, 0, 0),
    Q(5, 2.5, 0),
    Q(-7.8, 18, 0),
    Q(-8.75, 18, 0),
    Q(-8, 2, 0),
    Q(-19.5, 0, 0),
    Q(-8, -2, 0),
    Q(-8.75, -18, 0),
    Q(-7.8, -18, 0),
    Q(5, -2.5, 0),
  );
  const mesh = {
    faces,
    labels,
    shadow,
    tip: Q(-8.65, 17.84, 4),
    nose: Q(17.7, 0, 2.1),
    beacon: Q(1.5, 0, 5.03),
    length,
    span,
    radius: R,
  };
  cache.set(key, mesh);
  return mesh;
}

export function drawAircraft(g, plane, { project, depth, polygon, dot, time }) {
  const skin = plane.appearance && resolveAppearance(plane.appearance)?.livery;
  const carrier = plane.appearance
    ? ({
        UAL: 'UNITED',
        ASA: 'ALASKA',
        AAL: 'AMERICAN',
        DAL: 'DELTA',
        SWA: 'SOUTHWEST',
        DLH: 'LUFTHANSA',
      }[liveries[skin]?.scheme] ?? 'NEUTRAL')
    : plane.id.toUpperCase().split(' ')[0];
  const mesh = aircraftMesh(carrier, plane.airframe),
    c = Math.cos(plane.heading),
    s = Math.sin(plane.heading);
  const lean = plane.y > 40 && plane.phase === 'goaround' ? 0.08 : 0;
  const lift =
    plane.phase === 'final'
      ? 0.016
      : plane.y > 2 && ['rolling', 'airborne', 'departed'].includes(plane.phase)
        ? 0.082
        : 0;
  const point = ([f, r, u]) => [
    plane.x + f * c - r * s,
    plane.y + u + f * lift + r * lean,
    plane.z + f * s + r * c,
  ];
  const p = (v) => project(...point(v)),
    distance = (v) => depth(...point(v));
  const center = p([0, 0, 3]),
    nose = p(mesh.nose);
  if (!center || !nose) return;
  if (plane.y < 70)
    polygon(
      mesh.shadow.map((v) => {
        const [x, , z] = point(v);
        return project(x + 1.2 + plane.y * 0.34, 0.24, z - 2 - plane.y * 0.16);
      }),
      plane.y < 15 ? '#111d2860' : '#1525332b',
    );
  const ordered = mesh.faces
    .map(({ pts, color, layer }) => ({
      pts: pts.map(p),
      color,
      d:
        pts.reduce((acc, v) => acc + distance(v), 0) / pts.length -
        layer * 0.013,
    }))
    .sort((a, b) => b.d - a.d);
  for (const f of ordered) polygon(f.pts, f.color);
  // Overlay the small titles on the visible side only, at projected fuselage scale.
  const port = distance([0, -2, 3]),
    starboard = distance([0, 2, 3]);
  const label = mesh.labels[port < starboard ? 0 : 1];
  if (label.word && Math.abs(port - starboard) > 0.75) {
    const a = p(label.from),
      b = p(label.to);
    if (a && b && Math.hypot(b[0] - a[0], b[1] - a[1]) > 21) {
      const [from, to] = a[0] < b[0] ? [a, b] : [b, a];
      const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
      g.save();
      g.translate(...from);
      g.rotate(Math.atan2(to[1] - from[1], to[0] - from[0]));
      g.font = '700 ' + Math.max(4, len * 0.23) + 'px system-ui';
      g.fillStyle = label.color;
      g.fillText(label.word, 0, 0, len);
      g.restore();
    }
  }
  if (plane.y < 15) {
    for (const v of [
      [9, 0, 0],
      [-2.6, -2.1, 0],
      [-2.6, 2.1, 0],
    ]) {
      const xy = p(v);
      if (xy)
        dot(
          xy,
          Math.max(
            0.4,
            Math.min(
              1.35,
              Math.hypot(nose[0] - center[0], nose[1] - center[1]) * 0.035,
            ),
          ),
          '#202531',
        );
    }
  }
  if (!['gate', 'parked'].includes(plane.phase)) {
    const tip = mesh.tip;
    dot(p([tip[0], -tip[1], tip[2]]), 0.85, '#ff685a');
    dot(p(tip), 0.85, '#78ffcf');
    if (time % 1.1 < 0.15) {
      dot(p(tip), 1.45, '#fff8e3');
      dot(p(mesh.beacon), 1.15, '#fe6a56');
    }
    if (['final', 'rolling'].includes(plane.phase)) {
      const glow = g.createRadialGradient(...nose, 0, ...nose, 8);
      glow.addColorStop(0, '#fff2bde1');
      glow.addColorStop(1, '#fff0aa00');
      dot(nose, 8, glow);
      dot(nose, 1.3, '#fff9df');
    }
  }
}
