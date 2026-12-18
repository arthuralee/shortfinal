import { SFO_RUNWAYS, sfoTaxiPaths } from '../game/sfo.ts';
// SFO pavement geometry from FAA airport diagram; scenery artwork is schematic.
import { practice } from '../game/sfo-config.ts';
export const SFO_MAP = practice.bounds;
export const SFO_SCENERY_RUNWAYS = Object.entries(SFO_RUNWAYS).map(
  ([right, { start: a, end: b }]) => ({
    a,
    b,
    right,
    left: { '28R': '10L', '28L': '10R', '19L': '01R', '19R': '01L' }[right],
  }),
);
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
const taxi = [
  ...sfoTaxiPaths(),
  [
    [-1580, -690],
    [-1150, -463],
    [-860, -310],
    [-500, -120],
    [-180, 48],
    [350, 328],
    [740, 535],
    [920, 625],
    [1110, 715],
    [1284, 764],
  ],
  [
    [-1300, 80],
    [-960, 225],
    [-680, 365],
    [-380, 480],
    [-180, 390],
    [-60, 160],
    [60, -80],
    [225, -390],
    [390, -725],
    [512, -973],
  ],
  [
    [-716, 1362],
    [-840, 1275],
    [-694, 998],
    [-559, 770],
    [-380, 480],
  ],
  [
    [-973, 372],
    [-1045, 570],
    [-916, 718],
    [-797, 775],
    [-605, 704],
    [-500, 486],
  ],
  [
    [-1790, -861],
    [-1760, -740],
    [-1580, -690],
  ],
  [
    [-495, -179],
    [-555, -60],
    [-500, -120],
  ],
  [
    [413, 480],
    [350, 328],
  ],
  [
    [920, 625],
    [973, 600],
  ],
  [
    [1110, 715],
    [1190, 742],
  ],
  [
    [-880, 1187],
    [-964, 1110],
    [-843, 870],
    [-797, 775],
  ],
];
const aprons = [
  [
    [-1610, 140],
    [-1220, 173],
    [-831, 366],
    [-712, 622],
    [-945, 807],
    [-1280, 680],
    [-1520, 450],
  ],
  [
    [-1410, 473],
    [-1170, 585],
    [-887, 770],
    [-739, 735],
    [-921, 1030],
    [-1150, 1150],
    [-1520, 919],
  ],
  [
    [-1030, 288],
    [-602, 125],
    [-433, 204],
    [-370, 413],
    [-640, 555],
    [-901, 472],
  ],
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
function polygon(g, points, fill, stroke) {
  if (!points.length) return;
  g.beginPath();
  g.moveTo(...points[0]);
  for (const a of points.slice(1)) g.lineTo(...a);
  g.closePath();
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (stroke) {
    g.strokeStyle = stroke;
    g.stroke();
  }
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
export function drawSfoField({ g, shape, L, dot, p, horizon, w, h }) {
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
  // Below the local tower are deep apron and terminal surfaces; illuminated strip reflects in the bay.
  for (const ap of aprons) G(to3(ap, 0.12), '#657071', '#697775');
  for (let i = 0; i < 82; i++) {
    const a = shore[i % shore.length],
      b = shore[(i + 1) % shore.length],
      f = rnd(i + 78),
      x = a[0] + (b[0] - a[0]) * f,
      z = a[1] + (b[1] - a[1]) * f;
    const v = p(x, 0.5, z);
    if (i % 4 === 0) dot(g, v, 0.75, '#f1b67bc2');
  }
  for (const seg of taxi) {
    for (let i = 1; i < seg.length; i++) {
      const a = seg[i - 1],
        b = seg[i],
        d = Math.hypot(b[0] - a[0], b[1] - a[1]),
        nx = (a[1] - b[1]) / d,
        nz = (b[0] - a[0]) / d,
        v = (q, r) => [q[0] + nx * r, 0.15, q[1] + nz * r];
      G([v(a, -13), v(b, -13), v(b, 13), v(a, 13)], '#555e62');
      L(to3([a, b], 0.16), '#c8a454', 0.8);
      for (let j = 16; j < d; j += 44)
        for (const e of [-13, 13]) {
          const k = j / d,
            vv = p(
              a[0] + (b[0] - a[0]) * k + nx * e,
              0.3,
              a[1] + (b[1] - a[1]) * k + nz * e,
            );
          dot(g, vv, 0.78, '#7c91fa');
        }
    }
  }
  for (const r of SFO_SCENERY_RUNWAYS) {
    const { n, v, quad } = rwy(r);
    G(quad(0, n, -39, 39, 0.25), '#586467');
    G(quad(0, n, -30.5, 30.5, 0.28), '#343d45');
  }
  for (const r of SFO_SCENERY_RUNWAYS) {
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
export function drawSfoRadar({ g, sx, sz, w, h, edge, secondary }) {
  const point = ([x, z]) => [sx(x), sz(z)];
  // Runway outlines and taxi centerlines are operationally useful here;
  // terrain, apron fills and decorative map labels stay in the tower view.
  g.setLineDash([3, 4]);
  line(g, shore.map(point), secondary, 0.7);
  g.setLineDash([]);
  for (const seg of taxi) line(g, seg.map(point), secondary, 0.65);
  for (const r of SFO_SCENERY_RUNWAYS) {
    const { n, quad } = rwy(r);
    const pts = quad(0, n, -30.5, 30.5).map(([x, , z]) => point([x, z]));
    line(g, [...pts, pts[0]], edge, 1);
  }
  // Only name the active pair. Offset them away from one another and
  // away from the aircraft holding at the thresholds.
  g.font = '600 9px monospace';
  g.fillStyle = edge;
  for (const r of SFO_SCENERY_RUNWAYS.filter((r) => r.right.startsWith('28'))) {
    const [ax, ay] = point(r.a),
      [bx, by] = point(r.b),
      span = Math.hypot(bx - ax, by - ay) || 1;
    const side = r.right === '28L' ? 1 : -1,
      offset = 9 * side;
    const x = ax + 0.46 * (bx - ax) - ((by - ay) / span) * offset,
      y = ay + 0.46 * (by - ay) + ((bx - ax) / span) * offset;
    if (x > 9 && x < w - 14 && y > 9 && y < h - 3)
      g.fillText(r.right, x - 8, y);
  }
}
