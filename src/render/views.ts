import type { Aircraft, Point, Shift } from '../game/types.ts';
import type { WorldPoint } from './types.ts';

interface TowerCamera {
  pan: number;
  zoom: number;
  tilt?: number;
  tags?: boolean;
}
import { sceneryFor } from './scenery.ts';
import type { Mission } from '../game/scenario.ts';
import { drawAircraft } from './aircraft-art.ts';
import { radarProjection, BROOKHAVEN_RADAR_BOUNDS } from './view-math.ts';
import { scopeInk, trackMetrics, drawScopeGrid } from './radar-style.ts';
const frac = (x) => x - Math.floor(x),
  rng = (x) => frac(Math.sin(x * 778.1) * 43758.545);
function size(
  c: HTMLCanvasElement,
): [CanvasRenderingContext2D, number, number] {
  const d = Math.min(2, devicePixelRatio || 1),
    w = c.clientWidth,
    h = c.clientHeight;
  if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) {
    c.width = Math.round(w * d);
    c.height = Math.round(h * d);
  }
  const g = c.getContext('2d');
  g.setTransform(d, 0, 0, d, 0, 0);
  return [g, w, h];
}
const poly = (
  g: CanvasRenderingContext2D,
  pts: Point[],
  fill?: string,
  stroke?: string,
) => {
  if (!pts.length || pts.some((p) => !p)) return;
  g.beginPath();
  g.moveTo(...pts[0]);
  for (const p of pts.slice(1)) g.lineTo(...p);
  g.closePath();
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (stroke) {
    g.strokeStyle = stroke;
    g.stroke();
  }
};
const line = (
  g: CanvasRenderingContext2D,
  pts: Point[],
  stroke: string,
  width = 1,
) => {
  if (!pts.length || pts.some((p) => !p)) return;
  g.beginPath();
  g.moveTo(...pts[0]);
  for (const p of pts.slice(1)) g.lineTo(...p);
  g.strokeStyle = stroke;
  g.lineWidth = width;
  g.stroke();
  g.lineWidth = 1;
};
const dot = (g, p, r, f) => {
  if (!p) return;
  g.fillStyle = f;
  g.beginPath();
  g.arc(p[0], p[1], r, 0, 6.29);
  g.fill();
};
const rect = (
  a: number,
  b: number,
  c: number,
  d: number,
  y = 0,
): WorldPoint[] => [
  [a, y, b],
  [c, y, b],
  [c, y, d],
  [a, y, d],
];
export function cab(
  canvas: HTMLCanvasElement,
  s: Shift,
  selected: string | null,
  cam: TowerCamera,
  mission?: Mission,
) {
  const [g, w, h] = size(canvas);
  if (!w || !h) return;
  const sf = sceneryFor(mission?.airport),
    view = mission?.airport.view,
    hx = sf ? cam.pan : Math.max(-0.73, Math.min(0.73, cam.pan)),
    co = Math.cos(hx),
    si = Math.sin(hx),
    height = sf ? view.height : 77,
    dist = sf ? view.z : 550,
    origin = sf ? view.x : 200,
    f = w * 0.49 * cam.zoom,
    horizon = h * 0.355 + f * Math.tan(cam.tilt || 0);
  function p(x: number, y: number, z: number): Point | null {
    const ax = x - origin,
      az = dist - z,
      d = az * co + ax * si;
    if (d < 35) return null;
    return [
      w / 2 + ((ax * co - az * si) * f) / d,
      horizon + ((height - y) * f) / d,
    ];
  }
  const depth = (x, y, z) => (dist - z) * co + (x - origin) * si;
  const proj = (pts: WorldPoint[]) => pts.map((v) => p(...v));
  const shape = (pts: WorldPoint[], fill?: string, stroke?: string) =>
    poly(g, proj(pts), fill, stroke);
  const L = (pts: WorldPoint[], col: string, width?: number) =>
    line(g, proj(pts), col, width);
  const box = (x, z, a, b, col) => shape(rect(x, z, a, b), col);
  const dawn = g.createLinearGradient(0, 0, 0, horizon + 35);
  dawn.addColorStop(0, '#102343');
  dawn.addColorStop(0.48, '#46617d');
  dawn.addColorStop(0.78, '#bd8680');
  dawn.addColorStop(1, '#efad8e');
  g.fillStyle = dawn;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 70; i++) {
    const x = rng(i + 3) * w,
      y = horizon * 0.18 + rng(i + 204) * horizon * 0.76,
      ww = 12 + rng(i + 810) * w * 0.27;
    g.fillStyle = 'rgba(230,213,208,' + (0.03 + rng(i + 24) * 0.105) + ')';
    g.fillRect(x, y, ww, 0.4 + rng(i + 45) * 1.3);
  }
  for (let tier = 0; tier < 3; tier++) {
    const pts: Point[] = [[0, horizon + 7]];
    for (let i = 0; i <= 90; i++) {
      const a = i / 90;
      const v =
        Math.sin(a * 13 + tier + 0.9 + hx) * 5 +
        Math.sin(a * 45 + hx * 5) * 2 +
        rng(i + tier * 95) * 4;
      pts.push([a * w, horizon + 4 + tier * 4 - v * (3 - tier)]);
    }
    pts.push([w, h]);
    pts.push([0, h]);
    poly(g, pts, ['#786d7a', '#4a5664', '#2a3946'][tier]);
  }
  if (sf) sf.field({ g, shape, L, dot, p, horizon, w, h });
  else {
    const land = g.createLinearGradient(0, horizon, 0, h);
    land.addColorStop(0, '#323f43');
    land.addColorStop(0.5, '#263740');
    land.addColorStop(1, '#151f29');
    g.fillStyle = land;
    g.fillRect(0, horizon + 16, w, h);
    for (let i = 0; i < 200; i++) {
      let x = (rng(i + 1000) - 0.5) * 6500,
        z = -120 - rng(i + 2100) * 3800,
        q = p(x, 0, z);
      if (!q) continue;
      const v = 0.6 + 2.2 * (1 - (q[1] - horizon) / (h * 0.52));
      dot(g, q, Math.max(0.35, v * 0.45), i % 11 === 0 ? '#ba9b7a' : '#53646a');
    }
    box(-1120, -43, 1120, 64, '#28363a');
    box(-1000, -25, 1000, 25, '#46505a');
    box(355, -172, 385, -24, '#404b54');
    box(355, -191, 545, -151, '#394550');
    L(
      [
        [370, 0.1, -27],
        [370, 0.1, -170],
        [495, 0.1, -170],
      ],
      '#b59a5a',
      1,
    );
    box(-1040, 119, 1010, 151, '#3c4851');
    box(-760, 240, 840, 365, '#394550');
    for (const x of [-720, -260, 370, 890]) {
      box(x - 15, -24, x + 15, 151, '#404b54');
      L(
        [
          [x, 0.1, 26],
          [x, 0.1, 132],
        ],
        '#b59a5a',
        1,
      );
      for (let i = 0; i < 5; i++)
        L(
          [
            [x - 12, 0.1, 50 + i * 2],
            [x + 12, 0.1, 50 + i * 2],
          ],
          i < 2 ? '#edbe68' : '#867454',
          1,
        );
    }
    for (const x of [-470, -260, 300, 610]) {
      box(x - 14, 147, x + 14, 266, '#404b54');
      L(
        [
          [x, 0.1, 136],
          [x, 0.1, 308],
        ],
        '#b39f59',
        1,
      );
    }
    L(
      [
        [-1030, 0.1, 135],
        [990, 0.1, 135],
      ],
      '#b3a15b',
      1,
    );
    for (const z of [-22, 22]) {
      L(
        [
          [-992, 0.15, z],
          [992, 0.15, z],
        ],
        '#afb1af',
        1,
      );
      for (let x = -980; x <= 990; x += 45) {
        const q = p(x, 0.4, z + Math.sign(z) * 6);
        dot(g, q, 0.75, '#fff1c3');
      }
    }
    for (let x = -840; x < 880; x += 91) box(x, -1.2, x + 40, 1.2, '#c2c6bc');
    for (const edge of [-1, 1])
      for (let k = 0; k < 6; k++) {
        const z = -18 + k * 6.5;
        box(
          Math.min(edge * 975, edge * 941),
          z,
          Math.max(edge * 975, edge * 941),
          z + 3,
          '#dadbd0',
        );
      }
    for (let x = -1030; x < 1050; x += 30) {
      dot(g, p(x, 0.5, 115), 0.9, '#5970c7');
      dot(g, p(x, 0.5, 155), 0.9, '#5970c7');
    }
    for (let i = 0; i < 40; i++) {
      const x = -1110 + i * 55;
      dot(
        g,
        p(x, 1, 182 + (i % 3) * 9),
        i % 5 === 0 ? 1.1 : 0.55,
        i % 5 === 0 ? '#a4cbe0' : '#6b889b',
      );
    }
    for (let i = 0; i < 18; i++) {
      const x = -718 + i * 81;
      L(
        [
          [x, 0.1, 260],
          [x, 0.1, 311],
        ],
        '#7f8171',
        0.8,
      );
      for (const z of [238, 364]) {
        const light = p(x, 1.5, z);
        dot(
          g,
          light,
          i % 4 === 0 ? 1.9 : 0.8,
          i % 4 === 0 ? '#e8c28b' : '#798a8a',
        );
      }
    }
    for (const x of [-635, 523, 700]) {
      const b = proj([
        [x, 0, 323],
        [x + 84, 0, 323],
        [x + 84, 20, 323],
        [x, 20, 323],
      ]);
      poly(g, b, '#333b4a');
      shape(
        [
          [x, 20, 323],
          [x + 84, 20, 323],
          [x + 84, 20, 378],
          [x, 20, 378],
        ],
        '#596172',
      );
      for (let i = 0; i < 6; i++)
        shape(
          [
            [x + 6 + i * 13, 7, 323],
            [x + 14 + i * 13, 7, 323],
            [x + 14 + i * 13, 12, 323],
            [x + 6 + i * 13, 12, 323],
          ],
          i % 3 === 0 ? '#dbb273' : '#756553',
        );
    }
  }
  // Procedural aircraft meshes, animated by the simulator poses.
  for (const a of Object.values(s.planes).sort(
    (a, b) => depth(b.x, b.y, b.z) - depth(a.x, a.y, a.z),
  )) {
    if (
      (sf && a.phase === 'parked') ||
      (!sf && Math.abs(a.x) > 3800) ||
      a.phase === 'resequence' ||
      (a.phase === 'departed' && a.y < 1)
    )
      continue;
    if (a.id === 'AIRPORT 4') {
      const color = a.phase === 'crossed' ? '#ac7b55' : '#e5b870';
      shape(rect(a.x - 5, a.z - 9, a.x + 5, a.z + 9, 1), color);
      shape(rect(a.x - 4, a.z - 4, a.x + 4, a.z + 5, 3), '#c1cdb8');
      if (Math.floor(s.t * 4) % 2 === 0) dot(g, p(a.x, 3.5, a.z), 2, '#ffd375');
      if (cam.tags || selected === a.id) {
        const v = p(a.x, 13, a.z);
        if (v) {
          g.font = '600 10px monospace';
          g.fillStyle = '#ffcf85';
          g.fillText('AIRPORT 4', v[0], v[1]);
        }
      }
      continue;
    }
    const { x, y, z } = a;
    drawAircraft(g, a, {
      project: p,
      depth,
      polygon: (pts, col) => poly(g, pts, col),
      dot: (xy, r, col) => dot(g, xy, r, col),
      time: s.t,
    });
    if (
      (cam.tags || selected === a.id) &&
      !['departed', 'parked', 'crossed'].includes(a.phase)
    ) {
      const v = p(x, y + 18, z);
      if (v && v[0] > 6 && v[0] < w - 65 && v[1] > 12) {
        g.font = '600 10px monospace';
        const col = selected === a.id ? '#f5c178' : '#afe7e4';
        g.fillStyle = '#142329df';
        g.fillRect(v[0] - 2, v[1] - 13, 98, 15);
        g.fillStyle = col;
        g.fillText(a.callsign ?? a.id, v[0] + 3, v[1] - 2);
        line(
          g,
          [
            [v[0], v[1] + 2],
            [v[0], v[1] + 8],
          ],
          col,
        );
      }
    }
  }
  // In-cab falloff, below the camera-projected mullions.
  const falloff = g.createLinearGradient(0, h * 0.63, 0, h);
  falloff.addColorStop(0, '#101e2100');
  falloff.addColorStop(1, '#101e2194');
  g.fillStyle = falloff;
  g.fillRect(0, h * 0.63, w, h * 0.37);

  return { w, h, heading: hx, focal: f, cy: horizon };
}
const trackName = (id) =>
  id
    .replace('UNITED ', 'UAL')
    .replace('SINGAPORE ', 'SIA')
    .replace('JETBLUE ', 'JBU')
    .replace('DELTA ', 'DAL')
    .replace('AMERICAN ', 'AAL')
    .replace('AIRPORT ', 'OPS');
