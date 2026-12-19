import { sfo } from '../airport.ts';
import { runwayDiagram } from '../../../render/runway-diagram.ts';
import type { RadarView } from '../../../render/scenery.ts';
import {
  SFO_APRON_PAVEMENT,
  SFO_TAXI_PAVEMENT,
  SFO_TAXI_LABELS,
} from './terrain/sfo-pavement.ts';
export const sfoTowerArt: {
  camera: { x: number; y: number; z: number };
  exhibits: [string, number, number, number][];
} = {
  camera: { x: -1064.5, z: 269.4, y: 67 },
  exhibits: [
    ['jetblue-a320', -956, -194, 2.24],
    ['united-b787', -577, 168, -2.54],
    ['singapore-a350', -1570, 265, -0.62],
    ['united-b737', -1441, -242, 0.7],
  ],
};

const runways = runwayDiagram(sfo);
const shore = [
  [-3100, -1630],
  [-1970, -1550],
  [-1890, -1320],
  [-1570, -1140],
  [-1430, -1150],
  [-1000, -919],
  [-510, -1180],
  [370, -1110],
  [560, -1000],
  [565, -550],
  [670, -315],
  [960, -53],
  [1110, 174],
  [1320, 369],
  [1500, 505],
  [1510, 677],
  [1395, 850],
  [1210, 895],
  [1110, 818],
  [870, 630],
  [545, 525],
  [290, 745],
  [175, 796],
  [-535, 1445],
  [-800, 1490],
  [-1120, 1450],
  [-1430, 1870],
  [-3000, 2100],
];
// Generalized peninsula shoreline outside the detailed airport scenery.
const radarShore = [
  [-2900, -14000],
  [-1850, -8700],
  [-500, -5300],
  [-1660, -4740],
  [-1710, -3650],
  [-2920, -2500],
  ...shore,
  [-2600, 3000],
  [-1700, 3890],
  [-560, 4900],
  [350, 5200],
  [1160, 6140],
  [1140, 6700],
  [3000, 7950],
  [5300, 11000],
  [7900, 19000],
];
// Terminal/concourses hand-built for this view, not precision stand positions.
const buildings = [
  [-1345, 482, 282, 61, 21],
  [-1122, 509, 93, 57, 16],
  [-1070, 325, 52, 254, 15],
  [-1000, 395, 160, 31, 13],
  [-1110, 562, 55, 237, 17],
  [-1110, 732, 169, 35, 14],
  [-1280, 591, 185, 64, 19],
  [-1450, 675, 220, 54, 18],
  [-1450, 725, 37, 191, 16],
  [-1478, 435, 65, 182, 17],
  [-1487, 595, 127, 39, 17],
  [-1230, 861, 200, 41, 14],
  [-1005, 786, 35, 157, 14],
  [-1494, 256, 210, 96, 18],
];
const rnd = (i) => (((Math.sin(i * 722.23) * 5732.194) % 1) + 1) % 1;
const to3 = (pts, y = 0) => pts.map(([x, z]) => [x, y, z]);
function rwy(r) {
  const [x, z] = r.a,
    dx = r.b[0] - x,
    dz = r.b[1] - z,
    n = Math.hypot(dx, dz),
    ux = dx / n,
    uz = dz / n;
  const v = (along, side, y = 0) => [
    x + along * ux - side * uz,
    y,
    z + along * uz + side * ux,
  ];
  const quad = (a, b, c, d, y = 0) => [
    v(a, c, y),
    v(b, c, y),
    v(b, d, y),
    v(a, d, y),
  ];
  return { n, v, quad };
}
function pavement(g, polygons, project, fill, edge?: string) {
  g.fillStyle = fill;
  if (edge) {
    g.strokeStyle = edge;
    g.lineWidth = 0.55;
  }
  for (const rings of polygons) {
    g.beginPath();
    for (const ring of rings) {
      const points = project(ring);
      if (points.length < 3) continue;
      g.moveTo(...points[0]);
      for (const point of points.slice(1)) g.lineTo(...point);
      g.closePath();
    }
    g.fill('evenodd');
    if (edge) g.stroke();
  }
  if (edge) g.lineWidth = 1;
}
function line(g, pts, col, width = 1) {
  g.beginPath();
  g.moveTo(...pts[0]);
  for (const a of pts.slice(1)) g.lineTo(...a);
  g.strokeStyle = col;
  g.lineWidth = width;
  g.stroke();
  g.lineWidth = 1;
}
export function drawSfoField({ g, shape, dot, p, horizon, w, h }) {
  const bay = g.createLinearGradient(0, horizon, 0, h);
  bay.addColorStop(0, '#62717d');
  bay.addColorStop(0.25, '#364e64');
  bay.addColorStop(1, '#142f43');
  g.fillStyle = bay;
  g.fillRect(0, horizon + 9, w, h);
  const reflection = g.createLinearGradient(0, horizon, 0, h * 0.7);
  reflection.addColorStop(0, '#cab1a139');
  reflection.addColorStop(1, '#cab1a100');
  g.fillStyle = reflection;
  g.fillRect(0, horizon + 9, w, h - horizon);
  for (let i = 0; i < 260; i++) {
    const v = rnd(i),
      den = h - horizon;
    const yy = horizon + 10 + v * den;
    const xx = rnd(i + 812) * w;
    g.fillStyle = i % 4 === 0 ? '#aab7c829' : '#7497ac21';
    g.fillRect(
      xx,
      yy,
      2 + rnd(i + 307) * ((yy - horizon) * 0.19 + 4),
      0.5 + (yy - horizon) * 0.004,
    );
  }
  // Project the shoreline as individually clipped fan triangles, not a single polygon
  // crossing the camera plane. Clip in z via the caller's projection when necessary.
  const landColor = '#475756';
  const terrain = [
    [-3100, 2080],
    [-3000, -1550],
    [-1990, -1550],
    [-1570, -1140],
    [-1000, -919],
    [-510, -1180],
    [370, -1110],
    [560, -1000],
    [565, -550],
    [670, -315],
    [960, -53],
    [1110, 174],
    [1320, 369],
    [1510, 677],
    [1395, 850],
    [1210, 895],
    [870, 630],
    [545, 525],
    [290, 745],
    [175, 796],
    [-535, 1445],
    [-800, 1490],
    [-1120, 1450],
    [-1430, 1870],
  ];
  const cameraNear = (pts) => {
    // The reference tower is southwest of the bay; far bank/horizon remains background.
    const a = pts.map((q) => p(...q));
    if (a.every(Boolean)) return pts;
    if (a.every((x) => !x)) return [];
    return pts.flatMap((q, i) => {
      const j = (i + 1) % pts.length,
        r = pts[j],
        out = a[i] ? [q] : [];
      if (Boolean(a[i]) !== Boolean(a[j])) {
        let inside = a[i] ? q : r,
          outside = a[i] ? r : q;
        for (let k = 0; k < 13; k++) {
          const m = inside.map((x, n) => (x + outside[n]) / 2);
          if (p(...m)) inside = m;
          else outside = m;
        }
        out.push(inside);
      }
      return out;
    });
  };
  const G = (pts, c, edge?: string) => {
    const a = cameraNear(pts);
    if (a.length >= 3) shape(a, c, edge);
  };
  G(to3(terrain), landColor);
  const projectPavement = (ring) =>
    cameraNear(to3(ring, 0.12)).map((point) => p(...point));
  pavement(g, SFO_APRON_PAVEMENT, projectPavement, '#657071');
  pavement(g, SFO_TAXI_PAVEMENT, projectPavement, '#555e62');
  for (let i = 0; i < 82; i++) {
    const a = shore[i % shore.length],
      b = shore[(i + 1) % shore.length],
      f = rnd(i + 78),
      x = a[0] + (b[0] - a[0]) * f,
      z = a[1] + (b[1] - a[1]) * f;
    const v = p(x, 0.5, z);
    if (i % 4 === 0) dot(g, v, 0.75, '#f1b67bc2');
  }
  for (const r of runways) {
    const { n, v, quad } = rwy(r);
    G(quad(0, n, -39, 39, 0.25), '#586467');
    G(quad(0, n, -30.5, 30.5, 0.28), '#343d45');
  }
  for (const r of runways) {
    const { n, v, quad } = rwy(r);
    for (const e of [-27, 27]) {
      G(quad(0, n, e - 0.35, e + 0.35, 0.3), '#c3c9c8');
      for (let j = 16; j < n; j += 56) {
        const vv = p(...v(j, e, 0.45));
        dot(g, vv, 0.72, j < 320 || j > n - 320 ? '#fff0be' : '#f4f1d1');
      }
    }
    for (let j = 140; j < n - 140; j += 92)
      G(quad(j, j + 37, -0.65, 0.65, 0.31), '#c0c7c5');
    for (let j = -25; j <= 25; j += 4.6) {
      G(quad(8, 42, j - 0.95, j + 0.95, 0.31), '#d5d9d4');
      G(quad(n - 42, n - 8, j - 0.95, j + 0.95, 0.31), '#d5d9d4');
    }
    for (const t of [0, n])
      for (let j = -26; j <= 26; j += 4)
        dot(g, p(...v(t, j, 0.6)), 0.85, '#b7f6ca');
    for (const e of [-13, 13]) {
      G(quad(285, 329, e - 2.7, e + 2.7, 0.31), '#c4c8ca');
      G(quad(n - 329, n - 285, e - 2.7, e + 2.7, 0.31), '#c4c8ca');
    }
  }
  for (const [x, z, l, d, y] of [...buildings].sort((a, b) => a[1] - b[1])) {
    const ax = x + l,
      az = z + d;
    G(
      [
        [ax, 0, z],
        [ax, y, z],
        [ax, y, az],
        [ax, 0, az],
      ],
      '#424f5a',
    );
    G(
      [
        [x, 0, az],
        [x, y, az],
        [ax, y, az],
        [ax, 0, az],
      ],
      '#536573',
    );
    G(
      [
        [x, y, z],
        [ax, y, z],
        [ax, y, az],
        [x, y, az],
      ],
      '#818b8f',
    );
    G(
      [
        [x + 3, y + 0.2, z + 4],
        [ax - 3, y + 0.2, z + 4],
        [ax - 3, y + 0.2, z + 8],
        [x + 3, y + 0.2, z + 8],
      ],
      '#b2b8b6',
    );
    for (let xx = x + 6; xx < ax - 6; xx += 8)
      G(
        [
          [xx, y * 0.45, az + 0.1],
          [xx, y * 0.78, az + 0.1],
          [xx + 4, y * 0.78, az + 0.1],
          [xx + 4, y * 0.45, az + 0.1],
        ],
        Math.floor(xx) % 3 ? '#e7c495' : '#92aeb7',
      );
  }
}
export function drawSfoRadarTerrain({ g, sx, sz, h }: RadarView) {
  const coast = radarShore.map(([x, z]) => [sx(x), sz(z)]);
  const [northX, northY] = coast[0];
  const [southX, southY] = coast[coast.length - 1];
  const west = Math.min(0, ...coast.map(([x]) => x));
  const top = Math.min(0, northY);
  const bottom = Math.max(h, southY);

  // Close the land fill beyond the canvas and stroke only the shoreline.
  g.beginPath();
  g.moveTo(west, top);
  g.lineTo(northX, top);
  for (const [x, y] of coast) g.lineTo(x, y);
  g.lineTo(southX, bottom);
  g.lineTo(west, bottom);
  g.closePath();
  g.fillStyle = '#102027';
  g.fill();
  line(g, coast, '#29434c', 0.85);
}