// A label may flip sides near the edge, but its measured box and leader
// remain tied to the marker's actual projected position.
export function layoutScopeLabel(x, y, tw, w, h, occupied = [], bh = 14) {
  const margin = 2,
    pad = 3,
    bw = Math.ceil(tw) + 2 * pad,
    gap = 8;
  if (bw + 2 * margin > w || bh + 2 * margin > h) return null;
  const boxAt = (left, top) => {
    const bx = Math.max(margin, Math.min(w - bw - margin, left)),
      by = Math.max(margin, Math.min(h - bh - margin, top));
    return { x: bx, y: by, w: bw, h: bh };
  };
  const meets = (a, b) =>
    a.x < b.x + b.w + 2 &&
    a.x + a.w + 2 > b.x &&
    a.y < b.y + b.h + 2 &&
    a.y + a.h + 2 > b.y;
  const right = x + gap,
    left = x - gap - bw,
    above = y - gap - bh,
    below = y + gap;
  const bars = [
    boxAt(right, above),
    boxAt(left, above),
    boxAt(right, below),
    boxAt(left, below),
    boxAt(x - bw / 2, above),
    boxAt(x - bw / 2, below),
    boxAt(right, y - bh / 2),
    boxAt(left, y - bh / 2),
  ];
  const avoidMarker = { x: x - 4, y: y - 4, w: 8, h: 8 };
  return (
    bars.find(
      (q) => !meets(q, avoidMarker) && !occupied.some((o) => meets(q, o)),
    ) ?? null
  );
}
export function radar(
  canvas: HTMLCanvasElement,
  s: Shift,
  selected: string | null,
  view = { zoom: 1, dx: 0, dy: 0 },
  mission?: Mission,
) {
  const [g, w, h] = size(canvas);
  if (!w || !h) return;
  const ink = scopeInk;
  g.fillStyle = ink.back;
  g.fillRect(0, 0, w, h);
  const sf = sceneryFor(mission?.airport);
  const bounds = mission?.bounds ?? BROOKHAVEN_RADAR_BOUNDS;
  const { sx, sz } = radarProjection(w, h, bounds, view);
  const sceneryView = {
    g,
    sx,
    sz,
    w,
    h,
    edge: ink.edge,
    secondary: ink.secondary,
  };
  sf?.radarTerrain?.(sceneryView);
  const compact = w < 220 || h < 105,
    legend = drawScopeGrid(g, w, h, { sx, sz }, compact);
  if (sf) sf.radar(sceneryView);
  else {
    const box = (a, z, c, d, edge) =>
      poly(
        g,
        [
          [sx(a), sz(z)],
          [sx(c), sz(z)],
          [sx(c), sz(d)],
          [sx(a), sz(d)],
        ],
        null,
        edge,
      );
    const path = (points: Point[], edge: string) =>
      line(
        g,
        points.map(([x, z]) => [sx(x), sz(z)]),
        edge,
      );
    box(-1000, -25, 1000, 25, ink.edge);
    path(
      [
        [-1040, 135],
        [1010, 135],
      ],
      ink.secondary,
    );
    path(
      [
        [-760, 250],
        [790, 250],
      ],
      ink.secondary,
    );
    path(
      [
        [370, -25],
        [370, -170],
        [510, -170],
      ],
      ink.secondary,
    );
    for (const x of [-720, -260, 370, 890])
      path(
        [
          [x, 25],
          [x, 135],
        ],
        ink.secondary,
      );
    for (const x of [-470, -260, 300, 610])
      path(
        [
          [x, 135],
          [x, 250],
        ],
        ink.secondary,
      );
    g.setLineDash([4, 5]);
    path(
      [
        [1000, 0],
        [4880, 0],
      ],
      ink.secondary,
    );
    g.setLineDash([]);
    g.font = '600 9px monospace';
    g.fillStyle = ink.edge;
    g.fillText('09', sx(-990), sz(0) - 7);
    g.fillText('27', sx(955), sz(0) - 7);
  }
  const markers = [];
  for (const a of Object.values(s.planes)) {
    if (['departed', 'parked', 'crossed', 'resequence'].includes(a.phase))
      continue;
    const x = sx(a.x),
      y = sz(a.z);
    if (x < 0 || x > w || y < 0 || y > h) continue;
    const active = selected === a.id,
      alert = a.phase === 'runwaystop';
    const c = alert ? ink.alert : active ? ink.selected : ink.target;
    const r = active ? 3.5 : 2.6,
      metrics = trackMetrics(a);
    if (a.id === 'AIRPORT 4')
      poly(
        g,
        [
          [x - r, y - r],
          [x + r, y - r],
          [x + r, y + r],
          [x - r, y + r],
        ],
        null,
        c,
      );
    else
      poly(
        g,
        [
          [x, y - r],
          [x + r, y],
          [x, y + r],
          [x - r, y],
        ],
        active ? null : c,
        c,
      );
    if (active)
      poly(
        g,
        [
          [x - 6, y - 6],
          [x + 6, y - 6],
          [x + 6, y + 6],
          [x - 6, y + 6],
        ],
        null,
        c,
      );
    if (metrics.speed >= 0.26 && Number.isFinite(a.heading)) {
      // An actual 20-second estimated motion vector, legibility-limited at
      // high magnification rather than drawing across the whole screen.
      const vx = sx(a.x + Math.cos(a.heading) * metrics.speed * 20) - x;
      const vy = sz(a.z + Math.sin(a.heading) * metrics.speed * 20) - y;
      const d = Math.hypot(vx, vy) || 1,
        visible = Math.min(46, d);
      line(
        g,
        [
          [x, y],
          [x + (vx / d) * visible, y + (vy / d) * visible],
        ],
        c,
        0.9,
      );
    }
    markers.push({
      x,
      y,
      c,
      active,
      alert,
      id: a.callsign ?? a.id,
      detail: metrics.text,
    });
  }
  markers.sort(
    (a, b) =>
      Number(b.alert) * 2 +
      Number(b.active) -
      (Number(a.alert) * 2 + Number(a.active)),
  );
  const placed = [legend];
  for (const a of markers) {
    const label = trackName(a.id),
      detail = !compact || a.active || a.alert ? a.detail : '';
    const font =
      (a.active || a.alert ? '700' : '600') +
      ' ' +
      (compact ? 9 : 10) +
      'px monospace';
    g.font = font;
    let tw = g.measureText(label).width;
    if (detail) {
      g.font = '600 8px monospace';
      tw = Math.max(tw, g.measureText(detail).width);
    }
    const neighbors = markers
      .filter((p) => p !== a)
      .map((p) => ({ x: p.x - 5, y: p.y - 5, w: 10, h: 10 }));
    const opts = [...placed, ...neighbors];
    let showDetail = !!detail,
      q = layoutScopeLabel(a.x, a.y, tw, w, h, opts, showDetail ? 23 : 13);
    if (!q && showDetail) {
      g.font = font;
      q = layoutScopeLabel(
        a.x,
        a.y,
        g.measureText(label).width,
        w,
        h,
        opts,
        13,
      );
      showDetail = false;
    }
    if (!q) continue;
    placed.push(q);
    const ex = Math.max(q.x, Math.min(q.x + q.w, a.x)),
      ey = Math.max(q.y, Math.min(q.y + q.h, a.y));
    const dx = ex - a.x,
      dy = ey - a.y,
      n = Math.hypot(dx, dy) || 1;
    line(
      g,
      [
        [a.x + (dx / n) * 4, a.y + (dy / n) * 4],
        [ex, ey],
      ],
      a.c,
      0.8,
    );
    g.fillStyle = ink.back;
    g.fillRect(q.x, q.y, q.w, q.h);
    g.font = font;
    g.fillStyle = a.alert ? a.c : ink.dim;
    g.fillText(label, q.x + 3, q.y + 10);
    if (showDetail) {
      g.font = '600 8px monospace';
      g.fillStyle = a.active ? a.c : '#96b5ca';
      g.fillText(detail, q.x + 3, q.y + 19);
    }
  }
}

export function inspectAircraft(
  canvas: HTMLCanvasElement,
  a: Aircraft,
  heading = -0.4,
) {
  const [g, w, h] = size(canvas);
  if (!a || !w || !h) return;
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#162733');
  sky.addColorStop(1, '#25383e');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  for (let y = h * 0.56; y < h; y += 18)
    line(
      g,
      [
        [0, y],
        [w, y],
      ],
      '#526b693f',
    );
  const scale = Math.min(w / 82, h / 45),
    project = (x, y, z) => [
      w * 0.5 + x * scale,
      h * 0.58 + (z * 0.56 - y * 0.83) * scale,
    ];
  drawAircraft(
    g,
    { ...a, x: 0, y: 0, z: 0, heading, phase: 'gate' },
    {
      project,
      depth: (_x, y, z) => -z - y * 0.42,
      polygon: (pts, col) => poly(g, pts, col),
      dot: (xy, r, col) => dot(g, xy, r, col),
      time: 0,
    },
  );
}