export function drawSfoRadar({ g, sx, sz, w, h, edge, secondary }: RadarView) {
  const point = ([x, z]) => [sx(x), sz(z)];
  const project = (ring) => ring.map(point);
  pavement(g, SFO_APRON_PAVEMENT, project, '#101a20');
  pavement(g, SFO_TAXI_PAVEMENT, project, '#25251e', secondary);
  for (const r of runways) {
    const { n, quad } = rwy(r);
    const pts = quad(0, n, -30.5, 30.5).map(([x, , z]) => point([x, z]));
    line(g, [...pts, pts[0]], edge, 1);
  }
  // Keep labels clear of the pavement centerlines.
  g.font = '600 9px monospace';
  g.fillStyle = edge;
  for (const r of runways) {
    const [ax, ay] = point(r.a),
      [bx, by] = point(r.b),
      span = Math.hypot(bx - ax, by - ay) || 1;
    const side = r.right === '28L' ? 1 : -1,
      offset = 9 * side;
    const x = ax + 0.46 * (bx - ax) - ((by - ay) / span) * offset,
      y = ay + 0.46 * (by - ay) + ((bx - ax) / span) * offset;
    if (x > 9 && x < w - 14 && y > 9 && y < h - 3)
      g.fillText(r.right.startsWith('19') ? r.left : r.right, x - 8, y);
  }
  if (Math.abs(sx(1000) - sx(0)) >= 110) {
    g.font = '8px monospace';
    g.fillStyle = edge;
    const placed = [];
    for (const [name, east, south] of SFO_TAXI_LABELS) {
      const x = sx(east),
        y = sz(south);
      if (
        x < 9 ||
        x > w - 20 ||
        y < 9 ||
        y > h - 6 ||
        placed.some(([a, b]) => Math.abs(a - x) < 16 && Math.abs(b - y) < 10)
      )
        continue;
      g.fillText(name, x + 2, y - 2);
      placed.push([x, y]);
    }
  }
}
